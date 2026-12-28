import { lookTotal } from "../shared/offerKey";
import { garmentOf } from "../worker/words";
import { swimPiece } from "../shared/swim";
import { expect, it, vi } from "vitest";
import type { Rail } from "../shared/types";

vi.mock("../client/people.css", () => ({}));
vi.mock("../client/PhotoDraft.css", () => ({}));
vi.mock("../client/Rail", () => ({}));

const rail = (label: string, name: string): Rail => ({
  label, items: [{ id: name, name, image: "local.png", images: [], about: "", sizes: [] }],
});

it("the fitting shortcut keeps separates but treats two complete swimsuits as alternatives", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { firstLook } = await import("../client/Ask");
    const top = rail("Swimwear", "Azure bikini top");
    const bottom = rail("Swimwear", "Azure bikini bottoms match our top");
    const shoes = rail("Shoes", "Blue sandals");
    const set = rail("Blue swim", "Azure bikini set");
    const other = rail("Red swim", "Ruby one-piece swimsuit");
    const ids = (...rails: Rail[]) => firstLook(rails).map(item => item.id);
    for (const pair of [[top, bottom], [bottom, top]]) {
      expect(ids(...pair, shoes)).toEqual([...pair, shoes].map(r => r.items[0].id));
      expect(ids(...pair, set)).toEqual(pair.map(r => r.items[0].id));
    }
    const unclear = rail("Swimwear", "Bikini top and bottoms sold separately");
    const hat = rail("Hats", "Straw hat");
    expect(ids(unclear, shoes, hat)).toEqual([]);
    expect(ids(shoes, hat, unclear)).toEqual([]);
    const jeans = rail("Jeans", "Blue jeans");
    expect(ids(jeans, set, shoes)).toEqual([]);
    expect(ids(set, jeans, shoes)).toEqual([]);
    expect(ids(set, other, shoes)).toEqual([set.items[0].id, shoes.items[0].id]);
    expect(ids(set, top, bottom)).toEqual([set.items[0].id]);
    expect(ids(rail("Dresses", "White dress shirt"), rail("Pants", "Dress pants"))).toHaveLength(2);
    expect(ids(rail("Stockings", "Black stockings"), rail("T-shirt", "Blue tee"))).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});


it.each([
  ["Azure bikini top", "top"], ["Two-piece bikini top", "top"],
  ["Bikini set top only", "top"], ["Bikini set, bottoms only", "bottom"],
  ["Short sleeve swimsuit shirt", "top"],
  ["Rash guard swimsuit shirt", "top"],
  ["Azure bikini bottoms match our top", "bottom"],
  ["Bikini top, matching bottoms sold separately", "top"],
  ["Bikini bottoms sold separately from the top", "bottom"],
  ["Swim trunks", "bottom"], ["Swimming shorts", "bottom"],
  ["Two-piece bikini bottoms", "bottom"], ["Bikini set", "set"],
  ["Black swimsuit", "set"], ["Bikini top or bottom", "uncertain"],
  ["Bikini top and matching bottom included", "set"], ["Bikini top + bottom sold separately", "uncertain"],
  ["One-piece swimsuit", "set"], ["Two Piece Triangle Bikini Swimsuit", "set"],
  ["Bikini top + bottom", "set"], ["Triangle bikini top and matching bottom set", "set"],
  ["Swim top & bottoms purchased together", "set"],
  ["Bikini top and bottoms sold separately", "uncertain"],
  ["Bikini top and bottoms", "uncertain"],
  ["Bikini top + swim shorts sold separately", "uncertain"],
  ["Bikini top + bottom not included", "uncertain"],
  ["Blue bikini top sold separately", "top"],
  ["Black swim bottoms with matching top sold separately", "bottom"],
  ["Swim shorts sold separately from top", "bottom"],
  ["Bikini set (bottom not included)", "uncertain"],
  ["Bikini set (top not included)", "uncertain"],
  ["Bikini set without the top", "uncertain"],
  ["Bikini set excludes bottoms", "uncertain"],
  ["Bikini top + bottom sold individually", "uncertain"],
  ["Bikini top and bottom sold separately", "uncertain"],
  ["Swimsuit skirt only", "uncertain"],
  ["Swimsuit cover-up", "uncertain"],
  ["Swimwear", "uncertain"], ["Swimwear | Ruby halter", "uncertain"],
  ["Women's Sporty Bikini Set | Black Crop Top & High-Waist Bottoms with White Contrast Piping", "set"],
  ["Cotton shirt", undefined], ["Formal two-piece suit", undefined],
  ["Black stockings", undefined], ["Bikini line trimmer", undefined],
] as const)("swim role of %s", (name, kind) => {
  expect(swimPiece(name)).toBe(kind);
});

vi.mock("../client/Saved.css", () => ({}));
vi.mock("../client/Offers.css", () => ({}));

it.each([
  ["Oxford tee", "top"], ["Oxford University graphic tee", "top"],
  ["Oxford cotton button-up", "top"], ["Oxford cotton button up", "top"],
  ["Oxford sweatshirt", "top"], ["Oxford overshirt", "top"],
  ["Oxford bomber jacket", "outerwear"], ["Oxford trench coat", "outerwear"],
  ["Oxford trousers", "bottom"], ["Oxford tote", "bag"],
  ["Oxford Shirt-Dress", "dress"], ["Oxford dress shirt", "top"],
  ["Oxford shirt styled with boots", "top"], ["Oxford tee styled with loafers", "top"],
  ["Leather Oxford", "shoes"], ["Leather Oxfords", "shoes"],
  ["Oxford shoes to match shirt", "shoes"], ["Oxford high-tops", "shoes"],
  ["Leather high-tops", "shoes"], ["Black shoes", "shoes"],
] as const)("classify the product for sale in %s", (title, kind) => {
  expect(garmentOf(title)).toBe(kind);
});

it.each(["\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015"])(
  "recognize hosiery across typographic joins %s without editing the offer", async join => {
    vi.stubGlobal("navigator", { userAgent: "test" });
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    try {
      const { competingPieces } = await import("../client/Saved");
      const { firstLook } = await import("../client/Ask");
      const other = rail("Stockings", "Classic black pantyhose");
      for (const name of ["Sheer thigh" + join + "highs", "Lace" + join + "top stay" + join + "ups", "Lace hold" + join + "ups"]) {
        const row = rail("Tights", name);
        const original = structuredClone(row);
        expect(garmentOf(name)).toBe("hosiery");
        for (const pair of [[row, other], [other, row]]) {
          expect(firstLook(pair)).toEqual([pair[0].items[0]]);
          expect(competingPieces(pair.map(r => r.items[0]))).toBe(true);
        }
        expect(row).toEqual(original);
      }
      expect(garmentOf("Thigh" + join + "high boots")).toBe("shoes");
      expect(garmentOf("Thigh" + join + "high socks")).not.toBe("hosiery");
    } finally {
      vi.unstubAllGlobals();
    }
  });

it("thigh highs compete with stay-ups in Saved without blocking real boots or socks", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { competingPieces } = await import("../client/Saved");
    const other = { name: "Diamond net stay-ups" };
    for (const name of ["Sheer thigh highs", "Black thigh-highs", "Fishnet thigh highs", "Lace-top thigh highs"]) {
      expect(garmentOf(name)).toBe("hosiery");
      expect(competingPieces([{ name }, other])).toBe(true);
      expect(competingPieces([other, { name }])).toBe(true);
    }
    for (const name of ["Thigh-high leather boots", "Thigh high socks", "Thigh highs socks", "Black high-top shoes", "Lace thigh-high stockings print tee"]) {
      expect(garmentOf(name)).not.toBe("hosiery");
      expect(competingPieces([{ name }, other])).toBe(false);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keep hosiery alternatives available but count one in the fitting and total", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { firstLook } = await import("../client/Ask");
    const { competingPieces } = await import("../client/Saved");
    const tee = rail("Shirts", "Motorhead England Tee");
    tee.items[0].priceCents = 3000;
    const a = rail("Stockings", "Black lace-top stockings");
    a.items[0].priceCents = 1399;
    const b = rail("Tights", "Diamond net stay-ups");
    b.items[0].priceCents = 1850;
      expect(firstLook([tee, rail("Tights", "The Eden"), b])).toEqual([]);
    for (const [first, second] of [[a, b], [b, a]]) {
      const rows = [tee, first, second];
      const selection = firstLook(rows);
      expect(selection).toEqual([tee.items[0], first.items[0]]);
      expect(lookTotal(selection)).toBe(first === a ? 4399 : 4850);
      expect(competingPieces(selection)).toBe(false);
      expect(competingPieces(rows.map(r => r.items[0]))).toBe(true);
      expect(firstLook([first, second])).toEqual([first.items[0]]);
      expect(rows.flatMap(r => r.items)).toHaveLength(3);
        for (const label of ["Shoes and accessories", "Boots and stockings", "Skirts and tights", "Tops and accessories"]) {
          expect(firstLook([tee, { ...first, label }, second])).toEqual(selection);
          expect(firstLook([tee, first, { ...second, label }])).toEqual(selection);
        }
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("the fitting shortcut and Saved distinguish Oxford shirts from Oxford shoes", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { firstLook } = await import("../client/Ask");
    const { competingPieces } = await import("../client/Saved");
    const shirt = rail("Shirts", "Oxford shirt");
    const dressShirt = rail("Shirts", "Oxford dress shirt");
    const shoes = rail("Shoes", "Leather Oxfords");
    for (const top of [shirt, dressShirt, rail("Tees", "Oxford University graphic tee"),
      rail("Shirts", "Oxford cotton button-up"), rail("Shirts", "Oxford shirt styled with boots"),
      rail("Outerwear", "Oxford bomber jacket"), rail("Dresses", "Oxford Shirt-Dress"),
      rail("Pants", "Oxford trousers"), rail("Bags", "Oxford tote")]) {
      for (const pair of [[top, shoes], [shoes, top]]) {
        const selected = pair.map(row => row.items[0]);
        expect(firstLook(pair)).toEqual(selected);
        expect(competingPieces(selected)).toBe(false);
      }
    }
    for (const pair of [
      [rail("Tops", "Oxford sweatshirt"), rail("Tees", "Oxford tee styled with loafers")],
      [rail("Jackets", "Oxford bomber jacket"), rail("Coats", "Oxford trench coat")],
      [shoes, rail("Formal shoes", "Oxford shoes to match shirt")],
    ]) {
      expect(firstLook(pair)).toEqual([pair[0].items[0]]);
      expect(competingPieces(pair.map(row => row.items[0]))).toBe(true);
    }
    expect(firstLook([shirt, dressShirt])).toEqual([shirt.items[0]]);
    expect(competingPieces([shirt.items[0], dressShirt.items[0]])).toBe(true);
    expect(competingPieces([shoes.items[0], { name: "Brown loafers" }])).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("Saved allows opposite swim halves but refuses competing pieces before photo selection", async () => {
  vi.stubGlobal("navigator", { userAgent: "test" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    const { competingPieces } = await import("../client/Saved");
    const top = "Azure bikini top", bottom = "Azure bikini bottoms match our top";
    const clash = (...names: string[]) => competingPieces(names.map(name => ({ name })));
    for (const pair of [[top, bottom], [bottom, top]]) {
      expect(clash(...pair)).toBe(false);
      expect(clash(...pair, "Black sandals")).toBe(false);
    }
    expect(clash(top, "Bikini set top only")).toBe(true);
    expect(clash(bottom, "Black bikini bottoms")).toBe(true);
    expect(clash("Bikini set", "Blue swimsuit")).toBe(true);
    for (const suit of ["Bikini set", "One-piece swimsuit", "Bikini top and bottom sold separately"]) {
      for (const piece of [top, bottom]) {
        expect(clash(piece, suit)).toBe(true);
        expect(clash(suit, piece)).toBe(true);
      }
    }
    expect(clash("Bikini set", "Beach bag", "Black sandals")).toBe(false);
    expect(clash("Black jeans", "Blue jeans")).toBe(true);
    expect(clash("White dress shirt", "Black dress trousers", "Silver bracelet")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
