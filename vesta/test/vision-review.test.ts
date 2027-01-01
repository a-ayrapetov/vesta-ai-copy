import { afterAll, afterEach, expect, test, vi } from "vitest";
import { spentToday } from "../worker/data";
import { look, mayRead } from "../worker/eyes";
import { isEyes, isTryOn, PHOTO, says, sees, server, stopServer, type AiCall } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

const photo = { content_type: "image/jpeg", base64: PHOTO.split(",")[1] };
const image = "https://cdn.shopify.com/s/files/1/jacket.jpg";
const products = (count: number) => Array.from({ length: count }, (_, i) => ({ image, shows: "piece " + i }));

test("download six photos at a time and score each batch before the entire catalog is buffered", async () => {
  let loading = 0, peak = 0, started = 0, scored = 0, waiting = 0;
  const { env, aiCalls } = await server({ ai: ({ input }) => {
    scored += input.images.length - 1;
    return sees(() => 0.9, input);
  } });
  const fetchImage = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    peak = Math.max(peak, ++loading);
    waiting = Math.max(waiting, ++started - scored);
    try {
      return await fetchImage(url, init);
    } finally {
      loading--;
    }
  });
  const result = await look(env, products(62), photo);
  expect(peak).toBeLessThanOrEqual(6);
  expect(peak).toBeGreaterThan(1);
  expect(waiting).toBeLessThanOrEqual(31 + 6);
  expect(scored).toBe(62);
  expect(aiCalls).toHaveLength(2);
  expect(result.products.every(p => p.match === 0.9)).toBe(true);
});

test("an oversized store image is stopped at the byte limit even without a content length", async () => {
  let cancelled = false, chunks = 0;
  const { env, aiCalls } = await server({ image: () => new Response(new ReadableStream({
    pull(controller) {
      if (++chunks > 8) controller.close();
      else controller.enqueue(new Uint8Array(1_000_000));
    },
    cancel() { cancelled = true; },
  }), { headers: { "content-type": "image/jpeg" } }), ai: ({ input }) => sees(() => 0.9, input) });
  expect((await look(env, products(1))).products).toEqual([{ worn: false }]);
  expect(aiCalls).toHaveLength(0);
  expect(cancelled).toBe(true);
  expect(chunks).toBeLessThan(8);
});

test.each([21, 22, 31, 62])("shopper, match and symbol checks for %i products fit each model call and stay in order", async count => {
  const { env, aiCalls } = await server({ ai: ({ input }) =>
    sees(q => q.includes("piece ") ? Number(q.match(/piece (\d+)/)![1]) / 100 : 0.01, input) });
  const result = await look(env, products(count), photo, true);
  expect(aiCalls).toHaveLength(Math.ceil(count / 21));
  for (const { input } of aiCalls) {
    expect(input.images.length).toBeLessThanOrEqual(32);
    expect(Object.keys(input.questions)).toHaveLength(1 + 3 * (input.images.length - 1));
    expect(Object.keys(input.questions).length).toBeLessThanOrEqual(64);
    expect(input.images.at(-1)).toEqual(photo);
  }
  expect(result.products.map(p => p.match)).toEqual(Array.from({ length: count }, (_, i) => i / 100));
});

test("combined images stay within 16 MiB including the shopper", async () => {
  const { env, aiCalls } = await server({
    image: () => new Response(new Uint8Array(2_600_000), { headers: { "content-type": "image/jpeg" } }),
    ai: ({ input }) => sees(() => 0.2, input),
  });
  const result = await look(env, products(6), { ...photo, base64: "A".repeat(2_000_000) });
  expect(aiCalls).toHaveLength(2);
  expect(aiCalls.map(c => c.input.images.length).sort()).toEqual([2, 6]);
  expect(result.products.map(p => p.match)).toEqual(Array(6).fill(0.2));
});

test.each([-1, 1.1, NaN, Infinity, undefined])("malformed person score %s cannot authorize store photo search", async person => {
  const { browser, storeCalls } = await server({ ai: call => {
    if (!isEyes(call)) return says({});
    const result = sees(() => 0.02, call.input);
    return { ...result, answers: { ...result.answers, person: { type: "noul", noul: person } } };
  } });
  const answer = await (await browser()).say("find me this", { photo: PHOTO });
  expect(answer.status).toBe(200);
  expect(storeCalls.some(c => c.like)).toBe(false);
});

const tryPicture = async (scores: Record<string, number | undefined>, failRetry = false) => {
  let made = 0;
  const { browser } = await server({ ai: (call: AiCall) => {
    if (isTryOn(call)) {
      if (++made === 2 && failRetry) throw new Error("retry unavailable");
      return { image: photo.base64 };
    }
    if (!isEyes(call)) return /every hand/i.test(call.input.messages[0].content)
      ? says({ hands: ["left", "right"] })
      : says({ subjects: "one", head: { left: 40, top: 5, right: 60, bottom: 25 }, hips: true, feet: true });
    const answers = Object.fromEntries(Object.keys(call.input.questions).map(id => {
      const fallback = /^(bare|shoes|hat|minor|undressed|slim)/.test(id) ? 0.02 : 0.97;
      return [id, { type: "noul", noul: id in scores ? scores[id] : fallback }];
    }));
    return { answers, usage: { input_tokens: 1000 } };
  } });
  const res = await (await browser()).send("POST", "/api/tryon", {
    photo: PHOTO, garments: [{ image, name: scores.hat2 ? "Wool hat" : "Brown jacket" }],
  });
  expect(res.status).toBe(503);
  return made;
};

test("a negative minor score stops before making a picture", async () => {
  expect(await tryPicture({ minor: -1 })).toBe(0);
});
test("an incomplete clothing change check withholds the picture", async () => {
  expect(await tryPicture({ changed: undefined })).toBe(1);
});
test("a hat requires the face check even with a high overall similarity", async () => {
  expect(await tryPicture({ hat2: 0.97, face: undefined })).toBe(1);
});
test.each([false, true])("an overly slim picture never serves as a fallback, retry failure %s", async fail => {
  expect(await tryPicture({ slim: 0.7 }, fail)).toBe(2);
});

const held = Math.ceil(65_536 * 0.24) / 1e6;
test.each([0, -1, 65_537])("implausible Clef usage %i leaves the original reservation", async tokens => {
  const { env } = await server({ ai: ({ input }) => ({ ...sees(() => 0.1, input), usage: { input_tokens: tokens } }) });
  expect(await mayRead(env, photo)).not.toBeNull();
  expect(await spentToday(env.DB)).toBe(held);
});

test("a failed refund keeps the valid result and the original reservation", async () => {
  const { env, aiCalls } = await server({ ai: ({ input }) => sees(() => 0.1, input) });
  const DB = { prepare(sql: string) {
    if (sql.startsWith("UPDATE counters")) throw new Error("refund unavailable");
    return env.DB.prepare(sql);
  } } as D1Database;
  expect(await mayRead({ ...env, DB }, photo)).toMatchObject({ person: false });
  expect(aiCalls).toHaveLength(1);
  expect(await spentToday(env.DB)).toBe(held);
});
