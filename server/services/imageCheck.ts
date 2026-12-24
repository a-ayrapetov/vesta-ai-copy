/**
 * Decides whether uploaded bytes really are a photo we accept, by decoding them.
 * A data-URL header ("data:image/png") is only what the sender claims.
 */
import sharp from "sharp";

export interface ImageInfo {
  format: "jpeg" | "png" | "gif" | "webp" | "avif";
  width: number;
  height: number;
  /** File extension for the real format. */
  ext: "jpg" | "png" | "gif" | "webp" | "avif";
  contentType: string;
}

const ALLOWED: Record<string, Pick<ImageInfo, "ext" | "contentType">> = {
  jpeg: { ext: "jpg", contentType: "image/jpeg" },
  png: { ext: "png", contentType: "image/png" },
  gif: { ext: "gif", contentType: "image/gif" },
  webp: { ext: "webp", contentType: "image/webp" },
  avif: { ext: "avif", contentType: "image/avif" },
};

/** Largest picture we will decode: 50 megapixels (a 12 MB phone photo is about 12). */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** Bytes of a base64 string or data URL. */
export function decodeBase64Image(value: string): Buffer {
  const trimmed = value.trim();
  const comma = trimmed.indexOf(",");
  const base64 = trimmed.startsWith("data:") && comma !== -1 ? trimmed.slice(comma + 1) : trimmed;
  return Buffer.from(base64.replace(/\s/g, ""), "base64");
}

/** The image's real format and size, or null when it is not a JPEG, PNG, GIF, WebP or AVIF. */
export async function inspectImage(buffer: Buffer): Promise<ImageInfo | null> {
  if (!buffer || buffer.length === 0) return null;
  try {
    const meta = await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    // sharp reports AVIF as "heif" with av1 compression; HEIC (hevc) is not accepted
    const format = meta.format === "heif" && meta.compression === "av1" ? "avif" : meta.format;
    const kind = format ? ALLOWED[format] : undefined;
    if (!kind || !meta.width || !meta.height) return null;
    return { format: format as ImageInfo["format"], width: meta.width, height: meta.height, ...kind };
  } catch {
    return null;
  }
}
