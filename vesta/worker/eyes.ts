/**
 * Looks at the product photos. Store titles lie or say nothing ("The Lynn"); the photo does not.
 * Cloudflare's clef-2 answers "does image 7 show brown leather ankle boots?" with a probability,
 * for up to 32 photos in one call of about a third of a second.
 * https://developers.cloudflare.com/workers-ai/models/clef-2/
 */
import { addSpend, spentToday } from "./data";
import type { Env } from "./env";

const MODEL = "@cf/cloudflare/clef-2";
const DOLLARS_PER_TOKEN = 0.24 / 1e6;
export const MAX_PHOTOS = 32;
const PHOTO_WIDTH = "256"; // smaller photos are scaled up by the model, larger ones only cost more
const PHOTO_BYTES = 400_000;
const FETCH_MS = 2_500;
const LOOK_MS = 6_000;

export interface Look { image: string; shows: string }

const toBase64 = (buffer: ArrayBuffer) => {
  let out = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

async function load(address: string): Promise<{ content_type: string; base64: string } | null> {
  try {
    const url = new URL(address);
    if (url.hostname !== "cdn.shopify.com") return null; // the server fetches from the stores' photo host and nowhere else
    url.searchParams.set("width", PHOTO_WIDTH);
    const res = await fetch(url.href, { headers: { accept: "image/jpeg,image/png" }, signal: AbortSignal.timeout(FETCH_MS) });
    const type = (res.headers.get("content-type") || "").split(";")[0];
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const bytes = await res.arrayBuffer();
    return bytes.byteLength > PHOTO_BYTES ? null : { content_type: type, base64: toBase64(bytes) };
  } catch {
    return null;
  }
}

/** How surely each photo shows what it should, 0 to 1. Undefined where nobody could look. */
export async function look(env: Env, looks: Look[]): Promise<(number | undefined)[]> {
  const blind = looks.map(() => undefined);
  if (!env.AI || looks.length === 0 || (await spentToday(env.DB)) >= (Number(env.AI_DOLLARS_PER_DAY) || 0)) return blind;
  const loaded = await Promise.all(looks.slice(0, MAX_PHOTOS).map((l) => load(l.image)));
  const seen = loaded.flatMap((photo, at) => (photo ? [{ photo, at }] : []));
  if (seen.length === 0) return blind;
  const started = Date.now();
  try {
    const result: any = await Promise.race([
      env.AI.run(MODEL as any, {
        model: "clef-2",
        state: "Product photos from online clothing stores, numbered in order from image 1.",
        images: seen.map((s) => s.photo),
        questions: Object.fromEntries(seen.map((s, i) => [`i${i + 1}`, { type: "noul", instructions: `Look only at image ${i + 1}. Is the item for sale ${looks[s.at].shows}?` }])),
      } as any),
      new Promise((_, no) => setTimeout(() => no(new Error("too slow")), LOOK_MS)),
    ]);
    await addSpend(env.DB, (result?.usage?.input_tokens ?? seen.length * 200) * DOLLARS_PER_TOKEN);
    const scores: (number | undefined)[] = [...blind];
    seen.forEach((s, i) => {
      const p = result?.answers?.[`i${i + 1}`]?.noul;
      if (typeof p === "number") scores[s.at] = p;
    });
    console.log(JSON.stringify({ ai: MODEL, photos: seen.length, ms: Date.now() - started }));
    return scores;
  } catch (error) {
    console.error(`${MODEL} failed after ${Date.now() - started} ms: ${error instanceof Error ? error.message.slice(0, 300) : "unknown"}`);
    return blind;
  }
}
