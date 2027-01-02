/**
 * Building the claim PDF in the document child: the summary and every receipt
 * page, rasterized, in the largest quality that stays under the size cap.
 *
 * Only file-worker.ts imports this module, and only after lockdown(), so no
 * parser loads before the sandbox is in place. Errors as in validate.ts.
 */
import { createHash } from "node:crypto";
import { readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import {
  PDFArray,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";
import sharp from "sharp";
import { APP_NAME, MAX_IMAGE_PIXELS } from "../constants";
import { writeDurably } from "./durable";
import { DocumentError, limits } from "./limits";
import type { BuildManifest, BuildResult, ReceiptInput } from "./manifest";
import { renderSummary } from "./summary";

/** A4 in points, portrait. */
const A4 = { width: 595.28, height: 841.89 };
const PAGE_MARGIN = 18;
/** The quality passes of the assembly, best first. */
export const PASSES: ReadonlyArray<readonly [dpi: number, quality: number]> = [
  [160, 85],
  [140, 78],
  [120, 70],
  [100, 65],
  [90, 55],
  [72, 50],
];

sharp.cache(false);

/** Every receipt page as an image: PDFs rendered into JPEG files in the workspace, images as they are. */
export async function receiptImages(
  receipts: ReceiptInput[],
  workspace: string,
): Promise<Array<{ path: string; label: string }>> {
  const images: Array<{ path: string; label: string }> = [];
  let diskBytes = 0;
  for (const receipt of receipts) {
    if (receipt.mediaType !== "application/pdf") {
      images.push({ path: receipt.path, label: receipt.label });
      continue;
    }
    const { PdfiumDocument } = await import("./pdfium");
    const document = await PdfiumDocument.open(readFileSync(receipt.path));
    try {
      document.initForms();
      const count = document.pageCount();
      for (let index = 0; index < count; index += 1) {
        const { width, height } = document.pageSize(index);
        const scale = Math.min(160 / 72, Math.sqrt(12_000_000 / (width * height)));
        const page = document.render(index, scale);
        const content = await sharp(page.rgba, {
          raw: { width: page.width, height: page.height, channels: 4 },
        })
          .removeAlpha()
          .jpeg({ quality: 95, optimiseCoding: true })
          .toBuffer();
        if (content.length > limits.receiptRasterBytes - diskBytes)
          throw new DocumentError("workspace_limit");
        const target = path.join(workspace, `receipt-${images.length}.jpg`);
        writeDurably(target, content);
        diskBytes += statSync(target).size;
        images.push({ path: target, label: receipt.label });
      }
    } finally {
      document.close();
    }
  }
  return images;
}

/** One receipt image on an A4 page (landscape for wide images), scaled into 18 pt margins and centred. */
async function addReceiptPage(writer: PDFDocument, source: string, dpi: number, quality: number) {
  const metadata = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  // Receipt images are normalized (orientation applied) or rendered pages: no EXIF to follow.
  const width = metadata.width ?? 1;
  const height = metadata.height ?? 1;
  const landscape = width > height * 1.1;
  const page = landscape ? { width: A4.height, height: A4.width } : A4;
  const available = { width: page.width - 2 * PAGE_MARGIN, height: page.height - 2 * PAGE_MARGIN };
  const { data, info } = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .resize(Math.floor((available.width / 72) * dpi), Math.floor((available.height / 72) * dpi), {
      fit: "inside",
      withoutEnlargement: true,
      kernel: "lanczos3",
    })
    .jpeg({ quality, optimiseCoding: true })
    .toBuffer({ resolveWithObject: true });
  const image = await writer.embedJpg(data);
  // The image's size at `dpi`, scaled to fill the available area, as 0.4 placed it.
  const natural = { width: (info.width / dpi) * 72, height: (info.height / dpi) * 72 };
  const factor = Math.min(available.width / natural.width, available.height / natural.height);
  const drawn = { width: natural.width * factor, height: natural.height * factor };
  writer.addPage([page.width, page.height]).drawImage(image, {
    x: (page.width - drawn.width) / 2,
    y: (page.height - drawn.height) / 2,
    ...drawn,
  });
}

/** Bookmarks: one per item, at its first page (pypdf's add_outline_item with /Fit). */
function addOutline(writer: PDFDocument, entries: Array<{ title: string; page: number }>) {
  if (entries.length === 0) return;
  const context = writer.context;
  const pages = writer.getPages();
  const outlinesRef = context.nextRef();
  const refs = entries.map(() => context.nextRef());
  entries.forEach((entry, index) => {
    const item = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: outlinesRef,
      Dest: [pages[entry.page]!.ref, PDFName.of("Fit")],
    });
    if (index > 0) item.set(PDFName.of("Prev"), refs[index - 1]!);
    if (index < refs.length - 1) item.set(PDFName.of("Next"), refs[index + 1]!);
    context.assign(refs[index]!, item);
  });
  context.assign(
    outlinesRef,
    context.obj({
      Type: "Outlines",
      First: refs[0]!,
      Last: refs[refs.length - 1]!,
      Count: PDFNumber.of(refs.length),
    }),
  );
  writer.catalog.set(PDFName.of("Outlines"), outlinesRef);
}

function contentBytes(page: ReturnType<PDFDocument["getPage"]>): Uint8Array {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  const parts: Uint8Array[] = [];
  for (const entry of streams) {
    const stream = entry instanceof PDFRef ? page.doc.context.lookup(entry) : entry;
    if (stream instanceof PDFRawStream) parts.push(decodePDFRawStream(stream).decode());
    else if (stream instanceof PDFStream) parts.push(stream.getContents());
  }
  return Buffer.concat(parts);
}

function isBlank(bytes: Uint8Array): boolean {
  return Buffer.from(bytes).toString("latin1").trim().length === 0;
}

/** Builds the claim PDF described by `manifestPath` into `output`. */
export async function buildPdf(manifestPath: string, output: string): Promise<BuildResult> {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as BuildManifest;
  const workspace = path.dirname(output);
  const signature = manifest.signature ? readFileSync(manifest.signature) : null;
  const summaryBytes = await renderSummary(manifest.summary, signature);
  const summary = await PDFDocument.load(summaryBytes, { updateMetadata: false });
  const images = await receiptImages(manifest.receipts, workspace);
  const expected = summary.getPageCount() + images.length;
  // Every pass contains the same summary and every receipt page. The cap applies
  // to actual serialized output, never a guessed compression ratio.
  for (const [dpi, quality] of PASSES) {
    const writer = await PDFDocument.create({ updateMetadata: false });
    for (const page of await writer.copyPages(summary, summary.getPageIndices())) writer.addPage(page);
    const outline: Array<{ title: string; page: number }> = [];
    let previousLabel: string | undefined;
    for (const image of images) {
      const pageStart = writer.getPageCount();
      await addReceiptPage(writer, image.path, dpi, quality);
      if (image.label !== previousLabel) {
        outline.push({ title: image.label, page: pageStart });
        previousLabel = image.label;
      }
    }
    addOutline(writer, outline);
    writer.setTitle(manifest.title);
    writer.setProducer(APP_NAME);
    const content = await writer.save({ useObjectStreams: true });
    if (content.length > manifest.maxBytes) continue;
    const verification = await PDFDocument.load(content, { updateMetadata: false });
    if (verification.getPageCount() !== expected) throw new DocumentError("output_page_count");
    for (const page of verification.getPages()) {
      if (isBlank(contentBytes(page))) throw new DocumentError("output_blank_page");
    }
    writeDurably(output, content);
    return {
      size: content.length,
      checksum: createHash("sha256").update(content).digest("hex"),
      pages: expected,
      dpi,
      quality,
    };
  }
  // Some pathological inputs cannot meet an arbitrary cap legibly. Never omit
  // pages or send an oversized/partial attachment in order to claim success.
  rmSync(output, { force: true });
  throw new DocumentError("output_size_limit");
}
