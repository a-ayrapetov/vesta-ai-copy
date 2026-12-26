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

const say = (m) => console.log(`${new Date().toTimeString().slice(0, 8)} ${m}`);
const CONFIG = "wrangler.jsonc";
const PASSWORD = ".site-key"; // this computer only; git ignores it

function wrangler(args, { input, quiet } = {}) {
  const r = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], { encoding: "utf8", input, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  const out = `${r.stdout}\n${r.stderr}`;
  if (r.status !== 0 && !quiet) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${out.slice(-1500)}`);
  return { ok: r.status === 0, out };
}

try {
  // A build service signs in with a token of its own
  if (!process.env.CLOUDFLARE_API_TOKEN && !/logged in/i.test(wrangler(["whoami"], { quiet: true }).out)) throw new Error("Not signed in to Cloudflare. Run: npx wrangler login");

  // A copy of the code in somebody else's account would go live without a database that exists there
  const points = readFileSync(CONFIG, "utf8").match(/"database_id":\s*"([^"]+)"/)?.[1];
  const mine = points && wrangler(["d1", "list", "--json"], { quiet: true }); // a build service may not be allowed to look; then it goes on
  if (mine?.ok && !mine.out.includes(points)) throw new Error("This copy points at a database that is not in your Cloudflare account. To put up your own Vesta: npm run own, then npm run deploy");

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
  const deployed = wrangler(["deploy", "--var", `BUILD:${build}`]).out;
  const url = deployed.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0];
  if (!url) throw new Error(`Deployed, but no address came back:\n${deployed.slice(-800)}`);

  const have = wrangler(["secret", "list"]).out;
  const secrets = {};
  // A new password only when the site has none. One that is set and not known here stays: links already sent keep working
  if (!existsSync(PASSWORD) && !have.includes("SITE_KEY")) writeFileSync(PASSWORD, `vesta-${randomBytes(9).toString("base64url").replace(/[-_]/g, "x")}`, { mode: 0o600 });
  const key = existsSync(PASSWORD) ? readFileSync(PASSWORD, "utf8").trim() : undefined;
  if (key) secrets.SITE_KEY = key;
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
  // The old version keeps answering for up to half a minute; ten answers in a row from the new one is new enough
  let row = 0, last = "";
  for (let i = 0; i < 90 && row < 10; i++) {
    const health = await fetch(`${url}/api/health`).then(async (r) => ({ status: r.status, build: (await r.json()).build })).catch((e) => ({ status: 0, build: e.message }));
    last = `${health.status} ${health.build}`;
    row = health.status === 200 && health.build === build ? row + 1 : 0;
    if (!row) await new Promise((r) => setTimeout(r, 1500));
  }
  const shut = (await fetch(url, { redirect: "manual" })).status;
  if (shut !== 401) throw new Error(`The address answered ${shut} without the password; it must be 401`);
  if (row < 10) throw new Error(`The new version did not come up; the address answers ${last}`);
  const opens = key ? (await withLink(url, key)).status : undefined;
  if (key && opens !== 200) throw new Error(`The link does not open the site: ${opens}`);
  if (key) writeFileSync("Link.txt", `${url}/?key=${key}\n`);
  say(`VERIFY: ${url} new version live${key ? `, with the link: ${opens}` : ""}, without it: ${shut}`);
  say(key ? "The link to send is in Link.txt" : "The link is the one already sent");
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
}

/** Opens the link the way a browser does: follow the key, keep the cookie. */
async function withLink(url, key) {
  const first = await fetch(`${url}/?key=${encodeURIComponent(key)}`, { redirect: "manual" });
  if (first.status !== 302) return { status: first.status };
  const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const r = await fetch(`${url}/api/health`, { headers: { cookie } });
  return { status: r.status, build: (await r.json()).build };
}
