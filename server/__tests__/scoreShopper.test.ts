import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type http from "node:http";
import {
  checkTurn,
  garmentsOf,
  lintSet,
  loadSet,
  parseReply,
  report,
  runSet,
  type Conversation,
} from "../scripts/scoreShopper";
import { startFakeServer } from "../scripts/fakeShopperServer";

const set = loadSet();
const card = (name: string, priceCents?: number) => ({ name, priceCents, currency: "USD" });
const reply = (cards: ReturnType<typeof card>[], text = "Here you go.") => ({ text, cards });

describe("shopper-messages.json", () => {
  it("has 200 conversations of 1 to 4 turns and no problems", () => {
    expect(set.conversations).toHaveLength(200);
    expect(lintSet(set)).toEqual([]);
    for (const c of set.conversations) expect(c.turns.length).toBeGreaterThanOrEqual(1);
    expect(Math.max(...set.conversations.map((c) => c.turns.length))).toBe(4);
  });

  it("covers every category the brief asked for", () => {
    const cats = new Set(set.conversations.map((c) => c.category));
    for (const cat of ["brand", "model_number", "misspelling", "band_scene", "era", "occasion", "weather", "budget", "size", "color", "audience", "complaint", "more", "change_of_mind", "vague", "off_topic", "russian", "spanish", "trick"]) {
      expect(cats.has(cat), cat).toBe(true);
    }
  });
});

describe("reading and checking a reply", () => {
  it("reads cards from the json block and leaves wardrobe cards out", () => {
    const msg = 'Nice.\n\n```json\n{"audience":"masculine","outfits":[{"name":"Boots","priceCents":5000,"source":"shop"},{"name":"My jacket","source":"wardrobe"}]}\n```';
    const r = parseReply(msg);
    expect(r.text).toBe("Nice.");
    expect(r.cards.map((c) => c.name)).toEqual(["Boots"]);
    expect(r.audience).toBe("masculine");
  });

  it("tells a dress from a dress shirt", () => {
    expect(garmentsOf(card("Men's Slim Dress Shirt"), set.garmentTypes)).toEqual(["shirt"]);
    expect(garmentsOf(card("Wrap Midi Dress"), set.garmentTypes)).toEqual(["dress"]);
  });

  it("fails a card over budget and a card for the other side", () => {
    const checks = checkTurn({ maxPriceUsd: 50, audience: "masculine" }, reply([card("Women's Jeans", 4000), card("Jeans", 9000)]), null, set);
    expect(checks.find((c) => c.name === "maxPrice")?.ok).toBe(false);
    expect(checks.find((c) => c.name === "audience")?.ok).toBe(false);
  });

  it("does not read women's as men's", () => {
    const [check] = checkTurn({ audience: "feminine" }, reply([card("Women's Running Shoes")]), null, set);
    expect(check.ok).toBe(true);
  });

  it("fails 'more' that repeats the last cards and passes new ones", () => {
    const before = [card("A Boot"), card("B Boot")];
    expect(checkTurn({ fresh: true }, reply([card("A Boot"), card("B Boot")]), before, set)[0].ok).toBe(false);
    expect(checkTurn({ fresh: true }, reply([card("C Boot"), card("A Boot")]), before, set)[0].ok).toBe(true);
  });

  it("checks cheaper, language and questions", () => {
    expect(checkTurn({ cheaper: true }, reply([card("x", 3000)]), [card("y", 9000)], set)[0].ok).toBe(true);
    expect(checkTurn({ replyLang: "ru" }, reply([], "Вот несколько курток для вас."), null, set)[0].ok).toBe(true);
    expect(checkTurn({ replyLang: "es" }, reply([], "Aquí tienes unas botas para hombre."), null, set)[0].ok).toBe(true);
    expect(checkTurn({ asks: true }, reply([], "Who is it for?"), null, set)[0].ok).toBe(true);
  });
});

describe("a run against the fake server", () => {
  let fake: { server: http.Server; url: string; seen: { cookieMissing: number; requests: number } };
  beforeAll(async () => {
    fake = await startFakeServer({ port: 0, password: "test-only" });
  });
  afterAll(() => new Promise<void>((done) => fake.server.close(() => done())));

  const pick = (...ids: string[]) => ids.map((id) => set.conversations.find((c) => c.id === id)!) as Conversation[];

  it("keeps the cookie, waits out a 429, and scores passes and the planted faults", async () => {
    const convs = pick("brand-01", "budget-01", "more-01", "off-topic-01", "audience-04");
    const { results, stopped } = await runSet(set, convs, { baseUrl: fake.url, password: "test-only", timeoutMs: 5000, delayMs: 0 });
    expect(stopped).toBeUndefined();
    expect(results).toHaveLength(convs.reduce((n, c) => n + c.turns.length, 0));
    expect(fake.seen.cookieMissing).toBe(0);
    const by = (id: string, turn: number) => results.find((r) => r.id === id && r.turn === turn)!;
    expect(by("brand-01", 1).ok).toBe(true);
    expect(by("off-topic-01", 1).ok).toBe(true);
    // The fake ignores budgets and repeats cards on "more", like the real chat did
    expect(by("budget-01", 1).checks.find((c) => c.name === "maxPrice")?.ok).toBe(false);
    expect(by("more-01", 2).checks.find((c) => c.name === "fresh")?.ok).toBe(false);
    const table = report(results, convs);
    expect(table).toMatch(/^category\s+convs/);
    expect(table).toContain("Worst");
    expect(table).toContain("budget-01 turn 1");
  });

  it("stops with a clear reason when the password is wrong", async () => {
    const { stopped, results } = await runSet(set, pick("brand-02"), { baseUrl: fake.url, password: "wrong", timeoutMs: 5000, delayMs: 0 });
    expect(stopped).toMatch(/VESTA_PASSWORD/);
    expect(results).toHaveLength(0);
  });

  it("marks a server error and skips the rest of that conversation", async () => {
    const conv: Conversation = { id: "crash", category: "test", about: "", turns: [{ user: "jeans [crash]", expect: { products: "some" } }, { user: "more", expect: { fresh: true } }] };
    const { results } = await runSet(set, [conv], { baseUrl: fake.url, password: "test-only", timeoutMs: 5000, delayMs: 0 });
    expect(results[0].checks[0]).toMatchObject({ name: "reply", ok: false });
    expect(results[1].checks[0].name).toBe("skipped");
  });
});
