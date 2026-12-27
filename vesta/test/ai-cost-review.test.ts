import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { ask, reserveDrawing, reserveModel } from "../worker/ai";
import { reserveAI, spentToday } from "../worker/data";
import { says, server, stopServer } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

const question = { system: "Reply in JSON", text: "Boots", schema: {}, parse: (raw: unknown) => raw, maxTokens: 1_200 };
const answer = { query: "boots" };
const usage = { prompt_tokens: 5_000, completion_tokens: 300 };
const fullHold = 0.316013; // DeepSeek, full context plus 1,200 output tokens.

describe("AI cost review", () => {
  test("a timed-out model may still be running, so do not buy another answer", async () => {
    const { env, aiCalls } = await server({ ai: () => new Promise(() => {}) });
    const original = globalThis.setTimeout;
    // Fast-forward only the model deadline. The local database still uses real timers.
    vi.stubGlobal("setTimeout", (fn: () => void, ms: number, ...args: unknown[]) =>
      original(fn, ms > 20_000 && ms <= 25_000 ? 1 : ms, ...args));
    expect(await ask(env, question)).toBeNull();
    expect(aiCalls).toHaveLength(1);
    expect(await spentToday(env.DB)).toBe(fullHold);
  });

  test("a failed refund keeps the answer and the hold without buying another answer", async () => {
    const { env, aiCalls } = await server({ ai: () => says(answer, usage) });
    const db = env.DB;
    const refunds = vi.fn(() => { throw new Error("refund write failed"); });
    const faulty = { prepare: (sql: string) => sql.startsWith("UPDATE counters SET n = n -") ? refunds() : db.prepare(sql) } as D1Database;
    expect(await ask({ ...env, DB: faulty }, question)).toEqual(answer);
    expect(refunds).toHaveBeenCalledTimes(1);
    expect(aiCalls).toHaveLength(1);
    expect(await spentToday(db)).toBe(fullHold);
  });

  test.each([
    ["zero prompt", { ...usage, prompt_tokens: 0 }],
    ["zero output for an answer", { ...usage, completion_tokens: 0 }],
    ["fractional output", { ...usage, completion_tokens: 0.1 }],
    ["too much output", { ...usage, completion_tokens: 1_201 }],
    ["too much context", { ...usage, prompt_tokens: 1_048_500 }],
    ["inconsistent total", { ...usage, total_tokens: 5_299 }],
    ["impossible cache hit", { ...usage, prompt_tokens_details: { cached_tokens: 5_001 } }],
  ] as const)("keeps the full hold and a usable answer on %s", async (_, report) => {
    const { env, aiCalls } = await server({ ai: () => says(answer, report) });
    expect(await ask(env, question)).toEqual(answer);
    expect(aiCalls).toHaveLength(1);
    expect(await spentToday(env.DB)).toBe(fullHold);
  });

  test("valid usage releases only the unused part of the reservation", async () => {
    const report = { ...usage, total_tokens: 5_300, prompt_tokens_details: { cached_tokens: 500 } };
    const { env } = await server({ ai: () => says(answer, report) });
    expect(await ask(env, question)).toEqual(answer);
    expect(await spentToday(env.DB)).toBe(0.00186);
  });

  test.each([
    new Error("3036: Account limited"),
    { internalCode: 3036 },
    { code: "3036" },
  ])("account quota exhausted stops the chain after one attempt (%#)", async (error) => {
    const { env, aiCalls } = await server({ ai: () => { throw error; } });
    expect(await ask(env, question)).toBeNull();
    expect(aiCalls).toHaveLength(1);
    expect(await spentToday(env.DB)).toBe(fullHold);
  });

  test("model capacity errors still allow a fallback, even with 3036 elsewhere in the message", async () => {
    const { env, aiCalls } = await server({ ai: ({ model }) => {
      if (model.includes("deepseek")) throw new Error("3040: capacity exceeded for request 3036");
      return says(answer, usage);
    } });
    expect(await ask(env, question)).toEqual(answer);
    expect(aiCalls).toHaveLength(2);
    expect(await spentToday(env.DB)).toBe(0.324333); // First hold plus GLM's reported use.
  });
});

describe("drawing budget", () => {
  const checks = 315_000 + 15_729; // One photo question and the parallel comparison.
  const dev = 77_250, klein = 18_000;
  const site = "ai_microdollars", device = "visit-cost:browser:a", network = "visit-cost:network:b";
  const all = (n: number) => ({ [site]: n, [device]: n, [network]: n });
  async function setup(name: string, used: number, visitor = true) {
    const { env } = await server();
    const day = new Date().toISOString().slice(0, 10);
    const visitLimits = visitor ? { day, device: "browser:a", network: "network:b" } : undefined;
    if (used) await env.DB.prepare("INSERT INTO counters (day,name,n) VALUES (?,?,?)").bind(day, name, used).run();
    const amounts = async () => {
      const rows = await env.DB.prepare("SELECT name,n FROM counters WHERE day = ?").bind(day).all<{ name: string; n: number }>();
      return Object.fromEntries(rows.results.map(row => [row.name, row.n]));
    };
    const draw = (cost: number) => reserveDrawing({ ...env, AI_DOLLARS_PER_DAY: "4", visitLimits }, cost);
    return { env, visitLimits, draw, amounts };
  }

  test.each([[device, 500_000], [network, 1_000_000], [site, 4_000_000]] as const)(
    "%s permits only the cheaper verified draw and charges each counter once", async (name, cap) => {
      const used = cap - checks - klein;
      const { draw, amounts } = await setup(name, used);
      expect(await draw(dev)).toBeNull();
      expect(await amounts()).toEqual({ [name]: used });
      const finish = await draw(klein);
      expect(await amounts()).toEqual({ ...all(klein + checks), [name]: cap });
      await finish!(true);
      expect(await amounts()).toEqual({ ...all(klein), [name]: used + klein });
      expect(await draw(1)).toBeNull();
    });

  test("member at the exact limit can still afford the checks after a draw", async () => {
    const { env, draw, amounts } = await setup(site, 4_000_000 - checks - dev, false);
    expect(await draw(dev + 1)).toBeNull();
    const finish = await draw(dev);
    expect(await amounts()).toEqual({ [site]: 4_000_000 });
    await finish!(true);
    expect(await amounts()).toEqual({ [site]: 4_000_000 - checks });
    expect(await reserveAI(env.DB, 4, 315_000)).toBeTypeOf("function");
    expect(await reserveAI(env.DB, 4, 15_729)).toBeTypeOf("function");
    expect(await amounts()).toEqual({ [site]: 4_000_000 });
  });

  test("simultaneous draws cannot both consume the verifier allowance", async () => {
    const { draw, amounts } = await setup(device, 500_000 - checks - dev);
    const attempts = await Promise.all([draw(dev), draw(dev), draw(dev)]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await amounts()).toEqual({ ...all(dev + checks), [device]: 500_000 });
    await attempts.find(Boolean)!(true);
    expect(await amounts()).toEqual({ [device]: 500_000 - checks, [site]: dev, [network]: dev });
  });

  test("two tabs starting at zero cannot share one set of verification funds", async () => {
    const { draw, amounts } = await setup(device, 0);
    const attempts = await Promise.all([draw(dev), draw(dev)]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await amounts()).toEqual(all(dev + checks));
    expect(await draw(klein)).toBeNull();
    const finish = attempts.find(Boolean)!;
    await Promise.all([finish(true), finish(false)]);
    expect(await amounts()).toEqual(all(dev));
    const next = await draw(dev);
    expect(await amounts()).toEqual(all(2 * dev + checks));
    await next!(false);
    await next!(false);
    expect(await amounts()).toEqual(all(dev));
  });

  test("a small empty daily allowance cannot spend the money for verification", async () => {
    const { env, amounts } = await setup(site, 0);
    expect(await reserveDrawing({ ...env, AI_DOLLARS_PER_DAY: "0.34" }, klein)).toBeNull();
    expect(await amounts()).toEqual({});
  });

  test("parallel checks keep the full hold until inspection ends and refund each receipt only once", async () => {
    const used = 500_000 - checks - dev;
    const { draw, amounts } = await setup(device, used);
    const finish = (await draw(dev))!;
    const [eyes, hands] = await Promise.all([reserveModel(finish.review, 15_729), reserveModel(finish.review, 315_000)]);
    expect(await reserveModel(finish.review, 1)).toBeNull();
    await eyes!(240);
    await eyes!(0);
    await hands!(420);
    const final = await reserveModel(finish.review, 314_957);
    await final!(420);
    expect(await amounts()).toEqual({ ...all(dev + checks), [device]: 500_000 });
    await finish(true);
    await finish(false);
    expect(await reserveModel(finish.review, 1)).toBeNull();
    const cost = dev + 240 + 420 + 420;
    expect(await amounts()).toEqual({ ...all(cost), [device]: used + cost });
  });

  test("an unknown review charge stays held even if the provider reports late", async () => {
    const { draw, amounts } = await setup(site, 0);
    const finish = (await draw(klein))!;
    const late = await reserveModel(finish.review, 315_000);
    const bad = await reserveModel(finish.review, 15_729);
    await bad!(NaN);
    await bad!(0);
    await finish(true);
    await late!(420);
    await finish(true);
    expect(await amounts()).toEqual(all(klein + checks));
  });

  test.each([376, 377])("review needs exactly 377 more microdollars when %i are left", async remaining => {
    const used = 500_000 - checks - klein - remaining;
    const { draw, amounts } = await setup(device, used);
    const finish = (await draw(klein))!;
    await reserveModel(finish.review, 15_729); // No usage report from this reviewer.
    const hands = await reserveModel(finish.review, 315_000);
    await hands!(420);
    const final = await reserveModel(finish.review, 314_957);
    expect(Boolean(final)).toBe(remaining === 377);
    await final?.(420);
    await finish(true);
    const cost = klein + 15_729 + 420 + (final ? 420 : 0);
    expect(await amounts()).toEqual({ ...all(cost), [device]: used + cost });
  });

  test("at UTC midnight a visitor cannot use yesterday's review hold for a new call", async () => {
    const { draw, amounts } = await setup(site, 0);
    const finish = (await draw(dev))!;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 86_400_000);
      expect(await reserveModel(finish.review, 315_000)).toBeNull();
      await finish(true);
    } finally { vi.useRealTimers(); }
    expect(await amounts()).toEqual(all(dev));
  });

  test("a visitor with twelve cents spent can afford only the 9b preview", async () => {
    const { draw, amounts, env, visitLimits } = await setup(device, 120_000);
    expect(await draw(dev)).toBeNull();
    const finish = await draw(klein);
    await finish!(true);
    const [hands, eyes] = await Promise.all([reserveAI(env.DB, 4, 315_000, visitLimits), reserveAI(env.DB, 4, 15_729, visitLimits)]);
    expect(hands && eyes).toBeTypeOf("function");
    await hands!(100);
    await hands!(100);
    await eyes!(200);
    await eyes!(200);
    expect(await amounts()).toEqual({ [device]: 138_300, [network]: 18_300, [site]: 18_300 });
  });

  test("an unacknowledged debit is never refunded or attempted twice", async () => {
    const { env, visitLimits, amounts } = await setup(device, 0);
    const committed = vi.fn();
    const DB = { prepare: (sql: string) => ({ bind: (...values: unknown[]) => ({
      run: async () => {
        await env.DB.prepare(sql).bind(...values).run();
        committed();
        throw new Error("uncertain debit");
      },
    }) }) } as unknown as D1Database;
    await expect(reserveDrawing({ ...env, DB, visitLimits }, dev)).rejects.toThrow("uncertain debit");
    expect(committed).toHaveBeenCalledTimes(1);
    expect(await amounts()).toEqual(all(dev + checks));
  });

  test.each([true, false])("a release failure is propagated once, even when the write committed: %s", async committed => {
    const { env, visitLimits, amounts } = await setup(device, 0);
    const refund = vi.fn();
    const DB = { prepare: (sql: string) => !sql.startsWith("UPDATE counters") ? env.DB.prepare(sql) : {
      bind: (...values: unknown[]) => ({ run: async () => {
        refund();
        if (committed) await env.DB.prepare(sql).bind(...values).run();
        throw new Error("uncertain release");
      } }),
    } } as unknown as D1Database;
    const finish = await reserveDrawing({ ...env, DB, visitLimits }, dev);
    await expect(finish!(true)).rejects.toThrow("uncertain release");
    await finish!(false);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(await amounts()).toEqual(all(committed ? dev : dev + checks));
  });

  test("a timed-out draw still costs its full price", async () => {
    const { draw, amounts } = await setup(device, 0);
    const finish = await draw(dev);
    try {
      await expect(Promise.reject(new Error("timeout"))).rejects.toThrow("timeout");
    } finally {
      await finish!(true);
    }
    expect(await amounts()).toEqual(all(dev));
  });

  test("invalid prices and stale visitor identities are rejected without any debit", async () => {
    const { env, visitLimits, amounts, draw } = await setup(device, 0);
    for (const amount of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) {
      await expect(draw(amount)).rejects.toThrow("Invalid drawing price");
    }
    expect(await reserveDrawing({ ...env, visitLimits: { ...visitLimits!, day: "2000-01-01" } }, dev)).toBeNull();
    expect(await amounts()).toEqual({});
  });
});
