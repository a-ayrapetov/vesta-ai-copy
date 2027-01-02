import { describe, expect, it } from "vitest";
import listings from "./fixtures/origin-listings.json";
import { asksTradition, originVerdict, notClothing } from "../worker/origin";

// Real listings recorded from the store catalog. No model and no mock decides these.
describe("origin: a tradition the shopper names is matched only on the seller's own words", () => {
  for (const q of listings.queries) {
    it(`${q.query}: keeps the ${q.match.length} listings the sellers describe that way`, () => {
      const tradition = asksTradition(q.query);
      expect(tradition, "the request names a tradition").toBeTruthy();
      const kept = q.products.flatMap((p, i) => originVerdict(tradition!, p).kind === "match" ? [i] : []);
      expect(kept).toEqual(q.match);
    });
    if (Object.keys(q.other).length) it(`${q.query}: names the other tradition instead of hiding it`, () => {
      const tradition = asksTradition(q.query)!;
      for (const [i, label] of Object.entries(q.other)) {
        expect(originVerdict(tradition, q.products[Number(i)]), q.products[Number(i)].title).toEqual({ kind: "other", label });
      }
    });
  }
});

describe("origin: ordinary fashion words do not start a tradition check", () => {
  for (const plain of ["sick leather jacket", "kimono cardigan", "japanese denim jacket", "italian leather shoes", "black hoodie",
    "red dress for a woman size 8", "indian cotton shirt", "tartan skirt", "russian blue sweater", "white russian tee"]) {
    it(plain, () => expect(asksTradition(plain)).toBeUndefined());
  }
  for (const [ask, label] of [["traditional Russian clothes", "Russian"], ["русская народная рубаха", "Russian"], ["kosovorotka", "Russian"],
    ["vyshyvanka for a man", "Ukrainian"], ["traditional japanese kimono", "Japanese"], ["folk ukrainian blouse", "Ukrainian"]] as const) {
    it(`${ask} asks for ${label}`, () => expect(asksTradition(ask)?.label).toBe(label));
  }
});

describe("origin: goods that are not clothing stay out of a clothing search", () => {
  for (const title of ["Kosovo Desk Flags", "Mishka Kosolapiy chocolate candy, Krasnyi Oktyabr, 1lb/454g", "Müv 15oz | Java",
    "Косоворотка. 2-е изд", "116 Shirts of Russia & Ukraine sewing pattern", "Drapeau Kosovo 90 x 150 cm",
    "KRASNY OKTYABR Mishka Kosolapiy Candies, by lb"]) {
    it(`drops: ${title}`, () => expect(notClothing(title, "kosovorotka")).toBe(true));
  }
  for (const title of ["Scottish Traditional Black Watch 8 Yard & 16oz Tartan Kilt", "Chocolate Brown Leather Boots", "Candy Pink Midi Dress",
    "American Flag Bikini Top", "Floral Pattern Sleeveless Midi Dress", "Kosovorotka shirt", "President | Black Matte",
    "Candy Pink Leather Handbag", "Chocolate Suede Loafers", "Candy Stripe Socks 3 Pack"]) {
    it(`keeps: ${title}`, () => expect(notClothing(title, "boots")).toBe(false));
  }
  it("keeps a flag when the shopper asked for one", () => expect(notClothing("Kosovo Desk Flags", "kosovo flags")).toBe(false));
});

describe("origin: review findings, 2027-01-02", () => {
  for (const plain of ["traditional shirt, not russian", "folk blouse without ukrainian embroidery", "shoes for a lehenga", "mexico national team shirt",
    "highland cow embroidered shirt", "scots pine heritage shirt", "belt to wear with a kilt"]) {
    it(`does not start a tradition check: ${plain}`, () => expect(asksTradition(plain)).toBeUndefined());
  }
  it("keeps a child's piece when the shopper asked for a child", () => {
    const girls = { title: "Girls' Russian Folk Dance Sarafan Dress", seller: "Barre & Bow", description: "", usp: [], features: [] };
    const russian = asksTradition("little girls traditional russian dress")!;
    expect(originVerdict(russian, girls).kind).toBe("skip");
    expect(originVerdict(russian, girls, true).kind).toBe("match");
  });
  it("a listing with odd metadata does not break the search", () => {
    const russian = asksTradition("kosovorotka")!;
    expect(() => originVerdict(russian, { title: "Kosovorotka shirt", usp: "text" as any, features: { a: 1 } as any })).not.toThrow();
  });
  for (const title of ["Chocolate Linen Trouser", "Candy Stripe Overalls", "Doll Collar Tunic", "Candy Pink Poncho", "Chocolate Satin Corset"]) {
    it(`keeps clothing named after a sweet or a doll: ${title}`, () => expect(notClothing(title, "dress")).toBe(false));
  }
});

