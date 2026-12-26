/**
 * Vesta on this computer without any account: npm run dev:free, then http://localhost:8787/?key=test
 * Real stores, real items, local database. No AI: worker/rules.ts answers, in English, and trying on is off.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const wrangler = (args, options = {}) => spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, ...options });
const CONFIG = "wrangler.local.jsonc"; // git ignores it
const config = readFileSync("wrangler.jsonc", "utf8");
const without = config.replace(/^\s*"ai":\s*\{[^}]*\},?\s*$/m, "");
if (without === config) { console.error('FAILED: no "ai" line found in wrangler.jsonc'); process.exit(1); }
writeFileSync(CONFIG, without);
if (!existsSync(".dev.vars")) writeFileSync(".dev.vars", "SITE_KEY=test\nSESSION_SECRET=test\n");
if (wrangler(["d1", "migrations", "apply", "vesta", "--local", "-c", CONFIG], { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } }).status !== 0) process.exit(1);
console.log("\nOpen http://localhost:8787/?key=test (the key is in .dev.vars)\n");
process.exit(wrangler(["dev", "-c", CONFIG]).status ?? 1);
