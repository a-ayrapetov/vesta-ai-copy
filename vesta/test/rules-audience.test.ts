import { expect, test, vi } from "vitest";
import { answerByRules } from "../worker/rules";
import { searchShops } from "../worker/shop";

vi.mock("../worker/shop", () => ({ searchShops: vi.fn() }));

const boots = (name: string) => ({ id: name, name, priceCents: 3000, image: "", images: [], sizes: [], about: "" });
const adult = boots("Baby Blue Leather Boots");
const kids = boots("Kids Rain Boots");
const photo = { contentType: "image/jpeg", base64: "AA==" };
const ask = (message: string, previous = "", image?: typeof photo) => answerByRules({
  message, photo: image, closet: [], used: new Set(),
  past: previous ? [{ ask: previous, reply: "", shown: [] }] : [],
});

test("without AI, children's sizes do not crowd out ordinary boots and baby blue is a color", async () => {
  const toddlers = Array.from({ length: 8 }, (_, i) => boots("Toddler Rain Boots " + i));
  vi.mocked(searchShops).mockResolvedValue([...toddlers, kids, adult]);
  const result = await ask("rain boots");
  expect(result.rails.flatMap(rail => rail.items)).toEqual([adult]);
});

test("without AI, an explicit children's request still applies to a follow-up", async () => {
  vi.mocked(searchShops).mockResolvedValue([kids]);
  const original = "rain boots for my son";
  for (const result of [await ask(original), await ask("more", original)]) {
    expect(result.rails.flatMap(rail => rail.items)).toEqual([kids]);
  }
});

test("without AI, an outfit excludes children's sizes from every group", async () => {
  vi.mocked(searchShops).mockResolvedValue([kids, adult]);
  const result = await ask("wedding outfit");
  expect(result.rails.flatMap(rail => rail.items)).toEqual([adult]);
});

test("a photo fallback searches only named clothes and excludes children's sizes unless requested", async () => {
  vi.mocked(searchShops).mockResolvedValue([kids]);
  vi.mocked(searchShops).mockClear();
  const noMatch = await ask("find this", "", photo);
  expect(noMatch.rails).toEqual([]);
  expect(noMatch.reply).toMatch(/garment|describe/i);
  expect(searchShops).not.toHaveBeenCalled();
  const unspecified = await ask("rain boots like these", "", photo);
  expect(unspecified.rails).toEqual([]);
  expect(searchShops).toHaveBeenCalledWith(expect.objectContaining({ query: expect.stringMatching(/rain boots/i) }));
  const match = await ask("rain boots like these for my daughter", "", photo);
  expect(match.rails.flatMap(rail => rail.items)).toEqual([kids]);
  expect(vi.mocked(searchShops).mock.calls.every(([query]) => query.query && !("image" in query))).toBe(true);
});
