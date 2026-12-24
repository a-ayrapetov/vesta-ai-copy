/**
 * Try it on: the shopper's photo, wearing store clothes. Researched and first written by Duet.
 * Pruna P-Image Try-On, called through the site's own Cloudflare account:
 * https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/
 * Photos go out inside the request and are never stored or logged here. Pruna deletes them
 * within an hour, its suppliers within 30 days: https://docs.api.pruna.ai/terms (section 6.5)
 */
import { addSpend, spentToday } from "./data";
import { HttpError, type Env } from "./env";
import { inspect, loadPhoto } from "./eyes";

const MODEL = "pruna/p-image-try-on";
const DOLLARS = { picture: 0.015, garment: 0.008 };
const TIMEOUT_MS = 60_000;
/** The rest of the daily limit is kept for the chat, which is what people come for. */
const SHARE_OF_LIMIT = 0.8;

export interface Garment { name: string; image: string }

export async function tryOn(env: Env, person: { contentType: string; base64: string }, garments: Garment[]): Promise<Response> {
  if (!env.AI || (await spentToday(env.DB)) >= (Number(env.AI_DOLLARS_PER_DAY) || 0) * SHARE_OF_LIMIT) {
    throw new HttpError(503, "Trying on is used up for today. It's back tomorrow.");
  }
  const pictures = await Promise.all(garments.map((g) => loadPhoto(g.image, 1024)));
  if (pictures.some((p) => !p)) throw new HttpError(502, "The store's picture didn't load. Try another piece.");
  const clothes = pictures as NonNullable<(typeof pictures)[number]>[];

  const found = await inspect(env, { content_type: person.contentType, base64: person.base64 }, clothes);
  if (!found) throw new HttpError(503, "Trying on isn't working right now. Try again in a minute.");
  if (found.person < 0.5) throw new HttpError(422, "I need a photo with one person in it, from the knees up or more.");
  if (found.adult < 0.5) throw new HttpError(422, "Trying on is for adults only.");
  if (found.bare.some((p) => p >= 0.5)) throw new HttpError(422, "I don't put underwear, swimwear or see-through clothes on photos.");

  const started = Date.now();
  let result: any;
  try {
    result = await Promise.race([
      (env.AI.run as (model: string, input: unknown) => Promise<unknown>)(MODEL, {
        person_image: `data:${person.contentType};base64,${person.base64}`,
        garment_images: clothes.map((c) => `data:${c.content_type};base64,${c.base64}`),
        prompt: `Take only this from each picture: ${garments.map((g, i) => `picture ${i + 1}: the ${g.name}`).join("; ")}. Keep the person's face, body, pose, other clothes and background as they are.`,
        output_format: "jpg",
      }),
      new Promise((_, no) => setTimeout(() => no(new Error("too slow")), TIMEOUT_MS)),
    ]);
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/data:[^\s"']{0,40};base64,[\w+/=]+/g, "[photo]").slice(0, 300);
    console.error(`${MODEL} failed after ${Date.now() - started} ms: ${message}`);
    // https://developers.cloudflare.com/ai-gateway/reference/troubleshooting
    if (/\b(7003|5004|3006)\b|invalid image|user input/i.test(message)) throw new HttpError(422, "That photo didn't work. Use a clear one of yourself, standing.");
    throw new HttpError(503, "Trying on isn't working right now. Try again in a minute.");
  }
  await addSpend(env.DB, DOLLARS.picture + DOLLARS.garment * garments.length);
  console.log(JSON.stringify({ ai: MODEL, garments: garments.length, ms: Date.now() - started }));

  const address = String(result?.result?.image ?? "");
  if (!/^(https:|data:image\/)/.test(address)) throw new HttpError(502, "No picture came back. Try again.");
  const picture = await fetch(address);
  if (!picture.ok) throw new HttpError(502, "No picture came back. Try again.");
  return new Response(picture.body, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
}
