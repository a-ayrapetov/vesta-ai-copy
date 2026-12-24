/**
 * Asks a Cloudflare Workers AI model for one JSON answer, billed to the site's own
 * Cloudflare account, with a daily limit in dollars. Gives null when the money for
 * today is spent or no model answers, and the caller goes on without AI, for free.
 */
import { addSpend, spentToday } from "./data";
import type { Env } from "./env";

export interface Photo { contentType: string; base64: string }
export interface Question<T> {
  system: string;
  text: string;
  photo?: Photo;
  /** JSON Schema of the answer. */
  schema: Record<string, unknown>;
  parse: (raw: unknown) => T | null;
  maxTokens: number;
}

/**
 * Dollars per million tokens: https://developers.cloudflare.com/workers-ai/platform/pricing/ (read 2026-12-24).
 * EDIT: a model used in wrangler.jsonc must be listed here, or its cost cannot be limited.
 */
const MODELS: Record<string, { in: number; out: number; sees: boolean; options?: Record<string, unknown> }> = {
  "@cf/deepseek-ai/deepseek-v4.1-flash-1214": { in: 0.3, out: 1.2, sees: true, options: { reasoning_effort: "none" } },
  "@cf/qwen/qwen3.8-27b": { in: 0.45, out: 3.2, sees: true, options: { chat_template_kwargs: { enable_thinking: false } } },
  "@cf/thinkingmachines/inkling-2-small": { in: 0.3, out: 1, sees: true, options: { chat_template_kwargs: { enable_thinking: false } } },
  "@cf/zai-org/glm-5.3": { in: 1.4, out: 4.4, sees: false, options: { reasoning_effort: "low" } },
  "@cf/google/gemma-4-26b-a4b-it": { in: 0.1, out: 0.3, sees: true, options: { chat_template_kwargs: { enable_thinking: false } } },
};

const TIMEOUT_MS = 25_000;

export async function ask<T>(env: Env, q: Question<T>): Promise<T | null> {
  if (!env.AI) return null;
  const limit = Number(env.AI_DOLLARS_PER_DAY) || 0;
  for (const id of (env.AI_MODELS || "").split(",").map((m) => m.trim()).filter(Boolean)) {
    const model = MODELS[id];
    if (!model || (q.photo && !model.sees)) continue;
    if ((await spentToday(env.DB)) >= limit) {
      console.log(`AI limit of $${limit} for today is reached; answering without AI`);
      return null;
    }
    const started = Date.now();
    try {
      const { raw, dollars } = await run(env, id, model, q);
      await addSpend(env.DB, dollars);
      const answer = raw === null ? null : q.parse(raw);
      console.log(JSON.stringify({ ai: id, ms: Date.now() - started, dollars, ok: answer !== null }));
      if (answer !== null) return answer;
    } catch (error) {
      // The message only: the question can hold the shopper's photo
      console.error(`${id} failed after ${Date.now() - started} ms: ${error instanceof Error ? error.message.slice(0, 300) : "unknown"}`);
    }
  }
  return null;
}

async function run<T>(env: Env, id: string, model: (typeof MODELS)[string], q: Question<T>): Promise<{ raw: unknown; dollars: number }> {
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
    max_tokens: q.maxTokens,
    response_format: { type: "json_object" },
    ...model.options,
  };
  const result: any = await Promise.race([
    env.AI!.run(id as any, input as any),
    new Promise((_, no) => setTimeout(() => no(new Error("too slow")), TIMEOUT_MS)),
  ]);
  const content = result?.choices?.[0]?.message?.content ?? result?.response ?? "";
  const usage = result?.usage ?? {};
  // Without a usage report, count generously: 3 characters a token, 1,500 tokens a photo
  const tokensIn = usage.prompt_tokens ?? Math.ceil((system.length + q.text.length) / 3) + (q.photo ? 1500 : 0);
  const tokensOut = usage.completion_tokens ?? q.maxTokens;
  const dollars = (tokensIn * model.in + tokensOut * model.out) / 1e6;
  return { raw: typeof content === "object" ? content : readJson(String(content)), dollars };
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
