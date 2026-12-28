import { expect, test } from "vitest";
import { offerKey } from "../shared/offerKey";
import { additions, makeTransfer, readTransfer, MAX_BYTES } from "../shared/transfer";

const image = "https://cdn.shopify.com/s/files/1/1.jpg";
const coat = { id: "shop-1", name: "Wool coat", image, images: [image], priceCents: 7950,
  url: "https://store.example/coat?variant=8", currency: "USD", sizes: ["M"], about: "" };
const look = { id: "look-1", name: "Friday", pieces: [JSON.stringify([coat.id, coat.url])] };
const origin = { saved: [coat], looks: [look], fit: { heightCm: 172, measurements: { waist: 70 } } };
const file = makeTransfer(origin, true).file;
const empty = { saved: [], looks: [], fit: null };
const read = (data: object) => readTransfer(JSON.stringify(data));

test("a Vesta file restores exact offers, looks and optional fit without duplicates", () => {
  const imported = read(file);
  expect(imported.saved).toEqual([coat]);
  expect(imported.looks).toEqual([look]);
  expect(additions(empty, imported)).toMatchObject(origin);
  expect(additions(origin, imported)).toEqual(empty);
  expect(makeTransfer(origin, false).file.fit).toBeNull();
});

test("a changed variant, existing profile or edited look on this phone wins", () => {
  const other = { ...coat, url: "https://store.example/coat?variant=9" };
  expect(additions({ ...empty, saved: [other], fit: { audience: "any" } }, file)).toEqual(empty);
  expect(additions({ ...empty, saved: [coat] }, file).looks).toEqual([look]);
  expect(additions({ ...empty, looks: [{ ...look, name: "New name" }] }, file).looks).toEqual([]);
  expect(additions({ ...empty, looks: [{ ...look, id: "other" }] }, file).looks).toEqual([]);
});

test("a backup cannot silently switch an outfit to a different size at the same URL", () => {
  const other = { ...coat, sizes: ["L"] };
  expect(additions({ ...empty, saved: [other] }, file).looks).toEqual([]);
  const exact = { ...look, pieces: [offerKey(coat)] };
  expect(makeTransfer({ ...origin, looks: [exact] }, true).file).toEqual(file);
  expect(makeTransfer({ ...origin, saved: [other], looks: [exact] }, true).skipped).toBe(1);
});

test("backups omit body hints, private data and broken looks", () => {
  const privateData = { ...coat, fitNote: "body hint", photo: "personal", sizeOffers: [], history: [] };
  const source = { ...origin, saved: [privateData], chats: ["private"], me: "photo" };
  expect(read(makeTransfer(source, false).file).saved).toEqual([coat]);
  const incomplete = makeTransfer({ ...origin, saved: [{ ...coat, image: "blob:photo" }] }, false);
  expect(incomplete.file).toMatchObject(empty);
  expect(incomplete.skipped).toBe(2);
});

test("reject unrecognized backups, invalid measurements, unexpected photos and dangling pieces", () => {
  for (const invalid of [{ version: 77 }, { me: "x" }, { fit: { heightCm: 77 } }, { fit: { photo: image } },
    { looks: [look, look] }, { saved: [coat, coat] }, { saved: [] }, { saved: [{ ...coat, fitNote: "x" }] },
    { looks: [{ ...look, pieces: [...look.pieces, ...look.pieces] }] }]) {
    expect(() => read({ ...file, ...invalid })).toThrow();
  }
  expect(() => readTransfer("not json")).toThrow();
  expect(() => readTransfer(" ".repeat(MAX_BYTES + 1))).toThrow();
});

test("reject non-catalog images and unsafe seller links before any preview", () => {
  for (const url of ["blob:coat", "http://example.org", "https://owner@example.org", "https://shop.example/?key=x",
    "https://store.example/?token=foo", "https://store.example/?access_token=x", "javascript:void(0)"]) {
    expect(() => read({ ...file, looks: [], saved: [{ ...coat, url }] })).toThrow();
  }
  for (const bad of ["https://cdn.shopify.com.example.org/image", "data:image/png,x", "https://somewhere.example/pic"]) {
    expect(() => read({ ...file, looks: [], saved: [{ ...coat, images: [image, bad] }] })).toThrow();
  }
});
