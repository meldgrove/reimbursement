import { MAX_NORMALIZED_FILE_BYTES } from "../constants";

/** A document the child refuses: `code` says why (manifest.ts lists the codes). */
export class DocumentError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "DocumentError";
  }
}

/** Bounds the tests lower, as they patched the module constants in 0.4. */
export const limits = {
  normalizedFileBytes: MAX_NORMALIZED_FILE_BYTES,
  receiptRasterBytes: 512_000_000,
};
