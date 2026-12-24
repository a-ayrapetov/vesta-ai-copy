/**
 * Try it on: the shopper's photo, wearing store clothes, in about five seconds.
 * FLUX.2 klein 9B on Workers AI, on the normal Cloudflare bill. It takes four pictures, each under
 * 512 pixels, so a face in a full-length photo reaches it tiny and comes back as somebody else's.
 * That is why the face goes along as a close-up of its own, and clothes share pictures.
 * https://developers.cloudflare.com/changelog/post/2026-01-28-flux-2-klein-9b-workers-ai/
 * Photos are never stored or logged, here or by Workers AI.
 */
import * as z from "zod";
import { ask, type Photo } from "./ai";
import { addSpend, spentToday } from "./data";
import { HttpError, type Env } from "./env";
import { inspect, loadPhoto } from "./eyes";
import { open, save, sideBySide, within, type Box, type Picture } from "./pictures";

const MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
/** $0.015 for the picture and $0.002 for the four that go in: https://developers.cloudflare.com/workers-ai/platform/pricing/ */
const DOLLARS = 0.018;
const TIMEOUT_MS = 45_000;
const SMALL = 510;
const PICTURES = 4;
/** The rest of the daily limit is kept for the chat, which is what people come for. */
const SHARE_OF_LIMIT = 0.8;

export interface Garment { name: string; image: string }

const percent = z.number().min(0).max(100);
const headSchema = z.object({ head: z.object({ left: percent, top: percent, right: percent, bottom: percent }).nullable() });

/** Where the head is, in pixels, with some room around it. Null when it can't be seen. */
async function findHead(env: Env, photo: Photo, p: Picture): Promise<Box | null> {
  const found = await ask(env, {
    system: "You find the head of the person in a photo: hair, face and chin, without neck and shoulders. Give its edges in percent of the photo's width (left, right) and height (top, bottom), measured from the top left corner. Use null when no head is visible.",
    text: "Where is the head?",
    photo,
    schema: { type: "object", properties: { head: { type: ["object", "null"], properties: { left: { type: "number" }, top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" } }, required: ["left", "top", "right", "bottom"] } }, required: ["head"] },
    parse: (raw) => headSchema.safeParse(raw).data ?? null,
    maxTokens: 100,
  });
  const h = found?.head;
  if (!h || h.right - h.left < 2 || h.bottom - h.top < 2) return null;
  const x = ((h.left + h.right) / 200) * p.width, y = ((h.top + h.bottom) / 200) * p.height;
  const half = Math.max(((h.right - h.left) / 100) * p.width, ((h.bottom - h.top) / 100) * p.height) * 0.8;
  const box = { left: Math.max(0, x - half), top: Math.max(0, y - half), right: Math.min(p.width, x + half), bottom: Math.min(p.height, y + half) };
  return box.right - box.left > 24 && box.bottom - box.top > 24 ? box : null;
}

/** How the four pictures are laid out, and the words that tell the model what is in them. */
export function arrange(person: Picture, head: Box | null, garments: { name: string; picture: Picture }[]): { pictures: Picture[]; prompt: string } {
  const pictures = [within(person, SMALL), ...(head ? [within(person, SMALL, head)] : [])];
  const each = Math.ceil(garments.length / (PICTURES - pictures.length));
  const words: string[] = [];
  for (let i = 0; i < garments.length; i += each) {
    const [a, b] = garments.slice(i, i + each);
    const n = pictures.length;
    words.push(`${a.name} (image ${n}${b ? ", left" : ""})`, ...(b ? [`${b.name} (image ${n}, right)`] : []));
    pictures.push(b ? sideBySide(a.picture, b.picture, SMALL) : within(a.picture, SMALL));
  }
  return {
    pictures,
    prompt: `Edit image 0, a photo of a person.${head ? " Image 1 is a close-up of the same person's face." : ""} Change only the clothes: dress the person in ${words.join("; ")}. Take only the named piece from each of those pictures, never the people in them. Pieces that replace something the person wears take its place; open jackets, cardigans and overshirts go over the top. ${
      head ? "The face must be exactly the face in image 1: same eyes, nose, mouth, skin and age, no makeup added, no beautifying." : "Keep the face and anything in front of it as in image 0."
    } Keep the hair, body size and shape, pose, arms, hands, camera angle, framing and background of image 0. Realistic photo.`,
  };
}

export async function tryOn(env: Env, photo: Photo & { bytes: Uint8Array }, garments: Garment[]): Promise<Response> {
  if (!env.AI || (await spentToday(env.DB)) >= (Number(env.AI_DOLLARS_PER_DAY) || 0) * SHARE_OF_LIMIT) {
    throw new HttpError(503, "Trying on is used up for today. It's back tomorrow.");
  }
  if (photo.contentType !== "image/jpeg") throw new HttpError(400, "Send the photo as a JPEG.");
  let person: Picture;
  try {
    person = open(photo.bytes);
  } catch {
    throw new HttpError(400, "That photo can't be opened. Try another one.");
  }
  const clothes = await Promise.all(garments.map((g) => loadPhoto(g.image, SMALL, SMALL)));
  if (clothes.some((c) => c?.content_type !== "image/jpeg")) throw new HttpError(502, "The store's picture didn't load. Try another piece.");

  const [found, head] = await Promise.all([
    inspect(env, { content_type: photo.contentType, base64: photo.base64 }, clothes.map((c) => c!)),
    findHead(env, photo, person),
  ]);
  if (!found) throw new HttpError(503, "Trying on isn't working right now. Try again in a minute.");
  if (found.person < 0.5) throw new HttpError(422, "I need a photo with one person in it, from the knees up or more.");
  // Measured on 2026-12-24: grown women and men get 0.95 and more, photos of children and teenagers up to 0.73
  if (found.adult < 0.9 || found.minor > 0.1) throw new HttpError(422, "I only make these pictures when the photo clearly shows an adult. Here's your look, laid out instead.");
  if (found.bare.some((p) => p >= 0.5)) throw new HttpError(422, "I don't put underwear, swimwear or see-through clothes on photos.");

  const { pictures, prompt } = arrange(person, head, garments.map((g, i) => ({ name: g.name.slice(0, 90), picture: open(Uint8Array.from(atob(clothes[i]!.base64), (c) => c.charCodeAt(0))) })));
  // The photo's own shape, at about a megapixel, in steps of 16 as the model wants
  const k = Math.sqrt(1_000_000 / (person.width * person.height));
  const side = (n: number) => Math.min(1920, Math.max(256, Math.floor((n * k) / 16) * 16));
  const form = new FormData();
  pictures.forEach((p, i) => form.append(`input_image_${i}`, new Blob([save(p)], { type: "image/jpeg" }), `${i}.jpg`));
  form.append("prompt", prompt);
  form.append("width", String(side(person.width)));
  form.append("height", String(side(person.height)));
  const packed = new Response(form);

  const started = Date.now();
  let image: string;
  try {
    const result: any = await Promise.race([
      env.AI.run(MODEL as any, { multipart: { body: packed.body, contentType: packed.headers.get("content-type") } } as any),
      new Promise((_, no) => setTimeout(() => no(new Error("too slow")), TIMEOUT_MS)),
    ]);
    image = String(result?.image ?? "");
    if (!image) throw new Error("no picture in the reply");
  } catch (error) {
    console.error(`${MODEL} failed after ${Date.now() - started} ms: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
    throw new HttpError(503, "The picture didn't work out this time. Try again, or use another photo.");
  }
  await addSpend(env.DB, DOLLARS);
  console.log(JSON.stringify({ ai: MODEL, garments: garments.length, face: Boolean(head), ms: Date.now() - started }));
  const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "content-type": bytes[0] === 0x89 ? "image/png" : "image/jpeg", "cache-control": "no-store" } });
}
