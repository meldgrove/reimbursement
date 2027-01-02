import sharp, { type Sharp, type SharpOptions } from "sharp";
import { MAX_IMAGE_PIXELS, MAX_RECEIPT_DIMENSION } from "../constants";
import { DocumentError } from "./limits";

/** Checking and normalizing images. Loads sharp: import it only after lockdown(). */

sharp.cache(false);

/** The image normalized: orientation applied, alpha on white, bounded size; metadata never survives. */
export async function normalizedImage(source: string, signature: boolean): Promise<Sharp> {
  const options: SharpOptions = {
    limitInputPixels: MAX_IMAGE_PIXELS,
    failOn: "warning",
    sequentialRead: true,
  };
  const metadata = await sharp(source, options).metadata();
  // MPO (camera JPEGs with auxiliary pictures) is a JPEG: sharp opens its primary picture.
  if (metadata.format !== "jpeg" && metadata.format !== "png") throw new DocumentError("unsupported_type");
  const decoded = () =>
    sharp(source, options)
      .autoOrient()
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .removeAlpha();
  // Decoding it whole and at full size is the check Pillow's verify() was. It comes before
  // any resizing, which could skip detail (and with it damage) while reading.
  const { data, info } = await decoded().raw().toBuffer({ resolveWithObject: true });
  if (signature && !hasInk(data, info.channels)) throw new DocumentError("empty_signature");
  // Receipts: about 300 DPI on an A4 page; bound derived storage before JPEG encoding.
  const [width, height] = signature ? [2400, 1200] : [MAX_RECEIPT_DIMENSION, MAX_RECEIPT_DIMENSION];
  // The decoded pixels serve for the result too, without reading the file again. Only a turned
  // or 16-bit receipt that gets smaller starts from the file: sharp resizes it before it turns
  // it and reduces its depth, which gives slightly different pixels.
  const fromFile =
    !signature &&
    (info.width > width || info.height > height) &&
    ((metadata.orientation ?? 1) !== 1 || metadata.depth !== "uchar");
  const clean = fromFile
    ? decoded()
    : sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  return clean.resize(width, height, { fit: "inside", withoutEnlargement: true, kernel: "lanczos3" });
}

/**
 * Whether a pixel differs from white by more than 30 in luminance (ITU-R 601-2),
 * rounded exactly as Pillow's "L" conversion of the difference to white (its
 * 16-bit fixed point, L24 in libImaging/Convert.c).
 */
function hasInk(data: Uint8Array, channels: number): boolean {
  for (let index = 0; index < data.length; index += channels) {
    const red = 255 - data[index]!;
    const green = 255 - data[index + 1]!;
    const blue = 255 - data[index + 2]!;
    if ((red * 19595 + green * 38470 + blue * 7471 + 0x8000) >> 16 > 30) return true;
  }
  return false;
}
