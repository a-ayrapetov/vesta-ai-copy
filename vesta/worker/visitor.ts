/**
 * Who is asking. Two separate checks:
 *  - the lock: the link's key (or the password form) lets a person into the private app;
 *  - the visitor: a signed cookie the server hands out. A made-up cookie is refused,
 *    and the database only ever sees a one-way hash of it.
 */
import type { Env } from "./env";
import { HttpError } from "./env";

/** The longest a browser keeps a cookie. Every visit starts it again, so only someone away for over a year has to open the link anew. */
const DAYS_400 = 60 * 60 * 24 * 400;
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes as ArrayBuffer), (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}
export async function sign(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}
/** Compares hashes, so the time taken says nothing about the text. */
export async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function cookies(request: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

const cookie = (name: string, value: string, age: number, url: URL) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === "https:" ? "; Secure" : ""}`;

const loginPage = (problem = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vesta</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#faf8f4;color:#271c19;font:17px/1.5 system-ui,sans-serif}form{width:min(20rem,88vw)}a{color:#702037}h1{font:normal 3.6rem Georgia,serif;letter-spacing:-.05em;line-height:1;margin:0 0 .6rem}label{display:block;margin:1.2rem 0 .35rem}input,button{box-sizing:border-box;width:100%;font:inherit;padding:.75rem .9rem;border-radius:4px;border:2px solid #271c19}button{margin-top:.8rem;background:#702037;border-color:#702037;color:#fff;cursor:pointer}:focus-visible{outline:3px solid #702037;outline-offset:2px}[role=alert]{color:#a3123f}</style></head>
<body><form method="post" action="/"><h1>Vesta</h1><p>Sign in to open your member wardrobe in this browser.</p>${problem ? `<p role="alert">${problem}</p>` : ""}<label for="key">Password</label><input id="key" name="key" type="password" autocomplete="current-password" required autofocus><button>Open Vesta</button><p><a href="/shop" tabindex="0">Back to shopping</a></p></form></body></html>`;

const page = (html: string, status: number) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" } });

/** Phone metadata only. The public storefront has its own exact routes and asset checks. */
export const OPEN_FILES = new Set(["/.well-known/assetlinks.json", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png"]);

/** The same two cookies, with their time started again. Only for a visitor the lock has let in. */
export async function renew(request: Request, env: Env, url: URL): Promise<string[]> {
  const { vesta_gate: gate, vesta_id: place } = cookies(request);
  if (!gate) return [];
  const known = place && !(await visitor(request, env, url)).setCookie;
  return [cookie("vesta_gate", gate, DAYS_400, url), ...(known ? [cookie("vesta_id", place, DAYS_400, url)] : [])];
}

/** Typed passwords travel in the body. Cap the stream even when there is no content length. */
async function formKey(request: Request): Promise<string> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("content-type") || "") ||
      Number(request.headers.get("content-length")) > 1024 || !request.body) return "";
  const reader = request.body.getReader();
  const bytes = new Uint8Array(1024);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > bytes.byteLength) {
      await reader.cancel();
      return "";
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
  const keys = new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, length))).getAll("key");
  return keys.length === 1 ? keys[0] : "";
}

/** A shopper can open a private-on-device workspace without receiving member credentials. */
export const visitingEnabled = (env: Env) => env.VISITOR_MODE === "on" && Boolean(env.SITE_KEY && env.SESSION_SECRET && env.LIMITER);
const VISIT_COOKIE = "__Host-vesta_visit";
export interface LocalVisitor { scope: string }

const workspaceFor = async (id: string) => (await sha256("workspace." + id)).slice(0, 32);
async function localVisitor(request: Request, env: Env): Promise<LocalVisitor | undefined> {
  const token = cookies(request)[VISIT_COOKIE];
  if (!token || !visitingEnabled(env)) return;
  const match = /^([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(token);
  if (!match || !await same(match[2], await sign(env.SESSION_SECRET!, "visit." + match[1]))) return;
  return { scope: await workspaceFor(match[1]) };
}

export async function issueVisit(env: Env, url: URL) {
  if (!visitingEnabled(env) || url.protocol !== "https:") throw new HttpError(403, "Use the secure Vesta site.");
  const id = hex(crypto.getRandomValues(new Uint8Array(24)));
  const ticket = cookie(VISIT_COOKIE, id + "." + await sign(env.SESSION_SECRET!, "visit." + id), DAYS_400, url);
  return { ticket, scope: await workspaceFor(id) };
}

/** Only undefined grants member access. A local visitor has a smaller, explicit set of routes. */
export async function lock(request: Request, env: Env, url: URL): Promise<Response | "storefront" | LocalVisitor | undefined> {
  if (!env.SITE_KEY || !env.SESSION_SECRET) return page(loginPage("Not set up yet: the site has no password."), 503);
  const pass = await sign(env.SITE_KEY, "vesta-gate");
  const has = cookies(request).vesta_gate;
  const form = request.method === "POST" && url.pathname === "/";
  const key = form ? await formKey(request) : url.searchParams.get("key");
  if (key === null && has && (await same(has, pass))) return undefined;
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "")?.[1];
  const given = key ?? bearer;
  if (given !== undefined && given !== null) {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    if (await same(given, env.SITE_KEY)) {
      if (url.pathname === "/mcp") return undefined; // apps send the key on every call
      const headers = new Headers({ location: `/${url.pathname.replace(/^[/\\]+/, "")}`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
      headers.append("set-cookie", cookie("vesta_gate", pass, DAYS_400, url));
      // Their place is given here, not on the first request: a page's first requests go out side by side, and each would get its own
      const who = await visitor(request, env, url);
      if (who.setCookie) headers.append("set-cookie", who.setCookie);
      return new Response(null, { status: form ? 303 : 302, headers });
    }
    if (env.LIMITER && !(await env.LIMITER.limit({ key: `key:${ip}` })).success) return page(loginPage("Too many tries. Wait a minute."), 429);
    if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) return Response.json({ message: "Wrong key." }, { status: 401 });
    return page(loginPage("That password is not right."), 401);
  }
  if (!request.headers.has("authorization")) {
    const current = await localVisitor(request, env);
    if (current) return current;
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) return "storefront";
  }
  if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) return Response.json({ message: "Open the link you were sent first." }, { status: 401 });
  return page(loginPage(), 401);
}

export interface Visitor { owner: string; setCookie?: string }

export async function visitor(request: Request, env: Env, url: URL): Promise<Visitor> {
  if (!env.SESSION_SECRET) throw new HttpError(503, "Not set up yet.");
  const [id, mark] = (cookies(request).vesta_id || "").split(".");
  if (id && mark && (await same(mark, await sign(env.SESSION_SECRET, id)))) return { owner: await sha256(id) };
  const fresh = hex(crypto.getRandomValues(new Uint8Array(24)));
  return { owner: await sha256(fresh), setCookie: cookie("vesta_id", `${fresh}.${await sign(env.SESSION_SECRET, fresh)}`, DAYS_400, url) };
}
