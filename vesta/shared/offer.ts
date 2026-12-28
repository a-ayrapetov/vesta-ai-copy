import * as z from "zod";

export const https = z.string().max(2000).refine((u) => u.startsWith("https://"), "must be an https link");
// Public catalog references only. Never interpret a variant or seller as a link or login.
export const variantId = z.string().max(200).regex(/^(?:gid:\/\/shopify\/ProductVariant\/)?[\w-]+$/);
export const sellerId = z.string().max(200).regex(/^(?:gid:\/\/shopify\/(?:Shop|Seller)\/)?[\w-]+$/);
export const listedColor = z.string().min(1).max(80).regex(/^[^<>\p{Cc}\p{Cf}]+$/u).refine(c => c.trim() === c);
export const itemSchema = z.object({
  id: z.string().regex(/^shop-[\w-]{1,80}$/),
  gid: z.string().startsWith("gid://shopify/").max(120).optional(),
  variantId: variantId.optional(),
  sellerId: sellerId.optional(),
  listedColor: listedColor.optional(),
  listedSize: z.string().min(1).max(60).optional(),
  name: z.string().min(1).max(200),
  image: https,
  images: z.array(https).max(5),
  url: https,
  store: z.string().max(120).optional(),
  priceCents: z.number().int().nonnegative().optional(),
  currency: z.string().max(3).optional(),
  sizes: z.array(z.string().max(60)).max(20),
  rating: z.object({ value: z.number(), count: z.number() }).optional(),
  about: z.string().max(500),
  fitNote: z.string().max(300).optional(),
});

const pending = z.object({
  scope: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  action: z.enum(["save", "try"]).default("save"),
  at: z.number().int(),
  item: itemSchema.extend({ currency: z.literal("USD"), priceCents: z.number().int().positive() }),
});

/** A public catalog choice can cross one private sign-in, in this tab, for up to ten minutes. */
export function shopChoice(text: string, now = Date.now(), intent: "save" | "try" = "save", workspace?: string) {
  if (text.length > 20_000) return null;
  try {
    const { at, item, action, scope } = pending.parse(JSON.parse(text));
    if (action !== intent || scope !== workspace) return null;
    if (at > now || now - at > 600_000 || !item.images.includes(item.image)) return null;
    if (item.listedSize !== undefined && (item.sizes.length !== 1 || item.listedSize !== item.sizes[0] || !item.listedSize.trim())) return null;
    for (const address of [item.url, ...item.images]) {
      const url = new URL(address);
      if (url.protocol !== "https:" || url.username || url.password) return null;
    }
    return item;
  } catch {
    return null;
  }
}
