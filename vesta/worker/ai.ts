/**
 * Asks a Cloudflare Workers AI model for one JSON answer, billed to the site's own
 * Cloudflare account, with a daily limit in dollars. Gives null when the money for
 * today is spent or no model answers, and the caller goes on without AI, for free.
 */
import { reserveAI, today } from "./data";
import type { Env } from "./env";
import { DIALOGUE, FLASH, GLM, INKLING, modelOrder, VISION } from "./modelOrder";

export interface Photo { contentType: string; base64: string }
export interface Question<T> {
  system: string;
  text: string;
  photo?: Photo;
  /** JSON Schema of the answer. */
  schema: Record<string, unknown>;
  parse: (raw: unknown) => T | null;
  maxTokens: number;
  /** For visual inventory where identical inputs should yield stable labels. */
  temperature?: 0;
}

/**
 * Dollars per million tokens: https://developers.cloudflare.com/workers-ai/platform/pricing/ (read 2026-12-27).
 * EDIT: a model used in wrangler.jsonc must be listed here, or its cost cannot be limited.
 */
const direct = { chat_template_kwargs: { enable_thinking: false } };
const MODELS: Record<string, { in: number; out: number; context: number; sees: boolean; options: Record<string, unknown> }> = {
  [FLASH]: { in: 0.3, out: 1.2, context: 1_048_576, sees: true, options: { reasoning_effort: "none" } },
  [GLM]: { in: 1.4, out: 4.4, context: 1_048_576, sees: false, options: { reasoning_effort: "low" } },
  [DIALOGUE]: { in: 0.35, out: 0.75, context: 128_000, sees: false, options: { reasoning_effort: "low" } },
  [VISION]: { in: 0.45, out: 3.2, context: 262_144, sees: true, options: direct },
  [INKLING]: { in: 0.3, out: 1, context: 1_048_576, sees: true, options: direct },
};

// https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/
// One output ($0.015) and exactly two inputs ($0.008 each).
export const shirtEditor = { id: "pruna/p-image-try-on", microdollars: 31_000 } as const;

const TIMEOUT_MS = 25_000;

// FLUX.2 dev charges per 512px input and output tile, per step. Reserve in
// microdollars before generation, including every input even when it is small.
// https://developers.cloudflare.com/workers-ai/platform/pricing/
export const outfitEditor = {
  id: "@cf/black-forest-labs/flux-2-dev",
  steps: 25,
  cost(inputs: { width: number; height: number }[], width: number, height: number) {
    const tiles = (w: number, h: number) => Math.ceil(w / 512) * Math.ceil(h / 512);
    return this.steps * (210 * inputs.reduce((n, p) => n + tiles(p.width, p.height), 0) + 410 * tiles(width, height));
  },
};
class ModelTimeout extends Error {}

/** Keep private inputs out of gateway logs and caches. Only Vesta may budget a retry. */
export function aiOptions(env: Env) {
  if (!env.AI_GATEWAY) return undefined;
  return { gateway: { id: env.AI_GATEWAY, skipCache: true, collectLog: false, retries: { maxAttempts: 1 as const } } };
}

export function reserveModel(env: Env, maximum: number) {
  return env.reserveReview ? env.reserveReview(maximum)
    : reserveAI(env.DB, Number(env.AI_DOLLARS_PER_DAY), maximum, env.visitLimits);
}

const comparison = Math.ceil(65_536 * 0.24);
export const drawingChecks = 315_000 + comparison;

// A photo review uses at most 320 output tokens. Reserve the configured
// backup's entire input window, two simultaneous comparisons and room for
// an earlier check. Each actual call must still reserve its full maximum.
const backup = MODELS[VISION];
const backupWindow = Math.ceil(backup.context * backup.in + 320 * backup.out);
const backupChecks = backupWindow + 3 * comparison;
// A single shirt can run both Clef comparisons and the hand count in
// sequence. Hold the peak window plus one comparison for prior charges.
// No review can run until its entire maximum is reserved.
const sequentialChecks = backupWindow + comparison;
export function minimumChecks(env: Env) {
  return modelOrder(env.AI_MODELS, true).includes(VISION) ? backupChecks : drawingChecks;
}

/** Hold the drawing and its checks together. Refunding before inspection lets
 * another request take the funds between the refund and the next debit. */
export async function reserveDrawing(env: Env, cost: number, allowBackup: boolean | "single-shirt" = true) {
  let checks = drawingChecks;
  if (!Number.isSafeInteger(cost) || cost <= 0 || !Number.isSafeInteger(cost + checks)) throw new RangeError("Invalid drawing price");
  const day = today();
  const limit = Number(env.AI_DOLLARS_PER_DAY);
  const primary = await reserveAI(env.DB, limit, cost + checks, env.visitLimits);
  // A rejected atomic debit is safe to retry. A thrown or uncertain write
  // must stop here. Keep the same day, device, network and site ceilings.
  if (!primary && allowBackup && day === today()) checks = minimumChecks(env);
  const sequential = checks === backupChecks && allowBackup === "single-shirt" && cost === shirtEditor.microdollars;
  if (sequential) checks = sequentialChecks;
  const settle = primary ?? (checks < drawingChecks
    ? await reserveAI(env.DB, limit, cost + checks, env.visitLimits) : null);
  if (!settle) return null;
  let available = checks;
  let closed = false;
  const reserveReview: NonNullable<Env["reserveReview"]> = async maximum => {
    if (closed || !Number.isSafeInteger(maximum) || maximum <= 0) return null;
    if (day !== today()) return reserveAI(env.DB, limit, maximum, env.visitLimits);
    // Claim synchronously. A large or unmetered first check may leave the
    // final reviewer a little short. Admit only the difference at every cap.
    const held = Math.min(maximum, available);
    available -= held;
    let extra: Awaited<ReturnType<typeof reserveAI>> = null;
    if (held < maximum) {
      try {
        extra = await reserveAI(env.DB, limit, maximum - held, env.visitLimits);
      } finally {
        if (!extra) available += held;
      }
      if (!extra) return null;
    }
    let reported = false;
    return async (used: number) => {
      if (closed || reported) return;
      reported = true;
      if (!Number.isSafeInteger(used) || used < 0 || used > maximum) return;
      available += Math.max(0, held - used);
      await extra?.(Math.max(0, used - held));
    };
  };
  const finish = async (dispatched: boolean) => {
    if (closed) return;
    closed = true;
    await settle((dispatched === false ? 0 : cost) + checks - available);
  };
  return Object.assign(finish, { sequential, review: { ...env, AI_MODELS: primary ? env.AI_MODELS : VISION, reserveReview } });
}

// A refusal (3030) or shared quota (3036) applies to the entire question.
// Inspect provider metadata, never search the shopper's words for error codes.
function terminalStatus(value: unknown): boolean {
  const prefix = (text: unknown) => typeof text === "string" && /^\s*(?:3030|3036)\b/.test(text);
  if (!value || typeof value !== "object") return prefix(value);
  const status = value as Record<string, unknown>;
  const stopped = (code: unknown) => code === 3030 || code === "3030" || code === 3036 || code === "3036"
    || code === "content_filter" || code === "refusal" || code === "safety" || code === "content_policy_violation";
  return stopped(status.internalCode) || stopped(status.code) || prefix(status.message)
    || stopped(status.finish_reason) || stopped(status.type) || status.flagged === true || !!status.refusal
    || (Array.isArray(status.content) && status.content.some(part => part?.type === "refusal"));
}

function terminalReply(value: unknown): boolean {
  if (terminalStatus(value)) return true;
  if (!value || typeof value !== "object") return false;
  const reply = value as Record<string, unknown>;
  return terminalStatus(reply.error) || terminalStatus(reply.moderation)
    || (typeof reply.response === "object" && terminalStatus(reply.response))
    || (Array.isArray(reply.errors) && reply.errors.some(terminalStatus))
    || (Array.isArray(reply.choices) && reply.choices.some(choice =>
      terminalStatus(choice) || terminalStatus(choice?.message)));
}

// The image field alone is not a success signal. A refusal or partial
// failure in either provider envelope ends the request before image access.
// Check metadata only, without logging or parsing a signed link or payload.
export function canReviewImage(value: unknown): boolean {
  const accepted = (v: unknown) => {
    if (!v || typeof v !== "object" || Array.isArray(v) || terminalReply(v)) return false;
    const reply = v as Record<string, unknown>;
    return (reply.success === undefined || reply.success === true) && reply.error == null &&
      (reply.errors == null || (Array.isArray(reply.errors) && reply.errors.length === 0));
  };
  if (!accepted(value)) return false;
  const { result } = value as Record<string, unknown>;
  return result === undefined || accepted(result);
}

export async function ask<T>(env: Env, q: Question<T>): Promise<T | null> {
  if (!env.AI) return null;
  const deadline = Math.min(Date.now() + TIMEOUT_MS, env.fittingDeadline ?? Infinity);
  for (const id of modelOrder(env.AI_MODELS, !!q.photo)) {
    if (!Object.hasOwn(MODELS, id)) continue;
    const model = MODELS[id];
    if (!model || (q.photo && !model.sees)) continue;
    // Reserve each model's full published window. An earlier uncertain bill stays held.
    const maximum = Math.ceil(model.context * model.in + q.maxTokens * model.out);
    const started = Date.now();
    if (started >= deadline) return null;
    // Only a failed provider attempt or a confirmed, unusable reply may
    // advance to another model. An uncertain write must never do so.
    let canRetry = false;
    try {
      const settle = await reserveModel(env, maximum);
      if (!settle) continue;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        // No provider call was made for this reservation. Leave earlier uncertain charges alone.
        await settle(0).catch(() => console.error(`${id} could not confirm the AI refund`));
        return null;
      }
      canRetry = true;
      const { raw, cost, blocked } = await run(env, id, model, q, remaining);
      canRetry = false;
      let held = maximum;
      if (cost !== null) {
        try {
          await settle(cost);
          held = cost;
          canRetry = true;
        } catch {
          // A failed refund may already have reached D1. Never retry it or buy a second answer.
          console.error(`${id} could not confirm the AI refund`);
        }
      }
      const dollars = held / 1e6;
      const answer = raw === null ? null : q.parse(raw);
      console.log(JSON.stringify({ ai: id, ms: Date.now() - started, dollars, ok: answer !== null }));
      if (blocked || answer !== null || !canRetry) return answer;
    } catch (error) {
      // A local timeout does not cancel the provider's work. Leave its hold and use the rules.
      if (!canRetry || error instanceof ModelTimeout || terminalReply(error)) return null;
      // A provider error can echo a question or photo. Log only the model and timing.
      console.error(`${id} failed after ${Date.now() - started} ms`);
    }
  }
  return null;
}

async function run<T>(env: Env, id: string, model: (typeof MODELS)[string], q: Question<T>, timeout: number) {
  const system = `${q.system}\n\nAnswer with one JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(q.schema)}`;
  const input = {
    messages: [
      { role: "system", content: system },
      {
        role: "user",
        content: q.photo
          ? [{ type: "image_url", image_url: { url: `data:${q.photo.contentType};base64,${q.photo.base64}` } }, { type: "text", text: q.text }]
          : q.text,
      },
    ],
    ...(id === DIALOGUE ? { max_tokens: q.maxTokens } : { max_completion_tokens: q.maxTokens }),
    response_format: { type: "json_object" },
    ...(q.temperature === 0 ? { temperature: 0 } : {}),
    ...model.options,
  };
  const result: any = await Promise.race([
    env.AI!.run(id as any, input as any, aiOptions(env)),
    new Promise((_, no) => setTimeout(() => no(new ModelTimeout()), timeout)),
  ]);
  const blocked = terminalReply(result);
  const { prompt_tokens: inputCount, completion_tokens: outputCount, total_tokens: total, prompt_tokens_details } = result?.usage ?? {};
  const cached = prompt_tokens_details?.cached_tokens;
  // Keep the full hold for impossible usage. Bill valid cache hits at the ordinary
  // input rate so the guard never depends on receiving a cache discount.
  const cost = Number.isSafeInteger(inputCount) && inputCount > 0
    && Number.isSafeInteger(outputCount) && outputCount > 0 && outputCount <= q.maxTokens
    && inputCount + outputCount <= model.context
    && (total === undefined || total === inputCount + outputCount)
    && (cached === undefined || (Number.isSafeInteger(cached) && cached >= 0 && cached <= inputCount))
    ? Math.ceil(inputCount * model.in + outputCount * model.out) : null;
  // A filtered choice can still contain apparently valid JSON. Settle any
  // reported usage, but do not decode, validate or retry the blocked content.
  if (blocked) return { raw: null, cost, blocked };
  const content = result?.choices?.[0]?.message?.content ?? result?.response ?? "";
  return { raw: typeof content === "object" ? content : readJson(String(content)), cost, blocked };
}

/** The JSON object in a reply, also when the model wrapped it in words or a code fence. */
export function readJson(text: string): unknown {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
