import { z } from "zod";
import { bodyProfileInputSchema, type BodyProfileInput } from "./bodyProfile";
import { itemSchema } from "./offer";
import { legacyOffer as offer, offerKey } from "./offerKey";
import type { Item } from "./types";

export const MAX_BYTES = 5_000_000;
const MAX_ITEMS = 2000;
type Look = { id: string; name: string; pieces: string[] };
export type Local = { saved: Item[]; looks: Look[]; fit: BodyProfileInput | null };
const distinct = (keys: string[]) => keys.length === new Set(keys).size;

function publicLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
      ![...url.searchParams.keys()].some(k => /(?:^|[_-])(key|token|password|secret|auth|signature|session)$/i.test(k));
  } catch { return false; }
}

// Only catalog images can be loaded after importing a file. No arbitrary image hosts or local photos.
const image = z.string().max(2000).startsWith("https://cdn.shopify.com/").refine(publicLink);
const item = itemSchema.omit({ fitNote: true }).extend({
  url: itemSchema.shape.url.refine(publicLink), image, images: z.array(image).min(1).max(5),
}).strict();
const look = z.strictObject({
  id: z.string().regex(/^[\w-]{1,80}$/), name: z.string().trim().min(1).max(48),
  pieces: z.array(z.string().max(4300)).min(1).max(4).refine(distinct),
});
const fileSchema = z.strictObject({
  format: z.literal("Vesta"), version: z.literal(1), fit: bodyProfileInputSchema.nullable(),
  saved: z.array(item), looks: z.array(look),
});
export type TransferFile = z.infer<typeof fileSchema>;

function checkFile(data: unknown): TransferFile {
  const candidate = data as Partial<TransferFile>;
  if (!Array.isArray(candidate?.saved) || candidate.saved.length > MAX_ITEMS ||
      !Array.isArray(candidate.looks) || candidate.looks.length > MAX_ITEMS) throw Error();
  const file = fileSchema.parse(candidate);
  const available = new Set(file.saved.map(offer));
  if (!distinct(file.saved.map(s => s.id)) || !distinct(file.looks.map(l => l.id)) ||
      file.saved.some(s => !s.images.includes(s.image)) ||
      file.looks.some(l => l.pieces.some(key => !available.has(key)))) throw Error();
  return file;
}

export function readTransfer(text: string) {
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) throw Error();
  return checkFile(JSON.parse(text));
}

export function makeTransfer(local: Local, includeFit: boolean) {
  const saved = local.saved.flatMap(s => {
    const parsed = item.strip().safeParse(s);
    return parsed.success && parsed.data.images.includes(parsed.data.image) ? [parsed.data] : [];
  });
  // Keep version 1 portable. Only shorten a reference after checking its precise offer.
  const available = new Map(saved.map(item => [offerKey(item), offer(item)]));
  for (const item of saved) available.set(offer(item), offer(item));
  const looks = local.looks.filter(l => l.pieces.every(key => available.has(key)))
    .map(l => ({ ...l, pieces: l.pieces.map(key => available.get(key)!) }));
  const file = checkFile({ format: "Vesta", version: 1, saved, looks, fit: includeFit ? local.fit : null });
  return { file, skipped: local.saved.length - saved.length + local.looks.length - looks.length };
}

/** Keep the original offer if a product ID exists here with another size, store or price. */
export function additions(local: Local, file: TransferFile): Local {
  const ids = new Set(local.saved.map(s => s.id));
  const saved = file.saved.filter(s => !ids.has(s.id));
  const localOffers = new Set([...local.saved, ...saved].map(offerKey));
  const available = new Set(file.saved.filter(item => localOffers.has(offerKey(item))).map(offer));
  const looksById = new Set(local.looks.map(l => l.id));
  const names = new Set(local.looks.map(l => l.name.trim().toLowerCase()));
  const looks = file.looks.filter(l => {
    const name = l.name.trim().toLowerCase();
    if (looksById.has(l.id) || names.has(name) || l.pieces.some(key => !available.has(key))) return false;
    names.add(name);
    return true;
  });
  return { saved, looks, fit: local.fit ? null : file.fit };
}
