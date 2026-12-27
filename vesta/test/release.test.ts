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

describe("production release", () => {
  it("rejects missing and unrelated Cloudflare accounts before using the token", () => {
    for (const id of [undefined, "0".repeat(32)]) {
      expect(() => assertAccount(id)).toThrow("Wrong Cloudflare account");
    }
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
    { vars: { ...config.vars, AI_DOLLARS_PER_DAY: "6" } }, { assets: { run_worker_first: false } },
    { routes: ["example.invalid/*"] },
    { vars: { ...config.vars, SITE_KEY: "must never be a plain variable" } },
    { vars: { ...config.vars, SESSION_SECRET: "must never be a plain variable" } },
  ])("refuses a different target, open assets, routes or price cap", (change) => {
    expect(() => assertTarget({ ...config, ...change }, context)).toThrow();
  });
  it("stops when either live secret is absent or the front page is public", async () => {
    const page = async () => new Response("", { status: 401 });
    await expect(checkRemote(secrets.slice(1), page)).rejects.toThrow();
    await expect(checkRemote(secrets.slice(0, 1), page)).rejects.toThrow();
    await expect(checkRemote(secrets, async () => new Response(""))).rejects.toThrow();
    await expect(checkRemote(secrets, page)).resolves.toBeUndefined();
  });
  it("rejects stale health, missing authorization, and an unlocked MCP", async () => {
    const sample = (build: string, site: number, mcp: number) => async (path: string) =>
      path === "/api/health" ? Response.json({ status: "ok", build }) : new Response("", { status: path === "/" ? site : mcp });
    for (const bad of [sample("old", 401, 401), sample("new", 302, 401), sample("new", 401, 200)]) {
      await expect(verifyLive("new", bad, 1, 0)).rejects.toThrow();
    }
    await expect(verifyLive("new", sample("new", 401, 401), 1, 0)).resolves.toBeUndefined();
  });
  it("allows propagation and requires consecutive healthy replies", async () => {
    const builds = ["new", "old", "new", "new"];
    const read = vi.fn(async (path: string) => path === "/api/health"
      ? Response.json({ status: "ok", build: builds.shift() }) : new Response("", { status: 401 }));
    await verifyLive("new", read, 4, 0, 2);
    expect(builds).toHaveLength(0);
  });
});
