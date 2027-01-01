/**
 * Updates only the existing production Worker. Infrastructure and passwords are managed separately.
 * Check locally with node --experimental-strip-types scripts/release.ts --dry-run after npm run build.
 * Rollback uses the preceding Vesta version in Cloudflare Deployments, never a change to stored data.
 */
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { productionModels } from "../worker/modelOrder.ts";

const repo = "a-ayrapetov/vesta-ai-copy";
const branch = "refs/heads/vesta-cloud";
export const liveOrigin = "https://vesta.aglitch.workers.dev";
// Keep settings managed on the existing Worker, including visitor mode when configured.
export const deploymentArgs = (production: boolean) => production ? ["deploy", "--keep-vars"] : ["deploy"];
const digest = (s: string) => createHash("sha256").update(s.replaceAll("\r\n", "\n")).digest("hex");
export const isProductionDatabase = (id: string) => digest(id) === "2a920f6cd35897ff51d06a3e33b3c41ebb5729bc0a1a16f629c03cfe94d7a353";
export const readConfig = () => JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));

export function assertAccount(account: string | undefined) {
  assert(account && digest(account) === "1a94bee11bd211e2b7491e2f751fe645cb1e2059ab816cdc7580d8a88e88a9bd",
    "Wrong Cloudflare account");
}

type Source = { event: string; repository: string; ref: string; sha: string; head: string; migrations: string[]; migration: string };
export function assertTarget(c: ReturnType<typeof readConfig>, source: Source) {
  assert(source.event === "push" && source.repository === repo && source.ref === branch, "Wrong release source");
  assert(/^[a-f0-9]{40}$/.test(source.sha) && source.head === source.sha, "Outdated commit");
  assert(c.name === "vesta" && c.workers_dev === true && !c.routes && !c.route && !c.env, "Unexpected production target");
  assert(c.main === "worker/index.ts" && !c.build, "Unexpected Worker entry or build command");
  assert(c.assets.binding === "ASSETS" && c.assets.directory === "./dist" &&
    c.assets.run_worker_first === true, "The Worker must gate private assets");
  assert(c.vars.AI_DOLLARS_PER_DAY === "3" && c.vars.AI_GATEWAY === "vesta" && c.ai.binding === "AI", "Review the budget or AI binding");
  assert(c.vars.AI_MODELS === productionModels, "Review and test any change to the chat models");
  assert(Object.keys(c.vars).every(k => ["AI_MODELS", "AI_DOLLARS_PER_DAY", "AI_GATEWAY"].includes(k)), "Unexpected plain variable");
  assert.deepEqual(c.r2_buckets, [{ binding: "PHOTOS", bucket_name: "vesta-photos" }]);
  const db = c.d1_databases[0];
  assert(c.d1_databases.length === 1 && db.binding === "DB" && db.database_name === "vesta" &&
    isProductionDatabase(db.database_id), "Database mismatch");
  // An update must not silently ship code requiring a migration that has never run on production.
  assert.deepEqual(source.migrations, ["0001_start.sql"]);
  assert(db.migrations_dir === "migrations" && digest(source.migration) ===
    "347d4b634b74f6653b862778350c996f905ba6ac65b3e0806cef2e89d39af6ab", "Review schema before release");
}

export const requestAt = (origin: string) => (path: string) => fetch(origin + path, {
  method: path === "/mcp" || path === "/api/search" ? "POST" : "GET",
  redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
});
const read = requestAt(liveOrigin);

async function checkAccess(request: typeof read, beforeRelease: boolean) {
  // Only the previous private version may require a password on both storefront addresses.
  const home = await request("/");
  const previous = beforeRelease && home.status === 401;
  for (const path of ["/", "/shop", "/closet", "/index.html", "/api/search", "/mcp"]) {
    const response = path === "/" ? home : await request(path);
    assert(!response.headers.getSetCookie().some(cookie => /^vesta_gate=/i.test(cookie.trim())), "Unexpected sign-in on " + path);
    if (!previous && (path === "/" || path === "/shop")) {
      assert(response.status === 200 && /^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") ?? ""),
        "Expected storefront HTML on " + path);
      assert((await response.text()).includes('<meta name="vesta-page" content="storefront">'),
        "Missing storefront marker on " + path);
    } else {
      await response.body?.cancel();
      assert(response.status === 401, "Missing access control on " + path);
    }
  }
}

export async function checkRemote(names: string[], request = read) {
  assert(names.includes("SITE_KEY") && names.includes("SESSION_SECRET"), "Live secret names missing");
  await checkAccess(request, true);
}

export async function verifyLive(marker: string, request = read, attempts = 60, delay = 1500, required = Math.min(10, attempts)) {
  let consecutive = 0;
  for (let n = 0; n < attempts; n++) {
    try {
      const response = await request("/api/health");
      const result = await response.json() as { status?: string; build?: string };
      consecutive = response.ok && result.status === "ok" && result.build === marker ? consecutive + 1 : 0;
    } catch {
      consecutive = 0;
    }
    if (consecutive === required) {
      await checkAccess(request, false);
      return;
    }
    if (n + 1 < attempts) await wait(delay);
  }
  throw new Error("The new build did not become healthy. Check Vesta Deployments before retrying.");
}

function wrangler(args: string[]) {
  return execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], {
    encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "inherit"], timeout: 240_000,
  });
}
async function main() {
  const preview = process.argv[2] === "--dry-run";
  const env = process.env;
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assertTarget(readConfig(), {
    event: preview ? "push" : env.GITHUB_EVENT_NAME || "",
    repository: preview ? repo : env.GITHUB_REPOSITORY || "",
    ref: preview ? branch : env.GITHUB_REF || "",
    sha: preview ? sha : env.GITHUB_SHA || "", head: sha,
    migrations: readdirSync("migrations").filter(f => f.endsWith(".sql")),
    migration: readFileSync("migrations/0001_start.sql", "utf8"),
  });
  assert(existsSync("dist/index.html") && existsSync("dist/sw.js"), "Build Vesta first");
  assert(![".site-key", "Link.txt", ".dev.vars", ".secrets.tmp.json"].some(p => existsSync(p)), "Unexpected credential file");
  const args = [...deploymentArgs(true), "--name", "vesta", "--config", "wrangler.jsonc", "--no-autoconfig",
    "--no-experimental-provision", "--no-experimental-auto-create"];
  if (preview) {
    wrangler([...args, "--dry-run"]);
    console.log("PREVIEW: vesta package verified, nothing deployed");
    return;
  }
  assert(env.GITHUB_ACTIONS === "true" && env.CLOUDFLARE_API_TOKEN, "Missing production credentials");
  assertAccount(env.CLOUDFLARE_ACCOUNT_ID);
  const keys: { name: string }[] = JSON.parse(wrangler(["secret", "list", "--name", "vesta", "--format", "json"]));
  await checkRemote(keys.map(k => k.name));
  const latest = execFileSync("git", ["ls-remote", "--exit-code", "https://github.com/" + repo + ".git", branch],
    { encoding: "utf8", timeout: 30000 }).split(/\s/)[0];
  assert(sha === latest, "A newer commit is waiting");
  const build = new Date().toISOString();
  console.log("Deploying vesta", sha, build);
  wrangler([...args, "--var", "BUILD:" + build, "--message", "Vesta " + sha]);
  await verifyLive(build);
  console.log("VERIFY: vesta", sha, build, "health 200, storefront / and /shop 200, /closet /index.html /api/search /mcp signed out 401");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error("FAILED:", error instanceof Error ? error.message.split("\n")[0] : "release stopped");
    process.exitCode = 1;
  });
}
