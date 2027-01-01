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

// This optional hint is derived solely from the public product. No shopper
// pixels, model landmarks, cookies or referrer go to the retailer.
export async function sellerFrame(address: string, signal?: AbortSignal) {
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
      return await Promise.race([stopped, inspectSeller(url,stop)]);
    } finally { stop.removeEventListener("abort",abandon); }
  } catch { return; } // Optional. Preserve the full reference if unavailable.
}

async function inspectSeller(url: URL, stop: AbortSignal) {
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
  const top = await readPoses(grid, r=>sellerTop(r.landmarks),stop);
  if (!top || stop.aborted) return;
  const digest = await crypto.subtle.digest("SHA-256", data);
  if (stop.aborted) return;
  return {top,sha:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("")};
}
