/**
 * Puts Vesta on Cloudflare and checks it. Run it again to update; data, password and link stay.
 *   npm run deploy
 * Needs one sign-in first: npx wrangler login. On Cloudflare's own build service (Workers Builds) it needs nothing.
 * The password is made once, on the first deploy, and kept in .site-key on that computer. From any other place
 * (another computer, a fresh copy of the code, Cloudflare's build service) the password already set is left alone.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { checkRemote, deploymentArgs, isProductionDatabase, liveOrigin, requestAt, verifyLive } from "./release.ts";

const say = (m) => console.log(`${new Date().toTimeString().slice(0, 8)} ${m}`);
const CONFIG = "wrangler.jsonc";
const PASSWORD = ".site-key"; // this computer only; git ignores it

function wrangler(args, { input, quiet } = {}) {
  const r = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], { encoding: "utf8", input, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  const out = `${r.stdout}\n${r.stderr}`;
  if (r.status !== 0 && !quiet) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${out.slice(-1500)}`);
  return { ok: r.status === 0, out, stdout: r.stdout };
}

try {
  // A build service signs in with a token of its own
  if (!process.env.CLOUDFLARE_API_TOKEN && !/logged in/i.test(wrangler(["whoami"], { quiet: true }).out)) throw new Error("Not signed in to Cloudflare. Run: npx wrangler login");

  // A copy of the code in somebody else's account would go live without a database that exists there
  const points = readFileSync(CONFIG, "utf8").match(/"database_id":\s*"([^"]+)"/)?.[1];
  const mine = points && wrangler(["d1", "list", "--json"], { quiet: true }); // a build service may not be allowed to look; then it goes on
  if (mine?.ok && !mine.out.includes(points)) throw new Error("This copy points at a database that is not in your Cloudflare account. To put up your own Vesta: npm run own, then npm run deploy");
  // A fresh personal copy has no address yet. Check the existing Vesta before any remote change.
  const production = points && isProductionDatabase(points);
  if (production) {
    if (!mine?.ok) throw new Error("Cannot verify the Vesta database in this account");
    const names = JSON.parse(wrangler(["secret", "list", "--name", "vesta", "--format", "json"]).stdout);
    await checkRemote(names.map(s => s.name));
  }

  say("Building");
  for (const args of [["scripts/copy-engine.mjs"], ["node_modules/vite/bin/vite.js", "build"]]) {
    const r = spawnSync(process.execPath, args, { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`Build failed:\n${r.stdout}${r.stderr}`);
  }

  let config = readFileSync(CONFIG, "utf8");
  if (!/"database_id"/.test(config)) {
    say("Database");
    const find = () => JSON.parse(wrangler(["d1", "list", "--json"]).out.match(/\[[\s\S]*\]/)?.[0] ?? "[]").find((d) => d.name === "vesta")?.uuid;
    let id = find();
    if (!id) { wrangler(["d1", "create", "vesta"]); id = find(); }
    if (!id) throw new Error("The database was not created");
    config = config.replace('"database_name": "vesta",', `"database_name": "vesta", "database_id": "${id}",`);
    writeFileSync(CONFIG, config);
  }
  if (!wrangler(["r2", "bucket", "info", "vesta-photos"], { quiet: true }).ok) {
    say("Photo storage");
    // A sign-in that may not look at storage (a build service) can't make it either; the deploy itself says so if it is missing
    if (!wrangler(["r2", "bucket", "create", "vesta-photos"], { quiet: true }).ok) say("Could not check the photo storage; going on");
  }
  wrangler(["d1", "migrations", "apply", "vesta", "--remote"]);

  say("Sending the app to Cloudflare");
  const build = new Date().toISOString();
  const deployed = wrangler([...deploymentArgs(production), "--var", `BUILD:${build}`]).out;
  const url = deployed.match(/https:\/\/vesta\.[\w-]+\.workers\.dev\b/)?.[0];
  if (!url || (production && url !== liveOrigin)) throw new Error("Unexpected Vesta address after deployment");

  const have = wrangler(["secret", "list"]).out;
  const secrets = {};
  // A new password only when the site has none. One that is set and not known here stays: links already sent keep working
  if (!existsSync(PASSWORD) && !have.includes("SITE_KEY")) writeFileSync(PASSWORD, `vesta-${randomBytes(9).toString("base64url").replace(/[-_]/g, "x")}`, { mode: 0o600 });
  const key = existsSync(PASSWORD) ? readFileSync(PASSWORD, "utf8").trim() : undefined;
  if (key && !have.includes("SITE_KEY")) secrets.SITE_KEY = key;
  else say("The password is already set and not kept here; leaving it as it is");
  if (!have.includes("SESSION_SECRET")) secrets.SESSION_SECRET = randomBytes(32).toString("hex");
  const file = ".secrets.tmp.json";
  if (Object.keys(secrets).length) {
    try {
      writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
      wrangler(["secret", "bulk", file]);
    } finally {
      rmSync(file, { force: true });
    }
  }

  say("Checking");
  await verifyLive(build, requestAt(url), 90);
  if (key && !(await withLink(url, key))) throw new Error("The saved link does not unlock the private app");
  if (key) writeFileSync("Link.txt", `${url}/?key=${key}\n`);
  say(`VERIFY: ${url} storefront / and /shop 200, /closet /index.html /api/search /mcp signed out 401${key ? ", private link verified" : ""}`);
  say(key ? "The link to send is in Link.txt" : "The link is the one already sent");
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
}

/** Opens the link the way a browser does: follow the key, keep the cookie. */
async function withLink(url, key) {
  const first = await fetch(`${url}/?key=${encodeURIComponent(key)}`, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (first.status !== 302 || first.headers.get("location") !== "/") return false;
  const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!cookie) return false;
  // Both / and /api/health are public. Only the private HTML proves that the cookie works.
  const r = await fetch(`${url}/index.html`, { headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(8000) });
  return r.status === 200 && (await r.text()).includes('<div id="root">');
}
