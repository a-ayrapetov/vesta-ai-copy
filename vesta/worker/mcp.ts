/**
 * Vesta as an MCP server at /mcp, so Claude and other assistants can use the
 * stylist and the store search. Read-only: it finds clothes, it never buys.
 * Each request gets its own server; nothing is remembered between calls.
 */
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { bodyMeasurementsSchema, classifyShape, heightBandFor, SHAPE_LABELS, SHAPE_SUMMARIES } from "../shared/bodyProfile";
import type { Item, Rail } from "../shared/types";
import type { Env } from "./env";
import { fitGuidelines } from "./fit";
import { railsForFit } from "./rules";
import { searchShops } from "./shop";
import { answer } from "./stylist";

const audience = z.enum(["feminine", "masculine", "any"]).default("any").describe("Whose clothes: feminine, masculine or any");
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const line = (item: Item) =>
  `- [${item.name}](${item.url}): $${((item.priceCents ?? 0) / 100).toFixed(2)} at ${item.store}${item.sizes.length ? `. Sizes: ${item.sizes.slice(0, 8).join(", ")}` : ""}${item.fitNote ? `. ${item.fitNote}` : ""}`;
const rails = (list: Rail[]) => list.map((rail) => `## ${rail.label}\n${rail.items.map(line).join("\n")}`).join("\n\n");
const text = (value: string) => ({ content: [{ type: "text" as const, text: value.slice(0, 25_000) }] });

export function mcp(env: Env, useAi: () => Promise<boolean>) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "vesta-mcp-server", version: "2.0.0" });

    server.registerTool(
      "vesta_search_clothes",
      {
        title: "Search clothes in stores",
        description: `Search live online stores for one kind of item. Returns names, prices, stores, sizes and buy links.

Use it when you already know what to look for:
  - "brown Dr. Martens 1460" -> query="dr martens 1460 brown"
  - "a wool coat under $200 for a woman" -> query="wool coat", audience="feminine", max_price_usd=200
For a whole outfit, a style or an occasion use vesta_style_me instead.`,
        inputSchema: z.strictObject({
          query: z.string().trim().min(2).max(90).describe("What to type into a store's search box"),
          audience,
          max_price_usd: z.number().positive().max(100_000).optional().describe("Highest price for one item, in US dollars"),
          limit: z.number().int().min(1).max(20).default(10).describe("How many items to return"),
        }),
        annotations: readOnly,
      },
      async ({ query, audience, max_price_usd, limit }) => {
        const items = await searchShops({ query, audience, maxPriceCents: max_price_usd ? Math.round(max_price_usd * 100) : undefined, limit });
        return text(items.length ? items.slice(0, limit).map(line).join("\n") : `Nothing found for "${query}". Try fewer or plainer words, or a higher price.`);
      },
    );

    server.registerTool(
      "vesta_style_me",
      {
        title: "Put an outfit together",
        description: `Ask Vesta's stylist for a look. She works out what to wear, searches live stores and returns the pieces by garment with buy links and one line of advice.

Use it for a style, band, era, occasion or place:
  - "something the Ramones would wear, for a guy"
  - "a January wedding, under $150 a piece"
For one known item use vesta_search_clothes; it is faster.`,
        inputSchema: z.strictObject({
          request: z.string().trim().min(3).max(1000).describe("What the person wants, in their own words"),
          audience,
        }),
        annotations: readOnly,
      },
      async ({ request, audience }) => {
        const look = await answer(env, { message: request, past: [], closet: [], used: new Set(), audience, useAi: await useAi() });
        return text([look.reply, rails(look.rails)].filter(Boolean).join("\n\n"));
      },
    );

    server.registerTool(
      "vesta_clothes_for_body",
      {
        title: "Clothes cut for a body",
        description: `Works out body shape from bust or chest, waist and hips, explains which cuts suit it, and returns store items in those cuts.

Example: "I'm 170 cm, 92-74-102, women's" -> height_cm=170, bust_cm=92, waist_cm=74, hips_cm=102, audience="feminine". Centimetres only; multiply inches by 2.54.`,
        inputSchema: z.strictObject({
          bust_cm: z.number().min(30).max(250).describe("Bust or chest, around the fullest part"),
          waist_cm: z.number().min(30).max(250).describe("Waist, around the narrowest part"),
          hips_cm: z.number().min(30).max(250).describe("Hips, around the fullest part"),
          height_cm: z.number().min(120).max(230).optional().describe("Height; adds petite or tall advice"),
          audience,
        }),
        annotations: readOnly,
      },
      async ({ bust_cm, waist_cm, hips_cm, height_cm, audience }) => {
        const shape = classifyShape(bodyMeasurementsSchema.parse({ bust: bust_cm, waist: waist_cm, hips: hips_cm }))!;
        const fit = { shape, heightBand: heightBandFor(height_cm, audience) };
        return text([`# ${SHAPE_LABELS[shape]}\n${SHAPE_SUMMARIES[shape]}`, fitGuidelines(fit).map((g) => `- ${g}`).join("\n"), rails(await railsForFit(fit, audience))].join("\n\n"));
      },
    );

    return server;
  });
}
