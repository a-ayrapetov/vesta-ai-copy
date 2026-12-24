import { z } from "zod";
import { messageSchema } from "@shared/schema";

/**
 * Claude API accepts up to 10 MB per base64-encoded image, JPEG/PNG/GIF/WebP only
 * (https://platform.claude.com/docs/en/build-with-claude/vision, read 2026-11-07).
 */
export const MAX_IMAGE_BASE64_CHARS = 10 * 1024 * 1024;
export const MAX_MESSAGE_CHARS = 4000;
const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export const imageDataSchema = z.string().superRefine((value, ctx) => {
  const commaAt = value.indexOf(",");
  const isDataUrl = value.startsWith("data:") && commaAt !== -1;
  const base64 = isDataUrl ? value.slice(commaAt + 1) : value;

  if (isDataUrl) {
    const mediaType = value.slice(5, commaAt).split(";")[0];
    if (!SUPPORTED_IMAGE_TYPES.includes(mediaType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Image type ${mediaType || "unknown"} is not supported. Use JPEG, PNG, GIF or WebP.`,
      });
    }
  }
  if (base64.length > MAX_IMAGE_BASE64_CHARS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Image is too large. Please use a photo under about 7 MB.",
    });
  }
});

export const MAX_HISTORY_MESSAGE_CHARS_IN = 20_000;

/**
 * A past message as chat accepts it. CHANGED: text is capped, and a photo sent
 * along with an old message is dropped (only the current photo is ever used).
 */
const historyMessageSchema = messageSchema
  .extend({ content: z.string().max(MAX_HISTORY_MESSAGE_CHARS_IN) })
  .transform(({ imageData: _dropped, ...rest }) => rest);

export const chatRequestSchema = z.object({
  message: z.string().min(1).max(MAX_MESSAGE_CHARS),
  history: z.array(historyMessageSchema).max(100).optional(),
  imageData: imageDataSchema.optional(),
});

/** A `limit` query value as a whole number from 1 to `max`; `fallback` when it is not a number. */
export function parseLimit(raw: unknown, fallback: number, max: number): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 1), max);
}

/** Where an affiliate click came from. Stored as is, so only short plain labels pass. */
export function sanitizeClickSource(raw: unknown): string {
  return typeof raw === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(raw) ? raw : "unknown";
}
