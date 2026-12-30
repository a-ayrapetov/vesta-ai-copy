import { shopChoice } from "../shared/offer";
import { offerKey, offerSizes } from "../shared/offerKey";
import { additions, makeTransfer, readTransfer } from "../shared/transfer";
import { runInNewContext } from "node:vm";
import { it, expect, vi } from "vitest";
import source from "../client/public/shop/store.js?raw";
import { toItem } from "../worker/shop";

const url = "https://seller.invalid/shared";
const red = "https://cdn.shopify.com/red-s.jpg";
const blue = "https://cdn.shopify.com/red-m.jpg";
const base = { url, priceCents: 4200, store: "Sample", image: red };
const medium = { ...base, size: "M", image: blue };
const listing = { ...base, sizes: ["M"], images: [red, blue], sizeOffers: [medium] };

// Run the shipped script up to the card boundary. No browser or remote requests.
const stub = () => ({ childNodes: [], append(node: unknown) { (this.childNodes as unknown[]).push(node); }, querySelector: stub, addEventListener() {}, setAttribute() {}, hasAttribute() { return false; } });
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

it("a legacy inferred size survives as data but never as a label after reload or transfer", () => {
  const legacy = JSON.parse(JSON.stringify(common));
  const older = { ...legacy, gid: "gid://shopify/Product/100" };
  const restored = readTransfer(JSON.stringify(makeTransfer({ saved: [older], looks: [], fit: null }, false).file)).saved[0];
  expect(restored.sizes).toEqual(["M"]);
  for (const item of [common, older, restored, known, { ...known, listedSize: "L" }]) {
    expect(offerSizes(item)).toBe("Check size at store");
    expect(offerSizes(item, true)).not.toContain("Listed size M");
  }
  expect(offerSizes({ ...common, sizes: ["M", "L"] }, true)).toBe("Listed sizes M, L");
  expect(offerSizes({ ...common, sizes: [] })).toBe("");
});

it.each(["save", "try"] as const)("only positive storefront evidence confirms the %s size", action => {
  const pick = (item: object) => shopChoice(JSON.stringify({ at: 5, action, item }), 5, action);
  const unselected = cardFor({ ...listing, ...common }).item;
  const selected = cardFor({ ...listing, ...common }, "M").item;
  expect(unselected.listedSize).toBeUndefined();
  expect(selected.listedSize).toBe("M");
  const exact = pick(selected)!;
  expect(exact.listedSize).toBe("M");
  expect(offerSizes(exact)).toBe("Listed size M");
  expect(offerKey(exact)).not.toBe(offerKey({ ...exact, listedSize: undefined }));
  expect(offerKey(exact)).not.toBe(offerKey({ ...common, image: exact.image, variantId: "listed", sellerId: "m" }));
  expect(offerSizes(JSON.parse(JSON.stringify(exact)))).toBe("Listed size M");
  const file = makeTransfer({ saved: [exact], looks: [], fit: null }, false).file;
  expect(offerSizes(readTransfer(JSON.stringify(file)).saved[0])).toBe("Listed size M");
  for (const sizes of [[], ["S"], ["S", "M"]]) expect(pick({ ...exact, sizes })).toBeNull();
  expect(pick({ ...exact, listedSize: "" })).toBeNull();
});

it("Saved, details and fitting give the same guidance after an upgrade", async () => {
  vi.doMock("../client/Offers.css", () => ({}));
  vi.doMock("../client/people.css", () => ({}));
  vi.doMock("../client/Mine", () => ({ useMine: () => ({ isSaved: () => true }) }));
  vi.stubGlobal("navigator", { userAgent: "Test", language: "en-US" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { Card } = await import("../client/Rail");
    const { TryOn } = await import("../client/TryOn");
    const { Sheet } = await import("../client/Sheet");
    for (const item of [known, { ...known, listedSize: "M" }, { ...known, name: "Blue jeans", listedColor: "Red" }]) {
      const screens = [
        createElement(Card, { item, showSizes: true }),
        createElement(Sheet, { item, onItem() {}, onClose() {} }),
        createElement(TryOn, { items: [item] }),
        createElement(TryOn, { items: [item, { ...item, name: "Boots", sizes: [] }] }),
      ];
      for (const screen of screens) {
        const html = renderToStaticMarkup(screen);
        if ("listedColor" in item) {
          expect(html).toMatch(/Color Red/i);
          expect(html).toContain("Blue jeans");
        }
        if ("listedSize" in item) expect(html).toContain("Listed size M");
        else {
          expect(html).not.toContain("Listed size M");
          expect(html).toContain("Check size at store");
        }
      }
    }
  } finally {
    vi.unstubAllGlobals();
    vi.doUnmock("../client/Offers.css");
    vi.doUnmock("../client/people.css");
    vi.doUnmock("../client/Mine");
  }
});

it("clearing an older unverified save explicitly keeps the same-size replacement safe from stale taps", async () => {
  const store = await import("../client/store");
  const old = { item: known, at: 1 };
  const exact = { item: { ...known, listedSize: "M" }, at: 2 };
  await store.saveShopOffer(known.id, old);
  try {
    expect(await store.saveShopOffer(known.id, exact)).toEqual({ added: false, entry: old });
    expect(await store.removeSavedOffer(exact.item)).toEqual(old);
    expect(await store.removeSavedOffer(known)).toBeUndefined();
    expect(await store.saveShopOffer(known.id, exact)).toEqual({ added: true, entry: exact });
    expect(await store.removeSavedOffer(old.item)).toEqual(exact);
    expect(await store.get("saved", known.id)).toEqual(exact);
  } finally { await store.drop("saved", known.id); }
});

const colorMatch = { required: ["blue"], excluded: ["red"] };
const multicolorJeans = {
  id: "gid://shopify/Product/51", title: "Blue jeans",
  options: [{ name: "Size", values: [{ label: "M" }, { label: "L" }] }],
  media: [{ url: "https://fixture.invalid/generic-red.jpg" }],
  variants: ["Red", "Blue"].map((label, i) => ({
    id: "gid://shopify/ProductVariant/" + i,
    url: "https://fixture.invalid/item?variant=" + i, media: [{ url: "https://fixture.invalid/image/" + i }],
    price: { amount: i ? 5000 : 1900, currency: "USD" }, seller: { id: "gid://shopify/Seller/" + i, name: "Store " + i },
    options: [{ name: "Color", label }, { name: "Size", label: "M" }],
  })),
};
const [redJeans, blueJeans] = multicolorJeans.variants;
const blueMedium = { requestedSize: "m", maxPriceCents: 5000, offerColors: colorMatch };
it("matches color and size on a single priced offer and preserves that seller through Save and fitting", () => {
  const item = toItem(multicolorJeans, "USD", blueMedium)!;
  expect(item).toMatchObject({ sizes: ["M"], listedSize: "M", sellerId: blueJeans.seller.id,
    variantId: blueJeans.id, priceCents: 5000, images: [blueJeans.media[0].url] });
  for (const action of ["try", "save"] as const) {
    const raw = JSON.stringify({ at: 5, action, item });
    expect(shopChoice(raw, 5, action)).toEqual(item);
  }
  const store = toItem(multicolorJeans, "USD", { ...blueMedium, sizeOffers: true });
  expect(store?.sizeOffers).toEqual([{ size: "M", variantId: blueJeans.id, sellerId: blueJeans.seller.id, url: blueJeans.url,
    image: blueJeans.media[0].url, store: blueJeans.seller.name, listedColor: "Blue", priceCents: 5000 }]);
  expect(toItem(multicolorJeans, "USD", { ...blueMedium, requestedSize: "l" })).toBeNull();
});
it("a missing color or an unrelated gallery cannot substantiate the requested option", () => {
  for (const uncertain of [{ ...blueJeans, media: [] }, { ...blueJeans, options: [{ name: "Size", label: "M" }] }]) {
    expect(toItem({ ...multicolorJeans, variants: [redJeans, uncertain] }, "USD", blueMedium)).toBeNull();
  }
});
it("an excluded color is filtered even without a positive color", () => {
  expect(toItem(multicolorJeans, "USD", { ...blueMedium, offerColors: { required: [], excluded: ["red"] } })?.url).toBe(blueJeans.url);
});

it.each(["Color", "Colour", "Colorway", "Colourway"])("keeps a neutral search neutral and labels the actual %s", option => {
  for (const title of ["Blue jeans", "Red jeans", "Straight leg jeans"]) {
    for (const firstCheap of [false, true]) for (const reverse of [false, true]) {
      const variants = multicolorJeans.variants.map((v, i) => ({
        ...v, price: { ...v.price, amount: (i === 0) === firstCheap ? 1900 : 5000 },
        options: [{ ...v.options[0], name: option }, v.options[1]],
      }));
      const winner = variants[firstCheap ? 0 : 1];
      const listing = { ...multicolorJeans, title, variants: reverse ? variants.reverse() : variants };
      const result = toItem(listing, "USD", { requestedSize: "M" });
      expect(result).toMatchObject({ name: title, listedColor: winner.options[0].label, listedSize: "M",
        priceCents: 1900, image: winner.media[0].url, url: winner.url, variantId: winner.id, sellerId: winner.seller.id });
      expect(result?.images).toEqual([winner.media[0].url]);
    }
  }
});

it("never identifies a mixed-color gallery as an exact variant image on a neutral search", () => {
  const product = { ...multicolorJeans, variants: [{ ...redJeans, media: [] }, blueJeans] };
  expect(toItem(product, "USD", { requestedSize: "M" })).toMatchObject({ url: blueJeans.url, listedColor: "Blue" });
});

it("a size change transfers its chosen color to the card, Saved and fitting", () => {
  const product = { ...multicolorJeans, variants: [
    { ...redJeans, options: [redJeans.options[0], { name: "Size", label: "S" }] }, blueJeans,
  ] };
  const listing = toItem(product, "USD", { sizeOffers: true });
  expect(cardFor(listing).item).toMatchObject({ listedColor: "Red", listedSize: "S" });
  const item = cardFor(listing, "M").item;
  for (const action of ["save", "try"] as const) {
    expect(shopChoice(JSON.stringify({ action, at: 2, item }), 2, action)).toMatchObject({
      name: product.title, url: blueJeans.url, listedSize: "M", listedColor: "Blue", priceCents: 5000,
    });
  }
  const legacy = { ...listing, sizeOffers: [{ ...medium, listedColor: undefined }] };
  expect(cardFor(legacy, "M").item.listedColor).toBeUndefined();
});

it("preserves chosen colors across backup and detects a different or legacy offer", () => {
  const selected = { ...known, listedColor: "Red" };
  const look = { id: "look", name: "Run", pieces: [offerKey(selected)] };
  const backup = readTransfer(JSON.stringify(makeTransfer({ saved: [selected], looks: [look], fit: null }, false).file));
  expect(backup.saved).toEqual([selected]);
  expect(backup.looks).toHaveLength(1);
  expect(offerKey(selected)).toBe(offerKey({ ...known, listedColor: "red" }));
  for (const item of [known, { ...known, listedColor: "Blue" }]) {
    expect(offerKey(item)).not.toBe(offerKey(selected));
    expect(additions({ saved: [item], looks: [], fit: null }, backup).looks).toEqual([]);
  }
});

it("rejects unusable or misleading color labels at the Shop boundary", () => {
  for (const listedColor of ["", "    ", "a".repeat(81), "Red\nBlue", "Red\u202eGold", "<img>"]) {
    expect(shopChoice(JSON.stringify({ at: 2, item: { ...known, listedColor } }), 2)).toBeNull();
  }
});

it("checks the product name and the option together before displaying an offer", () => {
  const product = { ...multicolorJeans, title: "WWII style jeans", variants: [
    { ...redJeans, options: [{ name: "Colour", label: "SS" }, redJeans.options[1]] }, blueJeans,
  ] };
  expect(toItem(product, "USD", { requestedSize: "M" })).toMatchObject({ url: blueJeans.url, listedColor: "Blue" });
});
