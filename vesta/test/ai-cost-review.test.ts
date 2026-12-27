import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { ask } from "../worker/ai";
import { spentToday } from "../worker/data";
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
