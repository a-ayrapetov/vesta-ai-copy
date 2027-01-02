/**
 * Live product search across Shopify stores: photos, prices, sizes, buy links.
 * Uses Shop MCP (https://shopify.dev/docs/agents/shop-mcp). No account and no key.
 * Requests up to two pages. Shop can throttle both HTTP and successful MCP responses.
 */
import { detectAudience, extractColorTerms, isFake, isHate } from "./words";
import { notClothing, originVerdict, type Tradition } from "./origin";
import { KIDS } from "../shared/asked";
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
  /** Accept only a numeric chest size actually named by the seller. */
  jacketSize?: boolean;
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

export function toItem(product: any, currency = "USD", bounds: Pick<ShopQuery, "minPriceCents" | "maxPriceCents" | "sizeOffers" | "requestedSize" | "offerColors" | "requirePricedSize" | "jacketSize"> = {}): CatalogItem | null {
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
  function matchesSize(label: string) {
    if (label.toLowerCase() === wanted) return true;
    if (!bounds.jacketSize || !wanted || !/^\d{2}$/.test(wanted)) return false;
    // Read a literal seller label, never convert XS, a waist, or a regional number.
    const value = label.toLowerCase();
    if (/^(\d{2})\s*(?:in(?:ches)?|")?(?:\s+chest)?$/.exec(value)?.[1] === wanted) return true;
    const parts = value.split(/\s*\|\s*/);
    return parts.every(part => /^(?:us|uk|eu)\s+(?:\d{2}|[xsml]+)$/.test(part)) &&
      parts.filter(part => part.startsWith("us ")).length === 1 && parts.includes("us " + wanted);
  }
  for (const v of product.variants) {
    const options = v?.options;
    const option = size(options);
    if (bounds.jacketSize && (!/^(?:(?:jacket|chest|us|men['’]?s|women['’]?s) )?size$/i.test(plain(option?.name)) ||
        options.some((o: any) => o !== option && /\b(?:size|waist|sleeve|length|chest)\b/i.test(o?.name ?? "")))) continue;
    const label = plain(option?.label);
    const key = sizeKey(label);
    if (bounds.jacketSize && wanted && blocked.has(wanted) && matchesSize(label)) continue;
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
    if (wanted && matchesSize(label) && (!selected || selected.price.amount > amount) &&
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

type CatalogBatch = { items: CatalogItem[]; partial?: boolean };
const cache = new Map<string, { at: number; items: CatalogItem[] }>();
const pending = new Map<string, { at: number; result: Promise<CatalogBatch> }>();
let retryAt = 0;
/** The exact-size lookup is optional. Its throttling must never stop the search itself. */
let sizesRetryAt = 0;
export function clearShopCache() {
  sizesRetryAt = 0;
  originCache.clear();
  cache.clear();
  pending.clear();
  retryAt = 0;
}

interface DirectCatalog {
  forKids: boolean;
  pieces: { offerColors?: OfferColors; accepts: (title: string, listedColor?: string) => boolean }[];
}

export async function searchShops(asked: ShopQuery, direct?: DirectCatalog): Promise<CatalogItem[]> {
  // The store refuses a range that ends below its start; the highest price is the one that matters
  const q = asked.minPriceCents && asked.maxPriceCents && asked.minPriceCents > asked.maxPriceCents ? { ...asked, minPriceCents: undefined } : asked;
  // Direct eligibility is derived from the search text. Never reuse an unfiltered stylist result.
  const key = JSON.stringify(direct ? ["direct", direct.forKids, q] : q);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  const active = pending.get(key);
  if (active && Date.now() - active.at < TIMEOUT_MS) {
    // If the originating request disconnects, its I/O may be canceled by Workers.
    // Give each waiter its own timeout. Only plain item data crosses requests.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return (await Promise.race([active.result, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ShopError("Store search timed out")), TIMEOUT_MS);
      })])).items;
    } finally {
      clearTimeout(timer);
    }
  }
  const result = loadItems(q, direct);
  if (pending.size < 300 || active) pending.set(key, { at: Date.now(), result });
  try {
    const { items, partial } = await result;
    if (partial || pending.get(key)?.result !== result) return items;
    if (cache.size >= 300) cache.clear();
    cache.set(key, { at: Date.now(), items });
    return items;
  } finally {
    if (pending.get(key)?.result === result) pending.delete(key);
  }
}

const sizeOption = (options: any) => Array.isArray(options) ? options.find((o: any) => /size/i.test(o?.name ?? "")) : undefined;

/** A seller can list size M while the search shows only its XXS offer. Ask the store for the
 * exact offer of up to eight such products. The shopper sees a size only with its own price and link. */
type SizeLookups = { left: number; failed: boolean };
async function exactSizes(products: any[], bounds: Pick<ShopQuery, "requestedSize" | "sizeOffers" | "requirePricedSize" | "minPriceCents" | "maxPriceCents">, lookups: SizeLookups): Promise<any[]> {
  const wanted = bounds.requestedSize?.toLowerCase();
  if (!wanted || !(bounds.sizeOffers || bounds.requirePricedSize)) return products;
  const sizeOf = (v: any) => plain(sizeOption(v?.options)?.label).toLowerCase();
  return Promise.all(products.map(async (product) => {
    const option = sizeOption(product?.options);
    const listed = Array.isArray(option?.values) ? option.values.find((v: any) =>
      plain(v?.label).toLowerCase() === wanted && v?.exists !== false && v?.available !== false) : undefined;
    if (!listed || !Array.isArray(product.variants) || product.variants.some((v: any) => sizeOf(v) === wanted)) return product;
    // A lookup that could not be made or failed leaves the answer unknown, not "no such size".
    if (lookups.left <= 0) { lookups.failed = true; return product; }
    lookups.left--;
    const exact = await fetchProduct(String(product.id), String(option.name), plain(listed.label), bounds).catch(() => { lookups.failed = true; return null; });
    // A request can be dropped. Trust only an answer that names the size on the offer itself.
    const offer = Array.isArray(exact?.variants) ? exact.variants.find((v: any) => sizeOf(v) === wanted) : undefined;
    const confirmed = Array.isArray(exact?.selected) && exact.selected.some((o: any) => /size/i.test(o?.name ?? "") && plain(o?.label).toLowerCase() === wanted);
    return offer && confirmed ? { ...product, variants: [...product.variants, offer] } : product;
  }));
}

const originCache = new Map<string, { at: number; found: OriginBatch }>();
/** `matched` counts listings of the tradition before size and price were applied. */
export interface OriginBatch { items: CatalogItem[]; others: Record<string, number>; matched: number }

/** A request that names a tradition. Each product is kept only when the seller's own listing supports it;
 * pieces from another tradition are counted, never shown as matches. */
export async function searchTradition(asked: ShopQuery, tradition: Tradition, extra: string[], audience: Audience, forKids: boolean): Promise<OriginBatch> {
  const key = JSON.stringify([tradition.label, asked, extra, audience, forKids]);
  const hit = originCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.found;
  const pages = await Promise.allSettled([asked.query!, ...extra].map(query => firstPage({ ...asked, query })));
  const base = pages[0];
  if (base.status === "rejected" && pages.every(p => p.status === "rejected")) throw base.reason;
  const seen = new Set<string>(), names = new Set<string>();
  const others: Record<string, number> = {};
  const kept: any[] = [];
  for (const result of pages) {
    if (result.status !== "fulfilled") continue;
    for (const product of result.value.products) {
      const id = String(product?.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const title = plain(product?.title);
      if (!forKids && KIDS.test(title)) continue;
      const verdict = originVerdict(tradition, {
        title, seller: plain(product?.variants?.[0]?.seller?.name), description: plain(product?.description?.plain).slice(0, 1500),
        usp: product?.metadata?.unique_selling_points, features: product?.metadata?.top_features,
      }, forKids);
      if (verdict.kind === "other") others[verdict.label] = (others[verdict.label] ?? 0) + 1;
      if (verdict.kind !== "match") continue;
      const dept = detectAudience(title);
      if (audience !== "any" && dept !== "any" && dept !== audience) continue;
      kept.push(product);
    }
  }
  const items: CatalogItem[] = [];
  const lookups: SizeLookups = { left: 8, failed: false };
  for (const product of await exactSizes(kept, asked, lookups)) {
    const item = toItem(product, "USD", asked);
    if (!item || names.has(item.name.toLowerCase())) continue;
    names.add(item.name.toLowerCase());
    items.push(item);
  }
  const found = { items: items.slice(0, PAGE), others, matched: kept.length };
  if (pages.every(p => p.status === "fulfilled") && !lookups.failed) {
    if (originCache.size >= 100) originCache.clear();
    originCache.set(key, { at: Date.now(), found });
  }
  return found;
}

/** One retry on a passing store fault, as the ordinary search has always done. */
const firstPage = (q: ShopQuery) => fetchPage(q).catch(async (error) => {
  if (!(error instanceof ShopError) || !error.retryable) throw error;
  await new Promise((done) => setTimeout(done, 300 + Math.random() * 300));
  return fetchPage(q);
});

async function loadItems(q: ShopQuery, direct?: DirectCatalog): Promise<CatalogBatch> {
  // Aliases apply only to a confirmed numeric jacket offer. Standard clothing
  // sizes, shoes and waist sizes keep their existing matching rules.
  const jacketSize = q.requirePricedSize && /^\d{2}$/.test(q.requestedSize ?? "") && /\bjackets?\b/i.test(q.query ?? "");
  const bounds = jacketSize ? { ...q, jacketSize: true } : q;
  const first = await fetchPage(q).catch(async (error) => {
    if (!(error instanceof ShopError) || !error.retryable) throw error;
    await new Promise((done) => setTimeout(done, 300 + Math.random() * 300));
    return fetchPage(q);
  });
  const seen = new Set<string>();
  const items: CatalogItem[] = [];
  const pieces = direct?.pieces.length ? direct.pieces : [undefined];
  // Size-only offers can lack a descriptive title. Reject contradictory product
  // names without discarding an otherwise valid seller option with a model name.
  const sizedBoots = direct && !direct.pieces.length && /\bboots?\s+size\b/i.test(q.query ?? "");
  const firstMatch = new Map<number, CatalogItem>();
  function collect(products: { title?: unknown }[]) {
    for (const product of products) {
      // Check the complete title before clipping or deduplicating the display name.
      const title = direct ? plain(product?.title) : "";
      if (direct && !direct.forKids && KIDS.test(title)) continue;
      if (direct && notClothing(title, q.query ?? "")) continue;
      if (sizedBoots && !/\bboots?\b/i.test(title) &&
          /\b(?:sandals?|sneakers?|loafers?|slippers?|flats?|pumps?|socks?|clogs?|flip[ -]?flops?)\b/i.test(title)) continue;
      for (const [index, piece] of pieces.entries()) {
        const item = toItem(product, "USD", piece ? { ...bounds, offerColors: piece.offerColors } : bounds);
        if (!item || (piece && !piece.accepts(title, item.listedColor))) continue;
        const key = item.name.toLowerCase();
        if (seen.has(key)) break;
        seen.add(key);
        if (!firstMatch.has(index)) firstMatch.set(index, item);
        items.push(item);
        break;
      }
    }
  }
  const lookups: SizeLookups = { left: 8, failed: false };
  collect(direct ? await exactSizes(first.products, bounds, lookups) : first.products);
  if (first.cursor && (direct ? firstMatch.size < pieces.length : (q.limit ?? 0) > PAGE)) {
    // Keep a usable first page on throttling. Never cache an outage as no matches.
    const next = fetchPage(q, first.cursor);
    const second = direct && !items.length ? await next : await next.catch(() => null);
    if (second) collect(direct ? await exactSizes(second.products, bounds, lookups) : second.products);
    else if (direct) return { items: items.slice(0, PAGE), partial: true };
  }
  if (!direct) return { items };
  // A page of tees must not push the only matching stockings past the display limit.
  const leads = [...firstMatch.values()];
  // An unanswered size lookup is not a real "no". Do not remember the page as complete.
  return { items: [...leads, ...items.filter(item => !leads.includes(item))].slice(0, PAGE), ...(lookups.failed ? { partial: true } : {}) };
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
  const { products, pagination } = await shopCall("search_catalog", catalog);
  if (!Array.isArray(products)) throw new ShopError("Unexpected catalog reply");
  return { products, cursor: pagination?.has_next_page ? pagination.cursor : undefined };
}

/** The search shows one offer per product. This reads the offer for one exact option, such as a size. */
async function fetchProduct(id: string, name: string, label: string, bounds: Pick<ShopQuery, "minPriceCents" | "maxPriceCents">): Promise<any> {
  if (Date.now() < retryAt || Date.now() < sizesRetryAt) throw new ShopError("Store search temporarily limited");
  // The same price limits as the search. The offer is checked again when it is read.
  const price = bounds.maxPriceCents || bounds.minPriceCents
    ? { price: { ...(bounds.minPriceCents ? { min: bounds.minPriceCents } : {}), ...(bounds.maxPriceCents ? { max: bounds.maxPriceCents } : {}) } } : {};
  const { product } = await shopCall("get_product", {
    id, selected: [{ name, label }], context: { address_country: "US", currency: "USD", language: "en" }, filters: price,
  });
  return product;
}

async function shopCall(tool: "search_catalog" | "get_product", catalog: object): Promise<any> {
  const pause = tool === "search_catalog" ? pauseCatalog : (ms: number): never => {
    sizesRetryAt = Math.max(sizesRetryAt, Date.now() + (ms || 30_000));
    throw new ShopError("Size lookup temporarily limited");
  };
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL,
        "Mcp-Method": "tools/call",
        "Mcp-Name": tool,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: tool,
          arguments: { catalog },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL,
            "io.modelcontextprotocol/clientInfo": { name: "vesta-ai", version: "2.0.0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
      signal: AbortSignal.timeout(tool === "search_catalog" ? TIMEOUT_MS : 4_000),
    });
    const delay = retryDelay(res.headers.get("retry-after"));
    if (!res.ok) {
      if (res.status === 429 || delay) pause(delay);
      throw new ShopError(`HTTP ${res.status}`, res.status === 408 || res.status >= 500);
    }
    const body: any = await res.json();
    const meta = body.result?._meta;
    const detail = meta?.["com.shopify/error"];
    const seconds = detail?.retry_after;
    const wait = Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600 ? seconds * 1000 : 0;
    if (detail?.code === "rate_limited" || meta?.["com.shopify/upstream_status"] === 429 || wait ||
        (delay && (body.error || body.result?.isError))) pause(Math.max(wait, delay));
    if (body.error || body.result?.isError) {
      // Older Shop responses can report temporary failures only in text.
      // Do not log arbitrary upstream messages, which may echo a shopper's query.
      if (!detail?.code) {
        const message = String(body.error?.message ?? body.result?.content?.[0]?.text ?? "");
        if (/\brate[-_ ]limited\b|\bHTTP 429\b/i.test(message)) {
          const after = Number(/retry after (\d+)\s*s/i.exec(message)?.[1]);
          pause(after >= 1 && after <= 3600 ? after * 1000 : 0);
        }
        if (/\b(?:busy|temporarily unavailable|upstream timeout)\b/i.test(message)) {
          console.error("Shopify Catalog is busy");
          throw new ShopError("Store search temporarily unavailable", true);
        }
      }
      throw new ShopError("Catalog rejected search", detail?.code === "upstream_unavailable");
    }
    return body.result?.structuredContent ?? {};
  } catch (error) {
    if (error instanceof ShopError) throw error;
    throw new ShopError("Store search connection failed", true);
  }
}
