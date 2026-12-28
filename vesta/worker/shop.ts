/**
 * Live product search across Shopify stores: photos, prices, sizes, buy links.
 * Uses Shop MCP (https://shopify.dev/docs/agents/shop-mcp). No account and no key.
 * Requests up to two pages. Shop can throttle both HTTP and successful MCP responses.
 */
import { extractColorTerms, isFake, isHate } from "./words";
import { listedColor, sellerId, variantId } from "../shared/offer";
import type { Item } from "../shared/types";
import type { Audience } from "./words";

const ENDPOINT = "https://mcp.shop.com/";
const PROTOCOL = "2026-07-28";
const TIMEOUT_MS = 8_000;
const PAGE = 10;
const CACHE_MS = 10 * 60_000;

export interface OfferColors { required: string[]; excluded: string[] }

export interface ShopQuery {
  /** Attached to the shopper's piece, independent of the planner's search wording. */
  offerColors?: OfferColors;
  query?: string;
  /** A store item's gid: finds things that look like it. */
  likeId?: string;
  audience?: Audience;
  minPriceCents?: number;
  maxPriceCents?: number;
  /** Only the shop screen filters sizes after the search. */
  sizeOffers?: boolean;
  /** One explicitly requested label. Never guess a conversion between sizing systems. */
  requestedSize?: string;
  /** A corrected size needs a new priced link, not the product's original offer. */
  requirePricedSize?: boolean;
  /** More than ten reads a second page. */
  limit?: number;
}

/** The store search did not answer; the shopper is told instead of being shown filler. */
export class ShopError extends Error {
  constructor(message: string, readonly retryable = false) { super(message); }
}

const plain = (html: unknown) =>
  String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

function httpsUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

type SizeOffer = Pick<Item, "url" | "store" | "image" | "variantId" | "sellerId" | "listedColor"> & { size: string; priceCents: number };
type CatalogItem = Item & { sizeOffers?: SizeOffer[]; featuredSize?: string | null };

function identity(variant: any) {
  const color = plain(colorOption(variant.options)?.label);
  return {
    ...(color ? { listedColor: color } : {}),
    variantId: variant.id ? variantId.safeParse(variant.id).data : undefined,
    sellerId: variant.seller?.id ? sellerId.safeParse(variant.seller.id).data : undefined,
  };
}

function colorOption(options: any) {
  return Array.isArray(options) ? options.find(o => /^colou?r(?:way)?$/i.test(plain(o?.name))) : undefined;
}

function matchesColor(label: string, colors: OfferColors) {
  const actual = extractColorTerms(label.replace(/\bgrey\b/gi, "gray"));
  return actual.length > 0 && !colors.excluded.some(c => actual.includes(c)) &&
    (!colors.required.length || colors.required.some(c => actual.includes(c)));
}

export function toItem(product: any, currency = "USD", bounds: Pick<ShopQuery, "minPriceCents" | "maxPriceCents" | "sizeOffers" | "requestedSize" | "offerColors" | "requirePricedSize"> = {}): CatalogItem | null {
  if (!Array.isArray(product?.variants)) return null;
  const size = (options: any) => Array.isArray(options) ? options.find(o => /size/i.test(o?.name ?? "")) : undefined;
  const sizes = size(product.options)?.values;
  const name = plain(product.title);
  if (!name || isHate(String(product.title)) || isHate(name)) return null;
  const colors = bounds.offerColors;
  const hasColors = Boolean(colorOption(product.options)) || product.variants.some((v: any) => colorOption(v?.options));
  const checkColor = colors && (colors.required.length > 0 || colors.excluded.length > 0) && hasColors;
  const sizeKey = (label: string) => bounds.sizeOffers || bounds.requirePricedSize ? label.toLowerCase() : label;
  // Search often sends only the featured variant. Keep unreported sizes unless explicitly ruled out.
  const labels = new Set<string>(), blocked = new Set<string>();
  for (const option of Array.isArray(sizes) ? sizes : []) {
    const label = plain(option?.label);
    if (!label) continue;
    labels.add(label);
    if (option.exists === false || option.available === false) blocked.add(sizeKey(label));
  }
  const offers = new Map<string, boolean>();
  const bySize = new Map<string, SizeOffer>();
  const pictures = (media: any) => (Array.isArray(media) ? media : [])
    .filter((m: any) => (m?.type ?? "image") === "image")
    .map((m: any) => httpsUrl(m?.url))
    .filter((u): u is string => Boolean(u));
  // The product gallery can repeat any variant's photos, even for sold-out or
  // over-budget offers. Only unassigned photos are common to the whole product.
  const photos = new Map<unknown, string[]>();
  for (const v of product.variants) photos.set(v, pictures(v?.media));
  const assigned = new Set([...photos.values()].flat());
  // Even without a color preference, a shared gallery cannot establish the selected option.
  const gallery = hasColors ? [] : pictures(product.media).filter(url => !assigned.has(url));
  let variant, selected;
  const wanted = bounds.requestedSize?.toLowerCase();
  for (const v of product.variants) {
    const label = plain(size(v?.options)?.label);
    const key = sizeKey(label);
    const amount = v?.price?.amount;
    const image = photos.get(v)?.[0] ?? gallery[0];
    const color = plain(colorOption(v?.options)?.label);
    const eligible = (!color || (listedColor.safeParse(color).success && !isHate(color) && !isHate(name + " " + color))) &&
      (!checkColor || matchesColor(color, colors)) &&
      !!image && v?.availability?.available !== false && v?.price?.currency === currency &&
      Number.isInteger(amount) && amount > 0 && amount >= (bounds.minPriceCents ?? 0) && amount <= (bounds.maxPriceCents ?? Infinity) &&
      !blocked.has(key) && !!httpsUrl(v.url);
    if (label) {
      labels.add(label);
      offers.set(label, eligible || offers.get(label) === true);
    }
    if (!eligible) continue;
    variant ??= v;
    if (wanted && label.toLowerCase() === wanted && (!selected || selected.price.amount > amount) &&
        !isFake(String(product.title), amount)) {
      selected = v;
    }
    // Product option labels alone do not tell us a size's price, image or buy link.
    if (bounds.sizeOffers && label && label.length <= 60) {
      // A later seller can meet the shopper's ceiling even when the featured offer cannot.
      const previous = bySize.get(key);
      // Keep a place for the requested offer even when a long size run lists it last.
      const limit = wanted && !selected ? 19 : 20;
      if (previous ? previous.priceCents <= amount : bySize.size >= limit) continue;
      if (!isFake(String(product.title), amount)) bySize.set(key, {
        ...identity(v), size: label, url: httpsUrl(v.url)!, priceCents: amount, store: plain(v.seller?.name), image,
      });
    }
  }
  // The storefront needs a priced offer. In styling, a listed size without a
  // variant is still useful evidence, as long as it was not explicitly ruled out.
  if (wanted) {
    const unpriced = [...labels].some(label => label.toLowerCase() === wanted && !blocked.has(sizeKey(label)) && !offers.has(label));
    if (checkColor || bounds.sizeOffers || bounds.requirePricedSize || (labels.size && !unpriced)) variant = selected;
  }
  if (!variant) return null;
  const images = [...(photos.get(variant) ?? []), ...gallery];
  const price = variant.price;
  const listedSize = selected === variant ? plain(size(variant.options)?.label) : "";
  if (isFake(String(product.title), price.amount)) return null;
  const rating = product.rating ?? variant.rating;
  const availableSizes = [...labels].filter(label => !blocked.has(sizeKey(label)) &&
    (checkColor ? offers.get(label) === true : offers.get(label) !== false)).slice(0, 20);
  const chosenSize = listedSize && listedSize.length <= 60 ? { listedSize, sizes: [listedSize] } : { sizes: availableSizes };
  return {
    id: `shop-${String(product.id).split("/").pop()}`,
    gid: String(product.id),
    name: name.length > 110 ? name.slice(0, 107) + "..." : name,
    image: images[0],
    images: Array.from(new Set(images)).slice(0, 5),
    url: httpsUrl(variant.url)!,
    store: plain(variant.seller?.name),
    priceCents: price.amount,
    currency: price.currency,
    ...identity(variant),
    ...(bounds.sizeOffers
      ? { featuredSize: plain(size(variant.options)?.label) || null,
          sizes: [...bySize.values()].map(o => o.size), sizeOffers: [...bySize.values()] }
      : chosenSize),
    ...(rating?.count > 0 ? { rating: { value: Math.round(rating.value * 10) / 10, count: rating.count } } : {}),
    about: plain(product.description?.plain).slice(0, 400),
  };
}

const cache = new Map<string, { at: number; items: Item[] }>();
const pending = new Map<string, { at: number; result: Promise<Item[]> }>();
let retryAt = 0;
export function clearShopCache() {
  cache.clear();
  pending.clear();
  retryAt = 0;
}

export async function searchShops(asked: ShopQuery): Promise<CatalogItem[]> {
  // The store refuses a range that ends below its start; the highest price is the one that matters
  const q = asked.minPriceCents && asked.maxPriceCents && asked.minPriceCents > asked.maxPriceCents ? { ...asked, minPriceCents: undefined } : asked;
  const key = JSON.stringify(q);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  const active = pending.get(key);
  if (active && Date.now() - active.at < TIMEOUT_MS) {
    // If the originating request disconnects, its I/O may be canceled by Workers.
    // Give each waiter its own timeout. Only plain item data crosses requests.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([active.result, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ShopError("Store search timed out")), TIMEOUT_MS);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  const result = loadItems(q);
  if (pending.size < 300 || active) pending.set(key, { at: Date.now(), result });
  try {
    const items = await result;
    if (pending.get(key)?.result !== result) return items;
    if (cache.size >= 300) cache.clear();
    cache.set(key, { at: Date.now(), items });
    return items;
  } finally {
    if (pending.get(key)?.result === result) pending.delete(key);
  }
}

async function loadItems(q: ShopQuery): Promise<Item[]> {
  const first = await fetchPage(q).catch(async (error) => {
    if (!(error instanceof ShopError) || !error.retryable) throw error;
    await new Promise((done) => setTimeout(done, 300 + Math.random() * 300));
    return fetchPage(q);
  });
  let products = first.products;
  if ((q.limit ?? 0) > PAGE && first.cursor) {
    // A failed second page is not worth losing the first one
    const second = await fetchPage(q, first.cursor).catch(() => null);
    if (second) products = [...products, ...second.products];
  }
  const seen = new Set<string>();
  const items = products.map((p) => toItem(p, "USD", q)).filter((item): item is Item => {
    if (!item || seen.has(item.name.toLowerCase())) return false;
    seen.add(item.name.toLowerCase());
    return true;
  });
  return items;
}

function retryDelay(header: string | null): number {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number.isSafeInteger(Number(header)) ? Number(header) * 1000 : 0;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

// https://shop.dev/docs/errors. Don't tie up the shopper's request during a long pause.
// Later searches in this isolate can still use cached items while Shop recovers.
function pauseCatalog(ms: number): never {
  retryAt = Math.max(retryAt, Date.now() + (ms || 30_000));
  throw new ShopError("Store search temporarily limited");
}

async function fetchPage(q: ShopQuery, cursor?: string): Promise<{ products: any[]; cursor?: string }> {
  if (Date.now() < retryAt) throw new ShopError("Store search temporarily limited");
  const filters: Record<string, unknown> = {};
  if (q.audience === "masculine") filters.attributes = [{ name: "Target gender", values: ["Male", "Unisex"] }];
  if (q.audience === "feminine") filters.attributes = [{ name: "Target gender", values: ["Female", "Unisex"] }];
  if (q.maxPriceCents || q.minPriceCents) {
    filters.price = { ...(q.minPriceCents ? { min: q.minPriceCents } : {}), ...(q.maxPriceCents ? { max: q.maxPriceCents } : {}) };
  }
  const like = q.likeId ? [{ id: q.likeId }] : undefined;
  const catalog = {
    ...(q.query ? { query: q.query } : {}),
    ...(like ? { like } : {}),
    context: { address_country: "US", currency: "USD", language: "en" },
    filters,
    pagination: { limit: PAGE, ...(cursor ? { cursor } : {}) },
  };
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL,
        "Mcp-Method": "tools/call",
        "Mcp-Name": "search_catalog",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "search_catalog",
          arguments: { catalog },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL,
            "io.modelcontextprotocol/clientInfo": { name: "vesta-ai", version: "2.0.0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const delay = retryDelay(res.headers.get("retry-after"));
    if (!res.ok) {
      if (res.status === 429 || delay) pauseCatalog(delay);
      throw new ShopError(`HTTP ${res.status}`, res.status === 408 || res.status >= 500);
    }
    const body: any = await res.json();
    const meta = body.result?._meta;
    const detail = meta?.["com.shopify/error"];
    const seconds = detail?.retry_after;
    const wait = Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600 ? seconds * 1000 : 0;
    if (detail?.code === "rate_limited" || meta?.["com.shopify/upstream_status"] === 429 || wait ||
        (delay && (body.error || body.result?.isError))) pauseCatalog(Math.max(wait, delay));
    if (body.error || body.result?.isError) {
      // Older Shop responses can report temporary failures only in text.
      // Do not log arbitrary upstream messages, which may echo a shopper's query.
      if (!detail?.code) {
        const message = String(body.error?.message ?? body.result?.content?.[0]?.text ?? "");
        if (/\brate[-_ ]limited\b|\bHTTP 429\b/i.test(message)) {
          const after = Number(/retry after (\d+)\s*s/i.exec(message)?.[1]);
          pauseCatalog(after >= 1 && after <= 3600 ? after * 1000 : 0);
        }
        if (/\b(?:busy|temporarily unavailable|upstream timeout)\b/i.test(message)) {
          console.error("Shopify Catalog is busy");
          throw new ShopError("Store search temporarily unavailable", true);
        }
      }
      throw new ShopError("Catalog rejected search", detail?.code === "upstream_unavailable");
    }
    const { products, pagination } = body.result?.structuredContent ?? {};
    if (!Array.isArray(products)) throw new ShopError("Unexpected catalog reply");
    return { products, cursor: pagination?.has_next_page ? pagination.cursor : undefined };
  } catch (error) {
    if (error instanceof ShopError) throw error;
    throw new ShopError("Store search connection failed", true);
  }
}
