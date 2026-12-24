/**
 * Asks an AI for one JSON answer. Tries each AI named in BRAINS, in order, and
 * gives null when none is available, so the caller can go on without one.
 */
import type { Env } from "./env";

export interface Question<T> {
  system: string;
  text: string;
  photo?: { contentType: string; base64: string };
  /** JSON Schema of the answer. */
  schema: Record<string, unknown>;
  parse: (raw: unknown) => T | null;
  maxTokens: number;
}

const TIMEOUT_MS = 20_000;
/** After a refusal that will not fix itself in a second (no credit, bad key, too busy). */
let claudeRestsUntil = 0;
export const wakeClaude = () => { claudeRestsUntil = 0; };

export const brains = (env: Env): string[] => (env.BRAINS || "claude,cloudflare,rules").split(",").map((b) => b.trim().toLowerCase());

export async function ask<T>(env: Env, q: Question<T>): Promise<T | null> {
  for (const brain of brains(env)) {
    try {
      const raw = brain === "claude" ? await askClaude(env, q) : brain === "cloudflare" ? await askCloudflare(env, q) : undefined;
      if (raw === undefined) continue;
      const answer = q.parse(raw);
      if (answer !== null) return answer;
      console.error(`${brain}: answer did not match the schema`);
    } catch (error) {
      // The message only: the question can hold the shopper's photo
      console.error(`${brain} failed: ${error instanceof Error ? error.message.slice(0, 300) : "unknown"}`);
    }
  }
  return null;
}

async function askClaude<T>(env: Env, q: Question<T>): Promise<unknown> {
  if (!env.ANTHROPIC_API_KEY || Date.now() < claudeRestsUntil) return undefined;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: env.CLAUDE_MODEL || "claude-haiku-5-5",
      max_tokens: q.maxTokens,
      system: q.system,
      tools: [{ name: "answer", description: "Give your answer.", input_schema: q.schema }],
      tool_choice: { type: "tool", name: "answer" },
      messages: [
        {
          role: "user",
          content: [
            ...(q.photo ? [{ type: "image", source: { type: "base64", media_type: q.photo.contentType, data: q.photo.base64 } }] : []),
            { type: "text", text: q.text },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text();
    const wait = res.status === 429 ? Number(res.headers.get("retry-after")) || 60 : res.status === 401 || res.status === 403 || /credit balance/i.test(body) ? 300 : 0;
    if (wait) claudeRestsUntil = Date.now() + Math.min(wait, 300) * 1000;
    throw new Error(`HTTP ${res.status} ${body}`);
  }
  const body: any = await res.json();
  return body.content?.find((block: any) => block.type === "tool_use")?.input ?? null;
}

async function askCloudflare<T>(env: Env, q: Question<T>): Promise<unknown> {
  if (!env.AI || q.photo) return undefined; // the text model cannot see photos
  const result: any = await env.AI.run((env.CLOUDFLARE_MODEL || "@cf/openai/gpt-oss-20b") as any, {
    messages: [
      { role: "system", content: `${q.system}\n\nAnswer with one JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(q.schema)}` },
      { role: "user", content: q.text },
    ],
    max_tokens: Math.max(q.maxTokens, 1500), // this model thinks before it answers, out of the same allowance
    response_format: { type: "json_schema", json_schema: q.schema },
  } as any);
  const content = result?.response ?? result?.choices?.[0]?.message?.content ?? result?.output?.flatMap((o: any) => o.content ?? []).find((c: any) => c.type === "output_text")?.text;
  if (content && typeof content === "object") return content;
  const json = /\{[\s\S]*\}/.exec(String(content ?? ""))?.[0];
  return json ? JSON.parse(json) : null;
}
