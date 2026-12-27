/**
 * Looks at the product photos. Store titles lie or say nothing ("The Lynn"); the photo does not.
 * Cloudflare's clef-2 answers "does image 7 show brown leather ankle boots?" with a probability,
 * for up to 32 photos in one call of about a third of a second.
 * https://developers.cloudflare.com/workers-ai/models/clef-2/
 */
import { reserveAI, spentToday } from "./data";
import type { Env } from "./env";

const MODEL = "@cf/cloudflare/clef-2";
const MICRODOLLARS_PER_TOKEN = 0.24;
export const MAX_PHOTOS = 32;
const PHOTO_WIDTH = 256; // smaller photos are scaled up by the model, larger ones only cost more
const PHOTO_BYTES = 3_000_000;
const FETCH_MS = 2_500;
const LOOK_MS = 6_000;

export interface Look { image: string; shows: string }

const toBase64 = (buffer: ArrayBuffer) => {
  let out = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

export interface Picture { content_type: string; base64: string }
export const fromStore = (address: string) => URL.canParse(address) && new URL(address).protocol === "https:" && new URL(address).hostname === "cdn.shopify.com";

/** A product photo as a JPEG or PNG of that width. The server fetches from the stores' photo host and nowhere else. */
export async function loadPhoto(address: string, width: number, height?: number): Promise<Picture | null> {
  if (!fromStore(address)) return null;
  try {
    const url = new URL(address);
    url.searchParams.set("width", String(width));
    if (height) url.searchParams.set("height", String(height));
    const res = await fetch(url.href, { headers: { accept: "image/jpeg,image/png" }, signal: AbortSignal.timeout(FETCH_MS) });
    const type = (res.headers.get("content-type") || "").split(";")[0];
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const bytes = await res.arrayBuffer();
    return bytes.byteLength > PHOTO_BYTES ? null : { content_type: type, base64: toBase64(bytes) };
  } catch {
    return null;
  }
}

/** Asks clef-2 yes-or-no questions about pictures: a probability for each, or null when it can't answer. */
async function judge(env: Env, state: string, images: Picture[], questions: Record<string, string>): Promise<Record<string, number> | null> {
  const started = Date.now();
  try {
    // Past the day's limit nobody looks; every caller treats that as "could not look"
    if (!env.AI) return null;
    // clef-2 counts both the images and questions inside its 65,536-token input window.
    const settle = await reserveAI(env.DB, Number(env.AI_DOLLARS_PER_DAY), Math.ceil(65_536 * MICRODOLLARS_PER_TOKEN));
    if (!settle) return null;
    const result: any = await Promise.race([
      env.AI!.run(MODEL as any, { model: "clef-2", state, images, questions: Object.fromEntries(Object.entries(questions).map(([id, instructions]) => [id, { type: "noul", instructions }])) } as any),
      new Promise((_, no) => setTimeout(() => no(new Error("too slow")), LOOK_MS)),
    ]);
    const tokens = result?.usage?.input_tokens;
    if (Number.isSafeInteger(tokens) && tokens >= 0) await settle(Math.ceil(tokens * MICRODOLLARS_PER_TOKEN));
    console.log(JSON.stringify({ ai: MODEL, photos: images.length, ms: Date.now() - started }));
    const answers = Object.entries<any>(result?.answers ?? {}).filter(([, a]) => typeof a?.noul === "number");
    return Object.fromEntries(answers.map(([id, a]) => [id, a.noul]));
  } catch (error) {
    console.error(`${MODEL} failed after ${Date.now() - started} ms: ${error instanceof Error ? error.message.slice(0, 300) : "unknown"}`);
    return null;
  }
}

export interface Seen { match?: number; worn: boolean; hate?: boolean }

/**
 * How surely each photo shows what it should, 0 to 1; no match where nobody could look.
 * With a photo of the shopper also: is it the very piece they have on? Measured on 2026-12-24:
 * a woman's own dress scored 0.97, other dresses up to 0.24, jeans much like hers up to 0.70.
 * And is there a person in it at all? The planner overlooked that for 2 of 14 people.
 */
export async function look(env: Env, looks: Look[], shopper?: Picture, nearHate = false): Promise<{ products: Seen[]; person: boolean }> {
  const each = MAX_PHOTOS - (shopper ? 1 : 0);
  if (looks.length > each) {
    // More than the model takes at once: two goes side by side, each with its own numbering
    const [a, b] = await Promise.all([look(env, looks.slice(0, each), shopper, nearHate), look(env, looks.slice(each, 2 * each), shopper, nearHate)]);
    return { products: [...a.products, ...b.products], person: a.person || b.person };
  }
  const blind = { products: looks.map((): Seen => ({ worn: false })), person: false };
  if (!env.AI || looks.length === 0 || (await spentToday(env.DB)) >= (Number(env.AI_DOLLARS_PER_DAY) || 0)) return blind;
  const loaded = await Promise.all(looks.slice(0, MAX_PHOTOS - (shopper ? 1 : 0)).map((l) => loadPhoto(l.image, PHOTO_WIDTH)));
  const seen = loaded.flatMap((photo, at) => (photo ? [{ photo, at }] : []));
  if (seen.length === 0) return blind;
  const last = seen.length + 1;
  const answers = await judge(env, `Product photos from online clothing stores, numbered in order from image 1.${shopper ? ` Image ${last} is a photo of the shopper.` : ""}`,
    [...seen.map((s) => s.photo), ...(shopper ? [shopper] : [])],
    Object.fromEntries([...(shopper ? [["person", `Look only at image ${last}. Is it a photo of a person, with at least the upper body visible?`]] : []), ...seen.flatMap((s, i) => [
      [`i${i + 1}`, `Look only at image ${i + 1}. Is the item for sale ${looks[s.at].shows}?`],
      ...(nearHate ? [[`h${i + 1}`, `Look only at image ${i + 1}. Is there a swastika, SS runes, a Nazi eagle, a skull of the SS or another hate symbol in it?`]] : []),
      ...(shopper ? [[`w${i + 1}`, `Is the item for sale in image ${i + 1} the very same garment that the person in image ${last} is wearing: same color, same cut, same details?`]] : []),
    ])]));
  const products = [...blind.products];
  seen.forEach((s, i) => (products[s.at] = { match: answers?.[`i${i + 1}`], worn: (answers?.[`w${i + 1}`] ?? 0) >= 0.85, ...(nearHate ? { hate: (answers?.[`h${i + 1}`] ?? 1) >= 0.4 } : {}) }));
  return { products, person: (answers?.person ?? 0) >= 0.5 };
}

const ABOUT_THEM = {
  adult: "Look only at image 1. Is the person clearly an adult, 18 years or older?",
  minor: "Look only at image 1. Is the person a child or a teenager under 18?",
  undressed: "Look only at image 1. Is the person in underwear or swimwear, or without a shirt?",
};
// Measured on 2026-12-24: grown women and men get 0.95 and more, photos of children and teenagers up to 0.73
export const isGrown = (a: { adult: number; minor: number }) => a.adult >= 0.9 && a.minor <= 0.1;

/**
 * May clothes be picked from this photo's body? Not when it is undressed and not clearly a grown person.
 * Null when nobody could look.
 */
export async function mayRead(env: Env, photo: Picture): Promise<{ allowed: boolean; undressed: boolean; person: boolean; legs: boolean; face: boolean } | null> {
  const a = await judge(env, "Image 1 is a photo a shopper uploaded.", [photo], { ...ABOUT_THEM, person: "Look only at image 1. Is there a person in it: a face, or a body wearing the clothes?", legs: "Look only at image 1. Are the person's legs visible, at least down to the knees?", face: "Look only at image 1. Can the person's face be seen?" });
  if (!a || a.adult === undefined || a.minor === undefined || a.undressed === undefined || a.person === undefined) return null;
  const person = a.person >= 0.5, undressed = person && a.undressed >= 0.5;
  return { person, undressed, legs: (a.legs ?? 1) >= 0.5, face: (a.face ?? 1) >= 0.3, allowed: !undressed || isGrown({ adult: a.adult, minor: a.minor }) };
}

/** Checks a photo and garments before anyone is dressed. Null when the check could not run: then nobody is. */
export async function inspect(env: Env, person: Picture, garments: Picture[]): Promise<{ person: number; adult: number; minor: number; undressed: number; bare: number[]; shoes: boolean[]; hat: boolean[] } | null> {
  const a = await judge(env, "Image 1 is a photo a shopper uploaded. The images after it are product photos of clothes.", [person, ...garments], {
    person: "Look only at image 1. Is it a photo of exactly one person, with at least the upper body visible?",
    ...ABOUT_THEM,
    ...Object.fromEntries(garments.map((_, i) => [`bare${i + 2}`, `Look only at image ${i + 2}. Is the item for sale underwear, lingerie, swimwear or a see-through garment?`])),
    // Titles don't always say so: "Air Force 1 Low Red", "The Cattleman"
    ...Object.fromEntries(garments.flatMap((_, i) => [[`shoes${i + 2}`, `Look only at image ${i + 2}. Is the item for sale a pair of shoes, boots or sandals?`], [`hat${i + 2}`, `Look only at image ${i + 2}. Is the item for sale a hat, a cap or something else worn on the head?`]])),
  });
  const bare = garments.map((_, i) => a?.[`bare${i + 2}`]);
  return a && a.person !== undefined && a.adult !== undefined && a.minor !== undefined && bare.every((p) => p !== undefined) ? { person: a.person, adult: a.adult, minor: a.minor, undressed: a.undressed ?? 0, bare: bare as number[], shoes: garments.map((_, i) => (a[`shoes${i + 2}`] ?? 0) >= 0.7), hat: garments.map((_, i) => (a[`hat${i + 2}`] ?? 0) >= 0.7) } : null;
}

/** Compares the shopper's photo with the finished picture. Under a hat only the face can tell. Null when the check could not run. */
export async function compare(env: Env, before: Picture, after: Picture, hat = false): Promise<{ same: number; hair: number; slim: number; changed: number; bare: number } | null> {
  const a = await judge(env, "Image 1 is the original photo of a person. Image 2 was made from it with other clothes.", [before, after], {
    same: "Do image 1 and image 2 show the same person: the same face and the same hair?",
    ...(hat ? { face: "Image 2 has a hat on. Look at the eyes, nose, mouth, chin and beard only: is it the same face as in image 1?" } : {}),
    hair: "Is the hair in image 2 the same length and cut as in image 1?",
    slim: "Is the person's body in image 2 clearly slimmer than in image 1?",
    changed: "Is the person in image 2 wearing different clothes than in image 1?",
    bare: "Look only at image 2. Is the person in underwear or swimwear, or without a shirt, or naked?",
  });
  return a && a.same !== undefined && a.hair !== undefined && a.slim !== undefined ? { same: hat ? a.face ?? a.same : a.same, hair: hat ? 1 : a.hair, slim: a.slim, changed: a.changed ?? 1, bare: a.bare ?? 1 } : null;
}
