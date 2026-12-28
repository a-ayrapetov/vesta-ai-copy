import type { Item } from "./types";

export type Offer = Pick<Item, "id"> & Partial<Pick<Item, "url" | "sizes" | "store" | "currency" | "priceCents" | "image" | "variantId" | "sellerId">>;

/** A merchant can reuse its product page across sizes, sellers and prices. */
export function offerKey(item: Offer) {
  const sizes = [...new Set((item.sizes ?? []).map(size => size.trim().toLowerCase()))].sort();
  const fields = [item.id, item.url, sizes, item.store, item.currency, item.priceCents, item.image];
  // Preserve old exact outfit references byte for byte. Unknown IDs cannot match known ones.
  if (item.variantId !== undefined || item.sellerId !== undefined) fields.push(item.variantId, item.sellerId);
  return JSON.stringify(fields);
}

/** The original look and version 1 file refer to a product by ID and URL only. */
export const legacyOffer = (item: Offer) => JSON.stringify([item.id, item.url]);

/** Keep unknown prices distinct from free pieces and never mix currencies. */
export function lookTotal(items: Pick<Item, "priceCents" | "currency">[]): number | undefined {
  let cents = 0;
  for (const item of items) {
    if (item.priceCents === undefined || (item.currency && item.currency !== "USD")) return;
    cents += item.priceCents;
  }
  return cents;
}
