/**
 * Makes this copy yours: npm run own, then npx wrangler login and npm run deploy.
 * The code points at the database of the site it came from. This forgets it; the first deploy makes a new one, a photo storage
 * and a password in your own Cloudflare account.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
if (existsSync(".site-key")) { console.error("FAILED: .site-key is here, so this is the computer of a running site. Nothing changed."); process.exit(1); }
const config = readFileSync("wrangler.jsonc", "utf8");
const own = config.replace(/\s*"database_id":\s*"[^"]*",/, "");
if (own === config) console.log("This copy has no database yet; nothing to change.");
else { writeFileSync("wrangler.jsonc", own); console.log("VERIFY: this copy is yours now. Next: npx wrangler login, then npm run deploy"); }
