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
