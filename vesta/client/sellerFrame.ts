type Point = { x: number; y: number; visibility?: number };

// On a model shot, trim above the neckline. Cutting at the chin can remove
// part of a raised collar. Keep the lower jaw and space above both shoulders.
// A flat lay, a crowded image or a raised arm should stay as photographed.
export function sellerTop(poses: Point[][]): number | undefined {
  if (poses.length !== 1) return;
  const p = poses[0];
  for (const i of [0,2,5,9,10,11,12,13,14,15,16,23,24]) {
    const point = p[i];
    if (!point || !(point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1) ||
        !((point.visibility ?? 0) >= (i >= 13 && i <= 16 ? .55 : .9))) return;
  }
  const left = Math.min(p[11].x, p[12].x), right = Math.max(p[11].x, p[12].x);
  const high = Math.min(p[11].y, p[12].y), low = Math.max(p[11].y, p[12].y);
  const mouth = Math.max(p[9].y, p[10].y);
  if (right-left < .24 || low-high > .09 || Math.min(p[23].y,p[24].y) < low+.22 ||
      Math.abs(p[9].y-p[10].y) > .025 || Math.max(p[2].y,p[5].y) >= p[0].y ||
      p[0].y >= Math.min(p[9].y,p[10].y) || high-mouth < .10 ||
      [0,9,10].some(i=>p[i].x < left || p[i].x > right) ||
      [13,14,15,16].some(i=>p[i].y < low)) return;
  const top = Math.round(mouth * 1000) + 10;
  return top >= 80 && top <= 245 ? top : undefined;
}

// A fixed number of horizontal bounds from the public seller image only.
// No image bytes, points on the face or shopper measurements in the hint.
export function sellerOutline(poses: Point[][], mask: Float32Array, width: number, height: number) {
  const top = sellerTop(poses);
  if (!top || width < 160 || height < 300 || mask.length !== width * height) return;
  const p = poses[0];
  const mid = Math.round((p[11].x + p[12].x) * 500);
  const y = Math.round((p[11].y + p[12].y) * 500);
  const span = Math.round((p[11].x - p[12].x) * 1000);
  // A wrist in front of the buttons needs an earlier cut. A wrist to the
  // side can sit above a sleeve. The Worker checks the lower edge again.
  const wrist = (i:15|16) => p[i].y*1000 + (Math.abs(p[i].x*1000-mid) < .5*span ? -75 : 20);
  const bottom = Math.round(Math.min(wrist(15),wrist(16),p[23].y*1000-85,p[24].y*1000-85));
  if (mid < 390 || mid > 610 || span < 330 || span > 600 || bottom < y+225 || bottom > 810) return;
  const sides: number[] = [];
  for (let i=0; i<=40; i++) {
    const row = Math.floor((top + (bottom-top)*i/40)*height/1000) * width;
    let l=0, r=width-1;
    while (l<r && !(mask[row+l] >= .5)) l++;
    while (r>l && !(mask[row+r] >= .5)) r--;
    if (r-l < width*.07 || r-l > width*.95) return;
    sides.push(Math.round(l*1000/width),Math.round((r+1)*1000/width));
  }
  return {mid, y, span, bottom, sides};
}

// Keep the original reference on the first attempt. Only vary it on a
// confirmed retry of the same selection after a photo review refusal.
export function retryOutline(
  prior: {photo: string; items: readonly object[]; allowPruna: boolean} | undefined,
  recovery: string | undefined, photo: string, items: readonly object[], allowPruna: boolean,
) {
  return !!prior?.allowPruna && allowPruna && recovery === "review" && prior.photo === photo &&
    items.length === 1 && prior.items.length === 1 && items[0] === prior.items[0];
}

// This optional hint is derived solely from the public product. No shopper
// pixels, model landmarks, cookies or referrer go to the retailer.
export async function sellerFrame(address: string, signal?: AbortSignal, tryOutline = false) {
  try {
    const url = new URL(address);
    if (url.origin !== "https://cdn.shopify.com" || url.username || url.password || !url.pathname.startsWith("/s/files/")) return;
    url.searchParams.set("width","510");
    url.searchParams.set("height","510");
    const timeout = AbortSignal.timeout(2500);
    const stop = signal ? AbortSignal.any([timeout,signal]) : timeout;
    if (stop.aborted) return;
    // A fetch signal alone cannot interrupt a pending decoder or detector load.
    // Abandon the optional hint on either deadline or user cancellation.
    let abandon!: () => void;
    const stopped = new Promise<undefined>(resolve => { abandon = () => resolve(undefined); });
    stop.addEventListener("abort",abandon,{once:true});
    try {
      return await Promise.race([stopped, inspectSeller(url,stop,tryOutline)]);
    } finally { stop.removeEventListener("abort",abandon); }
  } catch { return; } // Optional. Preserve the full reference if unavailable.
}

async function inspectSeller(url: URL, stop: AbortSignal, tryOutline: boolean) {
  const response = await fetch(url.href,{ method:"GET",signal:stop,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",headers:{accept:"image/jpeg,image/png"} });
  const type = response.headers.get("content-type")?.split(";")[0];
  const size = Number(response.headers.get("content-length"));
  if (response.status !== 200 || response.redirected || !type || !["image/jpeg","image/png"].includes(type) ||
      !(size > 0 && size <= 3_000_000)) { await response.body?.cancel(); return; }
  const data = await response.arrayBuffer();
  if (data.byteLength !== size || stop.aborted) return;
  const image = await createImageBitmap(new Blob([data], { type }));
  let grid: HTMLCanvasElement;
  try {
    if (stop.aborted || image.width < 160 || image.height < 300 || image.width >= image.height || image.height > 510) return;
    grid = document.createElement("canvas");
    grid.width = Math.round(64 * image.width / image.height) * 8;
    grid.height = 512;
    grid.getContext("2d")!.drawImage(image,0,0,grid.width,grid.height);
  } finally { image.close(); }
  const {readPoses} = await import("./bodyPhoto");
  const result = await readPoses(grid, r=>{
    const top = sellerTop(r.landmarks);
    if (!top) return;
    const mask = tryOutline ? r.segmentationMasks?.[0] : undefined;
    const outline = mask && sellerOutline(r.landmarks,mask.getAsFloat32Array(),mask.width,mask.height);
    return {top, outline};
  },stop);
  if (!result || stop.aborted) return;
  const digest = await crypto.subtle.digest("SHA-256", data);
  if (stop.aborted) return;
  return {...result,sha:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("")};
}
