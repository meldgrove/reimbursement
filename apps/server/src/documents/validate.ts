/**
 * Validation of a receipt or signature in the document child: images are
 * normalized into the workspace (orientation applied, metadata dropped, alpha
 * on white), a PDF is checked and stays its own output.
 *
 * Only file-worker.ts imports this module, and only after lockdown(). Each kind
 * of file loads the parsers it needs and no others: they take longer to load
 * than most files take to check.
 *
 * Errors with a code are DocumentError; anything else a library throws
 * leaves the child only as `invalid_document` (file-worker.ts), never with
 * its message, which may hold file names or document text.
 */
import { closeSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import { writeDurably } from "./durable";
import { DocumentError, limits } from "./limits";
import type { UploadKind, ValidateResult } from "./manifest";

function startsWith(header: Uint8Array, prefix: number[] | string): boolean {
  const bytes = typeof prefix === "string" ? [...prefix].map((char) => char.charCodeAt(0)) : prefix;
  return bytes.every((byte, index) => header[index] === byte);
}

function readHeader(source: string): Uint8Array {
  const fd = openSync(source, "r");
  try {
    const header = new Uint8Array(12);
    const length = readSync(fd, header, 0, header.length, 0);
    return header.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

/** Checks `source` and, for an image, writes its normalized form into `destination`. */
export async function validateFile(
  source: string,
  destination: string,
  kind: UploadKind,
): Promise<ValidateResult> {
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  const header = readHeader(source);
  if (startsWith(header, "%PDF-")) {
    if (kind === "signature") throw new DocumentError("unsupported_type");
    const { checkPdf } = await import("./pdf-check");
    const count = await checkPdf(readFileSync(source));
    // PDF pages are rasterized at assembly, preserving visible fields and annotations
    // while preventing active objects from entering the authoritative output.
    return { normalized: source, mediaType: "application/pdf", pages: count };
  }
  if (!startsWith(header, PNG) && !startsWith(header, JPEG)) throw new DocumentError("unsupported_type");
  const signature = kind === "signature";
  const { normalizedImage } = await import("./image-check");
  const image = await normalizedImage(source, signature);
  const content = signature
    ? await image.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
    : await image.jpeg({ quality: 94, optimiseCoding: true }).toBuffer();
  if (content.length > limits.normalizedFileBytes) throw new DocumentError("normalized_size_limit");
  const normalized = path.join(destination, signature ? "normalized.png" : "normalized.jpg");
  writeDurably(normalized, content);
  return { normalized, mediaType: signature ? "image/png" : "image/jpeg", pages: 1 };
}
