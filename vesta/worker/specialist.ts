import type { Item } from "../shared/types";
import { shirts, specialistPhoto } from "../shared/specialist";
export { shirts };
type Listing = typeof shirts[number];

// Parse the main product only. Related products are also marked up as offers.
export function specialistItem(source: Listing, page: string, size?: string): Item | undefined {
  const body = page.split(/<div itemscope itemtype="https?:\/\/schema.org\/Product">/i)[1];
  if (!body || !body.includes('name="product_data[' + source.key + '][product_id]" value="' + source.key + '"')) return;
  const image = /<img itemprop="image"[^>]*src="([^"]+)"/i.exec(body)?.[1];
  const offer = body.split('itemprop="offers">')[1]?.slice(0,700);
  if (image !== source.image || !offer || !/itemprop="availability" href="https?:\/\/schema.org\/InStock"/.test(offer)
    || !offer.includes('itemprop="priceCurrency" content="USD"')) return;
  const price = /id="sec_discounted_price_(\d+)"[^>]*itemprop="price" content="(\d{1,4}\.\d{2})"/.exec(offer);
  if (!price || price[1] !== source.key || !Number(price[2])) return;
  const selects = [...body.matchAll(/<select name="product_data\[(\d+)\]\[product_options\]\[(\d+)\]"[^>]*>([\s\S]*?)<\/select>/gi)]
    .filter(m => m[1] === source.key);
  if (selects.length !== 1) return;
  const sizes = new Map<string,{ key:string; cents:number }>();
  for (const opt of selects[0][3].matchAll(/<option value="(\d+)"\s*>([\s\S]*?)<\/option>/gi)) {
    const parsed = /^(XS|S|M|L|X{1,4}L|[2-6]XL)(?:\s*\(\+\$(\d{1,3}\.\d{2})\))?$/.exec(opt[2].replace(/<[^>]+>/g,"").trim());
    if (parsed) sizes.set(parsed[1], {key:opt[1], cents:Math.round(Number(price[2])*100)+Math.round(Number(parsed[2] ?? 0)*100)});
  }
  const label = size?.toUpperCase();
  const picked = label ? sizes.get(label) : undefined;
  if (!sizes.size || (label && !picked)) return;
  const priceCents = picked?.cents ?? Math.min(...[...sizes.values()].map(v => v.cents));
  return {id:"shop-rc-"+source.key, sellerId:"rusclothing", name:source.name, store:"RusClothing", image, images:[image],
    url:source.url, currency:"USD", priceCents, listedColor:source.color, sizes:label ? [label] : [...sizes.keys()],
    ...(picked ? {listedSize:label,variantId:source.key+"-"+picked.key} : {}),
    about: "Traditional Russian shirt. " + (label ? "Select " + label + " at the store to check current stock." :
      "Starting price. The price depends on the size you choose at the store.") };
}

export async function readListing(source: Listing, size?: string) {
  try {
    const res = await fetch(source.url,{redirect:"manual", signal:AbortSignal.timeout(5000),headers:{accept:"text/html"}});
    if (!res.ok || !res.headers.get("content-type")?.includes("text/html") || Number(res.headers.get("content-length")) > 400_000) {
      await res.body?.cancel();
      return;
    }
    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let html = "", bytes = 0;
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 400_000) { await reader.cancel(); return; }
      html += decoder.decode(value, {stream:true});
    }
    return specialistItem(source, html + decoder.decode(), size);
  } catch { return; }
}

export async function currentListing(g: {name:string; image:string; listedColor?:string; selection?: {
  id:string; priceCents:number; listedSize?:string; variantId?:string; url:string
}}) {
  const source = specialistPhoto(g.image);
  if (!source) return !g.selection;
  const s = g.selection;
  if (!s || source.url !== s.url || source.name !== g.name || source.color !== g.listedColor) return false;
  const item = await readListing(source, s.listedSize);
  return !!item && s.id === item.id && s.priceCents === item.priceCents && s.variantId === item.variantId;
}

// Pair the garment-only frame with the reviewed image contents. The original,
// uncropped listing remains the evidence for every product comparison.
const media: Record<string, { digest:string; collar:number }> = {
  "1000": {digest:"05a09ab3f29b5f156ecd3e9413dc0e107fa05d460b83f269ce253a5c9734b99a",collar:0},
  "1039": {digest:"97a0bd6fb79533ab1688f20610f462d4131cd0ad51c41c39ee440e7dfcb9f688",collar:95},
  "2918": {digest:"c08705ca2e8ffaa736aec81c7ad2ad98cd32d1d2a69bbe7ca7fb24d603833c18",collar:129},
};
export async function approvedImage(address:string, bytes:Uint8Array<ArrayBuffer>) {
  const source = specialistPhoto(address);
  if (!source) return true;
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  const hex = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  return media[source.key]?.digest === hex;
}
export function garmentFrame(address:string) {
  const source = specialistPhoto(address);
  const top = source && media[source.key]?.collar;
  return top ? {left:0,right:400,top,bottom:511} : undefined;
}
