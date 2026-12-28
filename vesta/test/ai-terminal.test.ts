import { afterEach, expect, test, vi } from "vitest";
import { ask } from "../worker/ai";
import type { Env } from "../worker/env";

const models = ["@cf/deepseek-ai/deepseek-v4.1-flash-1214", "@cf/thinkingmachines/inkling-2-small"];
const usage = { prompt_tokens: 50, completion_tokens: 7 };
const content = '{"ok":true}';
const valid = { choices: [{ finish_reason: "stop", message: { content } }], usage };
const invalid = { choices: [{ message: { content: "invalid" } }], usage };

afterEach(() => vi.restoreAllMocks());

async function trial(first: unknown, photo = false, reverse = false, fault = "") {
  const order = reverse ? [...models].reverse() : models;
  const run = vi.fn(async (_id: string) => {
    if (run.mock.calls.length > 1) return valid;
    if (first instanceof Error) throw first;
    return first;
  });
  const settle = vi.fn(async (_paid: number) => { if (fault === "release") throw Error("uncertain"); });
  const reserveReview = vi.fn(async () => {
    if (fault === "debit") throw Error("uncertain");
    return fault === "denied" ? null : settle;
  });
  const env = { AI_MODELS: order.join(","), AI: { run }, reserveReview } as unknown as Env;
  const parse = vi.fn((value: unknown) => (value as { ok?: boolean })?.ok === true ? true : null);
  const accepted = await ask(env, { schema: {}, system: "fixture", text: "local", maxTokens: 32, parse,
    ...(photo ? { photo: { contentType: "image/jpeg", base64: "WA==" } } : {}) });
  return { run, parse, accepted, settle, reserveReview };
}

for (const photo of [false, true]) for (const reverse of [false, true]) {
  const mode = (photo ? "synthetic image" : "text") + (reverse ? " reverse" : " default");
  test.each([
    ["3030", Object.assign(Error("3030: synthetic"), { internalCode: 3030 })],
    ["3036", Error("3036: synthetic")],
    ["bare refusal", Error("3030")],
    ["independent code", Object.assign(Error("synthetic"), { code: "3030" })],
    ["error envelope", Object.assign(Error("synthetic"), { error: { code: "3030" } })],
    ["flagged message", Error("3030: Your output has been flagged.")],
  ])("stop on %s, " + mode, async (_, error) => {
    const result = await trial(error, photo, reverse);
    expect(result.run).toHaveBeenCalledTimes(1);
    expect(result.reserveReview).toHaveBeenCalledTimes(1);
    expect(result.accepted).toBeNull();
    expect(result.parse).not.toHaveBeenCalled();
    expect(result.settle).not.toHaveBeenCalled();
  });

  test.each([
    ["filtered choice", { choices: [{ finish_reason: "content_filter", message: { content } }] }],
    ["explicit refusal", { choices: [{ finish_reason: "stop", message: { refusal: "declined", content } }] }],
    ["error envelope", { errors: [{ code: 3030 }], response: content }],
    ["top-level refusal", { refusal: "declined", response: content }],
    ["top-level filter", { finish_reason: "content_filter", response: content }],
    ["structured response", { response: { refusal: "blocked", ok: true } }],
    ["content part", { choices: [{ message: { content: [{ type: "refusal", refusal: "blocked" }] } }] }],
    ["later filtered choice", { choices: [...valid.choices, { finish_reason: "content_filter" }] }],
    ["explicit moderation", { ...valid, moderation: { flagged: true } }],
    ["empty moderated answer", { choices: [{ finish_reason: "content_filter", message: {} }] }],
  ])("do not parse or retry %s, " + mode, async (_, fields) => {
    const result = await trial({ ...fields, usage }, photo, reverse);
    expect(result.parse).not.toHaveBeenCalled();
    expect(result.run).toHaveBeenCalledTimes(1);
    expect(result.reserveReview).toHaveBeenCalledTimes(1);
    expect(result.settle).toHaveBeenCalledTimes(1);
    expect(result.accepted).toBeNull();
  });

  test.each([
    ["bad JSON", invalid, "", 2, true],
    ["capacity", Error("3040: busy for request 3030"), "", 2, true],
    ["success", valid, "", 1, true],
    ["explicitly allowed", { ...valid, moderation: { flagged: false }, refusal: null }, "", 1, true],
    ["unmetered invalid result", { ...invalid, usage: undefined }, "", 1, false],
    ["unknown refund and valid", valid, "release", 1, true],
    ["unknown refund and invalid", invalid, "release", 1, false],
    ["unknown debit", valid, "debit", 0, false],
    ["no allowance", valid, "denied", 0, false],
  ] as const)("guard and recovery: %s, " + mode, async (_, first, fault, calls, ok) => {
    const result = await trial(first, photo, reverse, fault);
    expect(result.run).toHaveBeenCalledTimes(calls);
    expect(result.accepted).toBe(ok || null);
    if (fault === "release") expect(result.settle).toHaveBeenCalledTimes(1);
    if (fault === "debit") expect(result.reserveReview).toHaveBeenCalledTimes(1);
  });
}
