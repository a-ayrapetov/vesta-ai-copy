/**
 * Products people ask for by name or nickname, for the stylist that works without
 * an AI key. "Doc's" is a shoe brand, so it is one search for shoes, not a search
 * for a shirt, a jacket and pants with "doc's" in front.
 *
 * With a Claude key this list is not used: Claude knows far more names (searchPlan.ts).
 */
import type { GarmentCategory } from "./fashionIntent";

export interface NamedProduct {
  test: RegExp;
  /** What stores call it. */
  brand: string;
  /** Added when the shopper did not name a garment, for brands that sell several. */
  noun?: string;
  category: GarmentCategory;
  /** Said when the model number asked for was not found. */
  models?: string;
}

// EDIT: add names here. Misspellings are part of the pattern.
const NAMED: NamedProduct[] = [
  { test: /\b(?:dr\.?|doc'?s?|doctor)\s*mart[aei]n'?s?\b|\bmart[ei]ns\b|\bdoc'?s\b|\bdoc(?=\s+\d{4})/gi, brand: "dr martens", category: "shoes", models: "Their classics are 1460 (8-eye boot), 1461 (low shoe) and 2976 (Chelsea boot)." },
  { test: /\bconverse(?:\s+all\s*stars?)?\b|\bchuck'?s?(?:\s+taylors?)?\b/gi, brand: "converse chuck taylor", category: "shoes" },
  { test: /\b(?:air\s+)?jordans?\b/gi, brand: "air jordan", noun: "sneakers", category: "shoes" },
  { test: /\b(?:nike\s+)?air\s*force\s*(?:1s?|ones?)\b|\baf1s?\b/gi, brand: "nike air force 1", category: "shoes" },
  { test: /\b(?:nike\s+)?air\s*max\b/gi, brand: "nike air max", category: "shoes" },
  { test: /\b(?:nike\s+)?dunks\b/gi, brand: "nike dunk", category: "shoes" },
  { test: /\btimberlands?\b|\btimbs\b/gi, brand: "timberland", noun: "boots", category: "shoes" },
  { test: /\bbirkenstocks?\b|\bbirks\b/gi, brand: "birkenstock", category: "shoes" },
  { test: /\bnew\s+balances?\b/gi, brand: "new balance", noun: "sneakers", category: "shoes" },
  { test: /\b(?:adidas\s+)?sambas?\b/gi, brand: "adidas samba", category: "shoes" },
  { test: /\bnew\s*rocks?\b/gi, brand: "new rock", noun: "boots", category: "shoes" },
  { test: /\buggs?\b/gi, brand: "ugg", noun: "boots", category: "shoes" },
  { test: /\bcrocs?\b/gi, brand: "crocs", category: "shoes" },
  { test: /\bvans\b/gi, brand: "vans", noun: "sneakers", category: "shoes" },
  { test: /\blevi'?s?\b/gi, brand: "levi's", noun: "jeans", category: "bottom" },
  { test: /\bwranglers?\b/gi, brand: "wrangler", noun: "jeans", category: "bottom" },
  { test: /\bray[\s-]*bans?\b/gi, brand: "ray-ban", noun: "sunglasses", category: "accessory" },
];

/** The first named product in the text, and the text with the store's name for it. */
export function readNamedProduct(text: string, namesGarment: boolean): { text: string; named?: NamedProduct } {
  const plain = text.replace(/’/g, "'").replace(/\b(\d{3,4})'s\b/g, "$1");
  for (const named of NAMED) {
    const next = plain.replace(named.test, ` ${named.brand}${!namesGarment && named.noun ? ` ${named.noun}` : ""} `);
    if (next !== plain) return { text: next, named };
  }
  return { text: plain };
}
