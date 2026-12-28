import { shopChoice } from "../shared/offer";
import { offerKey } from "../shared/offerKey";
import { additions, makeTransfer, readTransfer } from "../shared/transfer";
import { runInNewContext } from "node:vm";
import { it, expect } from "vitest";
import source from "../client/public/shop/store.js?raw";
import { toItem } from "../worker/shop";

const url = "https://seller.invalid/shared";
const red = "https://cdn.shopify.com/red-s.jpg";
const blue = "https://cdn.shopify.com/red-m.jpg";
const base = { url, priceCents: 4200, store: "Sample", image: red };
const medium = { ...base, size: "M", image: blue };
const listing = { ...base, sizes: ["M"], images: [red, blue], sizeOffers: [medium] };

// Run the shipped script up to the card boundary. No browser or remote requests.
const stub = () => ({ childNodes: [], querySelector: stub, addEventListener() {}, setAttribute() {}, hasAttribute() { return false; } });
const cardFor = runInNewContext(source + `
  card = (item, sizeLabel) => ({ item, sizeLabel });
  products.replaceChildren = first => products.first = first;
  (product, filter = "", cap = "") => {
    items = [product]; size.value = filter; price.value = cap;
    render(); return products.first;
  }
`, {
  URL, document: { documentElement: stub(), getElementById: stub, createElement: stub, querySelector: stub, querySelectorAll: () => [] },
  window: stub(), history: { replaceState() {} }, performance: {},
});

it("keeps a legacy same-price, same-link listing unlabelled until its matching photo is chosen", () => {
  expect(cardFor(listing)).toMatchObject({ sizeLabel: "", item: { image: red, images: [red], sizes: [] } });
  expect(cardFor(listing, "M")).toMatchObject({ sizeLabel: "M", item: { image: blue, images: [blue], sizes: ["M"], url, priceCents: 4200 } });
  expect(cardFor(listing, "M", "41")).toBeUndefined();
  expect(cardFor(listing)).toMatchObject({ sizeLabel: "", item: { image: red, sizes: [] } });
});

it("preserves the original seller until the shopper picks the other seller's size", () => {
  const alternative = { ...medium, image: red, store: "Other" };
  const product = { ...listing, sizeOffers: [alternative] };
  expect(cardFor(product)).toMatchObject({ sizeLabel: "", item: { store: base.store, sizes: [] } });
  expect(cardFor(product, "M")).toMatchObject({ sizeLabel: "M", item: { store: "Other", images: [red], sizes: ["M"] } });
  expect(cardFor({ ...product, sizeOffers: [{ ...alternative, store: base.store }] })).toMatchObject({ sizeLabel: "M" });
});

it("distinguishes sellers with the same display name and variants sharing a gallery", () => {
  const featured = { ...base, sellerId: "seller", variantId: "S" };
  const exact = { ...featured, size: "S" };
  for (const difference of [{ variantId: "M" }, { sellerId: "other" }, { store: "Other" }]) {
    const alternate = { ...exact, size: "M", ...difference };
    const item = { ...listing, ...featured, sizeOffers: [alternate] };
    expect(cardFor(item)).toMatchObject({ sizeLabel: "", item: { sizes: [] } });
    expect(cardFor(item, "M")).toMatchObject({ sizeLabel: "M", item: { ...featured, ...difference, sizes: ["M"], images: [red] } });
    expect(cardFor({ ...item, sizes: ["S", "M"], sizeOffers: [alternate, exact] })).toMatchObject({ sizeLabel: "S" });
  }
});

it("keeps legacy same-picture ambiguity when only a price cap is selected", () => {
  const discounted = { ...medium, priceCents: 3900 };
  const product = { ...listing, sizes: ["M", "L"], sizeOffers: [discounted, { ...discounted, size: "L" }] };
  expect(cardFor(product, "", "40")).toMatchObject({ sizeLabel: "", item: { priceCents: 3900, sizes: ["M", "L"] } });
  expect(cardFor(product, "L", "40")).toMatchObject({ sizeLabel: "L", item: { priceCents: 3900, sizes: ["L"] } });
});

it("retains the actual shop and variant IDs when the featured product has no size", () => {
  const variant = (id: string, size: string, available = true) => ({
    id, url, seller: { name: "Sample", id: "shop-" + id }, media: [{ url: red }],
    options: [{ name: "Size", label: size }], price: { amount: 4200, currency: "USD" }, availability: { available },
  });
  const product = { id: "99", title: "Pleated dress", variants: [variant("a", ""), variant("b", "M"), variant("c", "S", false)] };
  const result = toItem(product, "USD", { sizeOffers: true });
  expect(result).toMatchObject({ variantId: "a", sellerId: "shop-a", sizes: ["M"],
    sizeOffers: [{ variantId: "b", sellerId: "shop-b", size: "M" }] });
  expect(cardFor(result)).toMatchObject({ sizeLabel: "", item: { sizes: [] } });
  expect(cardFor(result, "M")).toMatchObject({ sizeLabel: "M", item: { variantId: "b", sellerId: "shop-b", sizes: ["M"] } });
  expect(cardFor(result, "S")).toBeUndefined();
});

it("keeps an unreported size unknown even when every legacy field collides", () => {
  const product = { id: "99", title: "Pleated dress", variants: ["", "M"].map(label => ({
    url, seller: { name: "Sample" }, media: [{ url: red }],
    options: [{ name: "Size", label }], price: { amount: 4200, currency: "USD" },
  })) };
  const result = toItem(product, "USD", { sizeOffers: true });
  expect(cardFor(result)).toMatchObject({ sizeLabel: "", item: { sizes: [] } });
  expect(cardFor(result, "M")).toMatchObject({ sizeLabel: "M", item: { sizes: ["M"] } });
});

const common = { ...base, id: "shop-10", name: "Dress", currency: "USD", images: [red], sizes: ["M"], about: "" };
const known = { ...common, variantId: "gid://shopify/ProductVariant/7", sellerId: "gid://shopify/Shop/5" };

it.each(["try", "save"] as const)("passes the exact seller and variant across a scoped %s handoff", action => {
  const scope = "e".repeat(32);
  const pick = (change: object, workspace = scope) => shopChoice(
    JSON.stringify({ item: { ...known, ...change }, action, at: 1, scope }), 1, action, workspace);
  expect(pick({ scope: "forged", secret: "not-a-product-field", owned: true })).toEqual(known);
  expect(pick({}, "a".repeat(32))).toBeNull();
  for (const bad of ["", "token=private", "https://user:password@example.invalid", "x".repeat(201), "v\n", "../other"]) {
    expect(pick({ variantId: bad })).toBeNull();
    expect(pick({ sellerId: bad })).toBeNull();
  }
  expect(pick({ variantId: "gid://shopify/Shop/7" })).toBeNull();
  expect(pick({ sellerId: "gid://shopify/Shop/7?token=test" })).toBeNull();
  expect(pick({ variantId: "v-8", sellerId: "merchant_8" })).toMatchObject({ variantId: "v-8", sellerId: "merchant_8" });
});

it("a stale variant cannot remove a Saved item even when every displayed field collides", async () => {
  const store = await import("../client/store");
  const row = { item: known, at: 1 };
  await store.saveShopOffer(known.id, row);
  try {
    const historic = JSON.stringify([common.id, common.url, ["m"], common.store, common.currency, common.priceCents, common.image]);
    expect(offerKey(common)).toBe(historic);
    for (const stale of [common, { ...known, variantId: "B" }, { ...known, sellerId: "B" },
      { ...known, variantId: undefined }, { ...known, sellerId: undefined }]) {
      expect(offerKey(stale)).not.toBe(offerKey(known));
      expect(await store.removeSavedOffer(stale)).toEqual(row);
      expect(await store.get("saved", known.id)).toEqual(row);
    }
    expect(await store.removeSavedOffer(known)).toBeUndefined();
  } finally { await store.drop("saved", known.id); }
});

it("importing a backup cannot bind an outfit to a different variant or unknown legacy choice", () => {
  const look = { id: "look", name: "Run", pieces: [offerKey(known)] };
  const source = { saved: [known], looks: [look], fit: null };
  const backup = readTransfer(JSON.stringify(makeTransfer(source, false).file));
  expect(backup.saved).toEqual([known]);
  for (const item of [common, { ...known, variantId: "other" }, { ...known, sellerId: "other" }]) {
    expect(additions({ ...source, looks: [], saved: [item] }, backup).looks).toEqual([]);
  }
  expect(additions({ ...source, looks: [] }, backup).looks).toHaveLength(1);
});
