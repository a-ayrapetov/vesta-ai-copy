/**
 * Plays 200 shopper conversations against a running Vesta and scores every answer.
 *   npm run shoppers -- [--link=file] [--only=budget,more] [--ids=brand-01] [--at-once=4] [--out=results.json]
 * The link comes from Link.txt (written by npm run deploy). A full run costs about $1 of AI.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTurn, report, type Card, type ShopperSet, type TurnResult } from "./checks.ts";

const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const here = dirname(fileURLToPath(import.meta.url));
const link = readFileSync(flag("link") ?? "Link.txt", "utf8").trim();
const site = new URL(link).origin;
const set: ShopperSet = JSON.parse(readFileSync(join(here, "shopper-messages.json"), "utf8"));
const only = flag("only")?.split(","), ids = flag("ids")?.split(",");
const conversations = set.conversations.filter((c) => (!only || only.includes(c.category)) && (!ids || ids.includes(c.id)));

async function play(c: (typeof conversations)[number]): Promise<TurnResult[]> {
  const first = await fetch(link, { redirect: "manual" });
  let jar = first.headers.getSetCookie().map((x) => x.split(";")[0]);
  let chatId: string | undefined, previous: Card[] | null = null;
  const results: TurnResult[] = [];
  for (const [i, turn] of c.turns.entries()) {
    const base = { id: c.id, category: c.category, turn: i + 1, user: turn.user };
    const started = Date.now();
    try {
      const r = await fetch(`${site}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: jar.join("; ") },
        body: JSON.stringify({ message: turn.user, chatId }),
        signal: AbortSignal.timeout(60_000),
      });
      for (const x of r.headers.getSetCookie()) jar = [...jar.filter((j) => j.split("=")[0] !== x.split("=")[0]), x.split(";")[0]];
      const d: any = await r.json();
      if (!r.ok) throw new Error(`${r.status} ${d?.error ?? ""}`);
      chatId = d.chatId;
      const cards: Card[] = d.rails.flatMap((rail: any) => rail.items).map((x: any) => ({ name: x.name, merchant: x.merchant, priceCents: x.priceCents, currency: x.currency }));
      const checks = checkTurn(turn.expect, { text: d.reply, cards }, previous, set);
      const passed = checks.filter((k) => k.ok).length;
      results.push({ ...base, ok: passed === checks.length, score: checks.length ? passed / checks.length : 1, checks, reply: `[${d.by}] ${d.reply}`, cards, ms: Date.now() - started });
      previous = cards;
    } catch (error) {
      results.push({ ...base, ok: false, score: 0, checks: [{ name: "reply", ok: false, detail: String(error) }], error: String(error), ms: Date.now() - started });
      break;
    }
  }
  return results;
}

const results: TurnResult[] = [];
const waiting = [...conversations];
await Promise.all(Array.from({ length: Number(flag("at-once")) || 4 }, async () => {
  for (let c = waiting.shift(); c; c = waiting.shift()) {
    results.push(...(await play(c)));
    if (results.length % 20 < 2) console.log(`${results.length} answers, ${waiting.length} conversations left`);
  }
}));
const times = results.map((r) => r.ms ?? 0).sort((a, b) => a - b);
console.log(report(results, conversations));
console.log(`\nAnswer time: half within ${(times[times.length >> 1] / 1000).toFixed(1)} s, nine in ten within ${(times[Math.floor(times.length * 0.9)] / 1000).toFixed(1)} s. Without AI: ${results.filter((r) => r.reply?.startsWith("[rules]")).length} of ${results.length}`);
const out = flag("out");
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
console.log("RUN DONE");
