import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject, PDFRef, PDFStream } from "pdf-lib";
import { MAX_PDF_PAGES } from "../constants";
import { DocumentError } from "./limits";
import { PdfiumDocument } from "./pdfium";

/** Checking PDFs. Loads pdf-lib and PDFium: import it only after lockdown(). */

/** An attached file is fine (e-invoices carry their data as XML): only drawn pages reach the claim PDF. */
const BLOCKED_PDF_KEYS = new Set([
  "JS",
  "JavaScript",
  "Launch",
  "XFA",
  "SubmitForm",
  "ImportData",
  "RichMedia",
  "AA",
]);
const BLOCKED_ACTIONS = new Set(["JavaScript", "Launch", "GoToR", "GoToE"]);
const MAX_PDF_OBJECTS = 100_000;
const MAX_PAGE_POINTS = 14_400;

/** Checks a PDF with both libraries and returns its number of pages. */
export async function checkPdf(bytes: Uint8Array): Promise<number> {
  const document = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    throwOnInvalidObject: true,
    updateMetadata: false,
  });
  if (document.isEncrypted) throw new DocumentError("encrypted_pdf");
  const count = document.getPageCount();
  if (count < 1 || count > MAX_PDF_PAGES) throw new DocumentError("pdf_pages");
  checkPdfObjects(document);
  const rendered = await PdfiumDocument.open(bytes);
  try {
    rendered.initForms();
    if (rendered.pageCount() !== count) throw new DocumentError("invalid_pdf");
    for (let index = 0; index < count; index += 1) {
      const { width, height } = rendered.pageSize(index);
      if (!(width >= 1 && width <= MAX_PAGE_POINTS && height >= 1 && height <= MAX_PAGE_POINTS)) {
        throw new DocumentError("pdf_dimensions");
      }
    }
  } finally {
    rendered.close();
  }
  return count;
}

/** Walks every object reachable from the trailer; active content or more than 100,000 objects fail. */
export function checkPdfObjects(document: PDFDocument) {
  const context = document.context;
  const trailer = context.trailerInfo;
  const pending: PDFObject[] = [trailer.Root, trailer.Info, trailer.Encrypt, trailer.ID].filter(
    (value): value is PDFObject => value !== undefined,
  );
  const seen = new Set<string>();
  while (pending.length > 0) {
    let object: PDFObject | undefined = pending.pop();
    if (object instanceof PDFRef) {
      const key = `${object.objectNumber} ${object.generationNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > MAX_PDF_OBJECTS) throw new DocumentError("pdf_complexity");
      object = context.lookup(object);
    }
    if (object instanceof PDFStream) object = object.dict;
    if (object instanceof PDFDict) {
      const entries = object.entries();
      for (const [key] of entries) {
        if (BLOCKED_PDF_KEYS.has(key.decodeText())) throw new DocumentError("pdf_active_content");
      }
      const action = object.get(PDFName.of("S"));
      if (action instanceof PDFName && BLOCKED_ACTIONS.has(action.decodeText())) {
        throw new DocumentError("pdf_active_content");
      }
      for (const [, value] of entries) pending.push(value);
    } else if (object instanceof PDFArray) {
      pending.push(...object.asArray());
    }
  }
}
