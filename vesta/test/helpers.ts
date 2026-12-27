import { fileURLToPath } from "node:url";
/**
 * Runs the real server against a real local database. Only what is outside is replaced:
 * the store search (answers recorded from the real one) and the AI models (scripted per test).
 */
import { readFileSync } from "node:fs";
import { encode } from "jpeg-js";
import { vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { Env } from "../worker/env";
import worker from "../worker/index";
import { clearShopCache } from "../worker/shop";

export const SITE = "https://vesta.test";
export const KEY = "test-key";
const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
export const RECORDED = { jackets: read("./shop-search-reply.json"), martens: read("./shop-search-martens.json") };

const realFetch = globalThis.fetch;
const proxy = await getPlatformProxy<Env>({ configPath: fileURLToPath(new URL("./wrangler.test.jsonc", import.meta.url)), persist: false });
for (const sql of readFileSync(new URL("../migrations/0001_start.sql", import.meta.url), "utf8").replace(/^--.*$/gm, "").split(";")) if (sql.trim()) await proxy.env.DB.prepare(sql).run();
export const stopServer = () => proxy.dispose();

export interface AiCall { model: string; input: any }
export type AiScript = (call: AiCall) => unknown;

export async function server(options: { ai?: AiScript; store?: (catalog: any) => unknown; image?: () => Response; env?: Partial<Env> } = {}) {
  clearShopCache();
  await proxy.env.DB.batch(["fit", "chats", "saved", "wardrobe", "counters", "kept"].map((t) => proxy.env.DB.prepare(`DELETE FROM ${t}`)));
  for (const { key } of (await proxy.env.PHOTOS.list()).objects) await proxy.env.PHOTOS.delete(key);
  const aiCalls: AiCall[] = [];
  const storeCalls: any[] = [];
  const env = {
    ...proxy.env,
    ASSETS: { fetch: async () => new Response("<!doctype html><title>Vesta</title>", { headers: { "content-type": "text/html" } }) },
    SITE_KEY: KEY,
    SESSION_SECRET: "test-secret",
    AI_MODELS: "@cf/deepseek-ai/deepseek-v4.1-flash-1214,@cf/zai-org/glm-5.3",
    AI_DOLLARS_PER_DAY: "5",
    ...(options.ai ? { AI: { run: async (model: string, input: any) => { aiCalls.push({ model, input }); return options.ai!({ model, input }); } } } : {}),
    ...options.env,
  } as unknown as Env;

  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith("data:")) return realFetch(url);
    const { hostname } = new URL(url instanceof Request ? url.url : url);
    if (hostname === "mcp.shop.com") {
      const { catalog } = JSON.parse(String(init!.body)).params.arguments;
      storeCalls.push(catalog);
      return Response.json(options.store ? options.store(catalog) : RECORDED.jackets);
    }
    if (hostname === "cdn.shopify.com") return options.image?.() ?? new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
    throw new Error(`the test did not expect a call to ${hostname}`);
  });

  /** A browser: opened the link, keeps its cookies. */
  const browser = async (open = true) => {
    const jar = new Map<string, string>();
    const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const later: Promise<unknown>[] = [];
      const response = await worker.fetch!(
        new Request(SITE + path, { method, redirect: "manual", headers: { ...(jar.size ? { cookie: Array.from(jar, ([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }) as any,
        env,
        { waitUntil: (p: Promise<unknown>) => void later.push(p), passThroughOnException() {} } as any,
      );
      for (const line of response.headers.getSetCookie()) { const [pair] = line.split(";"); jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)); }
      const text = await response.clone().text().catch(() => "");
      await Promise.all(later);
      return { status: response.status, headers: response.headers, text, data: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
    };
    if (open) await send("GET", `/?key=${KEY}`);
    return { send, jar, say: (message: string, more: object = {}) => send("POST", "/api/chat", { message, ...more }) };
  };
  return { env, aiCalls, storeCalls, browser, worker };
}

/** A real JPEG, a grey 200 by 400 picture, and one too small to be anybody. */
const JPEG = new Uint8Array(encode({ data: new Uint8Array(200 * 400 * 4).fill(128), width: 200, height: 400 }, 80).data);
export const PHOTO = `data:image/jpeg;base64,${btoa(String.fromCharCode(...JPEG))}`;
export const TINY = `data:image/jpeg;base64,${btoa(String.fromCharCode(...new Uint8Array(encode({ data: new Uint8Array(60 * 90 * 4).fill(128), width: 60, height: 90 }, 80).data)))}`;

/** What Workers AI sends back for a chat model. */
export const says = (answer: unknown, tokens = { prompt_tokens: 1000, completion_tokens: 100 }) => ({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: tokens });
/** What the eyes (clef-2) send back: how surely each photo shows what was asked. */
export const sees = (score: (question: string, n: number) => number, input: any) => ({
  model: "clef-2",
  answers: Object.fromEntries(Object.entries<any>(input.questions).map(([id, q], i) => [id, { type: "noul", noul: score(q.instructions, i + 1) }])),
  usage: { input_tokens: 2000, output_tokens: 0 },
});
export const plan = (over: object = {}) => ({ searches: [{ label: "Jacket", query: "black leather jacket", looks: "a black leather jacket" }], audience: "masculine", closet: [], looks_like_photo: false, photo_shows: "none", photo_note: "", reply: "", ...over });
export const isEyes = (call: AiCall) => call.model.includes("clef");
export const isTryOn = (call: AiCall) => call.model.includes("flux");
export const isPlan = (call: AiCall) => !isEyes(call) && /turn what a shopper says into searches/.test(call.input.messages[0].content);
/** The numbered lines the picker was given. */
export const offered = (call: AiCall): string[] => String(call.input.messages[1].content).split("\n").filter((l) => /^\d+\. .* \| \$/.test(l));
