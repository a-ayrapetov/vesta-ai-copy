import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { assertAccount, assertTarget, checkRemote, readConfig, verifyLive } from "../scripts/release";

const config = readConfig();
const migration = readFileSync("migrations/0001_start.sql", "utf8");
const context = {
  event: "push", repository: "a-ayrapetov/vesta-ai-copy", ref: "refs/heads/vesta-cloud",
  sha: "a".repeat(40), head: "a".repeat(40), migrations: ["0001_start.sql"], migration,
};
const secrets = ["SITE_KEY", "SESSION_SECRET"];
const marker = '<meta name="vesta-page" content="storefront">';
const shop = (content = marker, mime = "text/html; charset=utf-8") =>
  new Response(`<!doctype html><html><head>${content}</head><body>Vesta</body></html>`, { headers: { "content-type": mime } });
const locked = () => new Response("", { status: 401 });
const live = async (path: string) => {
  if (path === "/api/health") return Response.json({ status: "ok", build: "new" });
  return path === "/" || path === "/shop" ? shop() : locked();
};
const changeRoute = (route: string, answer: () => Response) => async (path: string) => path === route ? answer() : live(path);

describe("production release", () => {
  it("rejects missing and unrelated Cloudflare accounts before using the token", () => {
    for (const id of [undefined, "0".repeat(32)]) {
      expect(() => assertAccount(id)).toThrow("Wrong Cloudflare account");
    }
  });
  it.each(["", "@cf/deepseek-ai/deepseek-v4.1-flash-1017", "unknown", undefined])("rejects an untested chat route %s", AI_MODELS => {
    expect(() => assertTarget({ ...config, vars: { ...config.vars, AI_MODELS } }, context)).toThrow();
  });
  it("accepts only the tested configuration for this app", () => {
    expect(() => assertTarget(config, context)).not.toThrow();
  });
  it.each([
    { event: "pull_request" }, { repository: "other/repo" }, { ref: "refs/heads/main" },
    { head: "b".repeat(40) }, { migrations: ["0001_start.sql", "0002_new.sql"] }, { migration: "" },
  ])("stops a different source or schema %o", (change) => {
    expect(() => assertTarget(config, { ...context, ...change })).toThrow();
  });
  it.each([
    { main: "worker/other.ts" }, { build: { command: "unexpected" } },
    { assets: { ...config.assets, binding: "OTHER" } },
    { name: "other" }, { d1_databases: [{ binding: "DB", database_name: "vesta", database_id: "other" }] },
    { r2_buckets: [{ binding: "PHOTOS", bucket_name: "other" }] },
    { vars: { ...config.vars, AI_GATEWAY: "default" } }, { vars: { ...config.vars, AI_GATEWAY: undefined } },
    { vars: { ...config.vars, AI_DOLLARS_PER_DAY: "6" } }, { assets: { run_worker_first: false } },
    { routes: ["example.invalid/*"] },
    { vars: { ...config.vars, SITE_KEY: "must never be a plain variable" } },
    { vars: { ...config.vars, SESSION_SECRET: "must never be a plain variable" } },
  ])("refuses a different target, open assets, routes or price cap", (change) => {
    expect(() => assertTarget({ ...config, ...change }, context)).toThrow();
  });
  it("stops when either live secret is absent or the home page opens unexpectedly", async () => {
    await expect(checkRemote(secrets.slice(1), live)).rejects.toThrow();
    await expect(checkRemote(secrets.slice(0, 1), live)).rejects.toThrow();
    await expect(checkRemote(secrets, async () => new Response(""))).rejects.toThrow();
    await expect(checkRemote(secrets, changeRoute("/", () => shop("")))).rejects.toThrow();
  });
  it("upgrades a locked site but never reports the old password screen as the new storefront", async () => {
    const previous = async (path: string) => path === "/api/health" ? live(path) : locked();
    await expect(checkRemote(secrets, previous)).resolves.toBeUndefined();
    await expect(verifyLive("new", previous, 1, 0)).rejects.toThrow();
    await expect(checkRemote(secrets, live)).resolves.toBeUndefined();
    await expect(verifyLive("new", live, 1, 0)).resolves.toBeUndefined();
    await expect(verifyLive("stale", live, 1, 0)).rejects.toThrow();
  });
  it.each(["/", "/shop"])("requires the exact public storefront on %s", async (path) => {
    for (const answer of [locked, () => new Response("", { status: 302 }), () => shop(""), () => shop(marker, "text/plain")]) {
      const wrong = changeRoute(path, answer);
      await expect(checkRemote(secrets, wrong)).rejects.toThrow();
      await expect(verifyLive("new", wrong, 1, 0)).rejects.toThrow();
    }
  });
  it.each(["/", "/shop"])("rejects a public page that signs in visitors on %s", async (path) => {
    const wrong = changeRoute(path, () => {
      const page = shop();
      page.headers.append("set-cookie", "vesta_gate=test-only; Path=/; HttpOnly");
      return page;
    });
    await expect(checkRemote(secrets, wrong)).rejects.toThrow();
    await expect(verifyLive("new", wrong, 1, 0)).rejects.toThrow();
  });
  it.each(["/closet", "/index.html", "/api/search", "/mcp"])("keeps %s private before and after the release", async (path) => {
    const exposed = changeRoute(path, shop);
    await expect(checkRemote(secrets, exposed)).rejects.toThrow();
    await expect(checkRemote(secrets, async p => p === path ? shop() : locked())).rejects.toThrow();
    await expect(verifyLive("new", exposed, 1, 0)).rejects.toThrow();
  });
  it("checks the real API methods without a session, request data or redirects", async () => {
    const probe = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => live(new URL(String(input)).pathname));
    try {
      await checkRemote(secrets);
      for (const path of ["/", "/shop", "/closet", "/index.html", "/api/search", "/mcp"]) {
        const call = probe.mock.calls.find(([input]) => new URL(String(input)).pathname === path);
        expect(call?.[1]).toMatchObject({ method: ["/api/search", "/mcp"].includes(path) ? "POST" : "GET", redirect: "manual" });
        expect(call?.[1]?.body).toBeUndefined();
        expect(call?.[1]?.headers).toBeUndefined();
      }
    } finally {
      probe.mockRestore();
    }
  });
  it("allows propagation and requires consecutive healthy replies", async () => {
    const builds = ["new", "old", "new", "new"];
    const read = vi.fn(async (path: string) => path === "/api/health"
      ? Response.json({ status: "ok", build: builds.shift() }) : live(path));
    await verifyLive("new", read, 4, 0, 2);
    expect(builds).toHaveLength(0);
  });
});
