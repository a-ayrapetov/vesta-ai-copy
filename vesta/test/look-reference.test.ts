import { afterAll, afterEach, expect, test, vi } from "vitest";
import { isEyes, isPlan, PHOTO, plan, says, sees, server, stopServer, type AiCall } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

// The shopper's explicit choice must hold even when both models disagree with it.
const asGarment = (call: AiCall) => isEyes(call)
  ? sees(q => /Is there a person|under 18|underwear|very same garment/.test(q) ? 0.01 : 0.96, call.input)
  : isPlan(call) ? says(plan({ photo_shows: "garment", looks_like_photo: true, photo_note: "A black leather jacket." }))
    : says({ picks: [1], reply: "Black leather." });

test.each(["look", "me"])("a %s selection never sends image bytes to store search, even if classified as a garment", async photoIntent => {
  const { browser, storeCalls } = await server({ ai: asGarment });
  const { data } = await (await browser()).say("find me this", { photo: PHOTO, photoIntent });
  expect(storeCalls.some(c => c.like)).toBe(false);
  expect(storeCalls.some(c => c.query === "black leather jacket")).toBe(true);
  expect(data.rails.length).toBeGreaterThan(0);
});

test.each(["look", "me"])("the rules fallback cannot forward a %s selection when the planner fails", async photoIntent => {
  const { browser, storeCalls } = await server({ ai: call => {
    if (isEyes(call)) return asGarment(call);
    throw new Error("planner unavailable");
  } });
  const { data } = await (await browser()).say("find me this", { photo: PHOTO, photoIntent });
  expect(data.by).toBe("rules");
  expect(storeCalls.some(c => c.like)).toBe(false);
  expect(data.reply).toMatch(/photo/i);
  expect(data.you).toBeUndefined();
});

test.each([["look", "Find this look"], ["me", "What would suit me?"]])("without a planner the default %s prompt asks for words", async (photoIntent, message) => {
  const { browser, aiCalls, storeCalls } = await server();
  const { data } = await (await browser()).say(message, { photo: PHOTO, photoIntent });
  expect(data.by).toBe("rules");
  expect(data.reply).toMatch(/photo/i);
  expect(data.rails).toEqual([]);
  expect(data.you).toBeUndefined();
  expect(storeCalls).toHaveLength(0);
  expect(aiCalls).toHaveLength(0);
});

test("selected reference searches the clothes in the picture once and stays a reference in the next turn", async () => {
  const { browser, aiCalls } = await server({ ai: call => isPlan(call)
    ? says(plan({ photo_shows: "shopper", photo_note: "Black leather jacket.", wears: "black leather jacket" }))
    : isEyes(call) ? sees(q => /under 18|underwear/.test(q) ? 0.02 : 0.98, call.input) : asGarment(call) });
  const session = await browser();
  const { data } = await session.say("Find this look", { photo: PHOTO, photoIntent: "look" });
  expect(data.you).toBeUndefined();
  expect(data.seen).toMatch(/not the shopper/i);
  expect(aiCalls.filter(isPlan)).toHaveLength(1);
  expect(JSON.stringify(aiCalls.filter(isPlan)[0].input.messages[1].content)).toMatch(/reference/i);
  expect(aiCalls.filter(isEyes).some(c => /very same garment/.test(JSON.stringify(c.input.questions)))).toBe(false);
  await session.say("similar in blue", { chatId: data.chatId });
  expect(JSON.stringify(aiCalls.filter(isPlan)[1].input.messages[1].content)).toMatch(/not the shopper/i);
});

test("a selected reference cannot bypass an uncertain age on a body photo", async () => {
  const { browser } = await server({ ai: call => isEyes(call)
    ? sees(q => /18 years or older/.test(q) ? 0.6 : 0.95, call.input)
    : says(plan({ photo_shows: "body", photo_note: "A coat." })) });
  const { data } = await (await browser()).say("Find this look", { photo: PHOTO, photoIntent: "look" });
  expect(data.reply).toMatch(/adult/i);
  expect(data.rails).toEqual([]);
  expect(data.you).toBeUndefined();
  expect(data.seen).toBeUndefined();
});

test("a reference value is checked before running any model or catalog query", async () => {
  const { browser, storeCalls, aiCalls } = await server({ ai: asGarment });
  const session = await browser();
  expect((await session.say("boots", { photo: PHOTO, photoIntent: "unknown" })).status).toBe(400);
  expect((await session.say("boots", { photoIntent: "look" })).status).toBe(400);
  expect(storeCalls).toHaveLength(0);
  expect(aiCalls).toHaveLength(0);
});


test("a shopper can request their own look even when the planner calls them a model", async () => {
  const { browser, aiCalls } = await server({ ai: call => isPlan(call)
    ? says(plan({ photo_shows: "model", copy_look: true, photo_note: "Black jacket." }))
    : isEyes(call) ? sees(q => /under 18|underwear/.test(q) ? 0.02 : 0.98, call.input) : asGarment(call) });
  const { data } = await (await browser()).say("I want this outfit", { photo: PHOTO, photoIntent: "me" });
  expect(data.you).toBe(true);
  expect(data.seen).not.toMatch(/not the shopper/i);
  expect(JSON.stringify(aiCalls.filter(isPlan)[0].input.messages[1].content)).toMatch(/is the shopper/i);
  expect(aiCalls.filter(isPlan)).toHaveLength(1);
});

test("an unavailable photo planner still uses explicit garment words", async () => {
  const { browser, storeCalls } = await server();
  const { data } = await (await browser()).say("black leather jacket", { photo: PHOTO, photoIntent: "look" });
  expect(data.by).toBe("rules");
  expect(data.reply).toMatch(/photo/i);
  expect(data.rails.length).toBeGreaterThan(0);
  expect(storeCalls.every(c => c.query && !c.like)).toBe(true);
});

test("a failed photo check still suppresses a body reference and its note", async () => {
  const { browser } = await server({ ai: call => {
    if (isEyes(call)) throw new Error("check unavailable");
    return says(plan({ photo_shows: "body", photo_note: "A jacket." }));
  } });
  const { data } = await (await browser()).say("Find this look", { photo: PHOTO, photoIntent: "look" });
  expect(data.reply).toMatch(/adult/i);
  expect(data.rails).toEqual([]);
  expect(data.you).toBeUndefined();
  expect(data.seen).toBeUndefined();
});


for (const photoIntent of ["look", "me"]) {
  test.each(["shopper", "model", "garment"])(
    "an unchecked " + photoIntent + " selection drops the entire photo plan (%s)", async photo_shows => {
      const { browser, storeCalls } = await server({ ai: call => {
        if (isEyes(call)) throw new Error("check unavailable");
        return says(plan({ photo_shows, photo_note: "Private notes", reply: "Private reply",
          searches: [{ label: "Private label", query: "private query" }] }));
      } });
      const message = photoIntent === "look" ? "Find this look" : "What would suit me?";
      const { text } = await (await browser()).send("POST", "/api/chat",
        { message, photo: PHOTO, photoIntent }, { accept: "application/x-ndjson" });
      const events = text.trim().split("\n").map(line => JSON.parse(line));
      expect.soft(storeCalls.length).toBe(0);
      expect.soft(events.map(e => e.step)).toEqual(["done"]);
      expect.soft(text).not.toMatch(/private/i);
      expect(events.at(-1)).toMatchObject({ rails: [], by: "rules", reply: expect.stringMatching(/describe/i) });
      expect(events.at(-1).seen).toBeUndefined();
      expect(events.at(-1).you).toBeUndefined();
    },
  );

  test("an incomplete " + photoIntent + " check still searches the shopper's own words", async () => {
    const { browser, storeCalls } = await server({ ai: call => isEyes(call)
      ? sees(q => /Is there a person/.test(q) ? -1 : 0.95, call.input)
      : says(plan({ photo_shows: "shopper", photo_note: "Private notes",
        searches: [{ label: "Private label", query: "private query" }] })) });
    const { data } = await (await browser()).say("black leather jacket", { photo: PHOTO, photoIntent });
    expect(storeCalls.some(c => /jacket/i.test(c.query))).toBe(true);
    expect(storeCalls.every(c => c.query && !c.like && !/private/i.test(c.query))).toBe(true);
    expect(data).toMatchObject({ by: "rules", reply: expect.stringMatching(/your words/i) });
    expect(data.rails.length).toBeGreaterThan(0);
    expect(data.seen).toBeUndefined();
    expect(data.you).toBeUndefined();
  });

  test.each(["age uncertain", "body check failed", "age uncertain and planner unavailable"])(
    "a refused " + photoIntent + " selection never streams labels or asks a store (%s)", async scenario => {
      const { browser, storeCalls } = await server({ ai: call => {
        if (isEyes(call)) {
          if (scenario === "body check failed") throw new Error("check unavailable");
          return sees(q => /18 years or older/.test(q) ? 0.6 : 0.95, call.input);
        }
        if (scenario === "age uncertain and planner unavailable") throw new Error("planner unavailable");
        return says(plan({ photo_shows: "body", photo_note: "A jacket." }));
      } });
      const { text } = await (await browser()).send("POST", "/api/chat",
        { message: "black leather jacket", photo: PHOTO, photoIntent }, { accept: "application/x-ndjson" });
      const events = text.trim().split("\n").map(line => JSON.parse(line));
      expect.soft(events.map(e => e.step)).toEqual(["done"]);
      expect.soft(storeCalls.length).toBe(0);
      const done = events.at(-1);
      expect(done).toMatchObject({ rails: [], reply: expect.stringMatching(/adult/i) });
      expect(done.seen).toBeUndefined();
      expect(done.you).toBeUndefined();
    },
  );
}
