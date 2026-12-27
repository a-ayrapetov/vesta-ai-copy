import { readPoses } from "./bodyPhoto";
import { closerView, isolate, orderedPeople, personAt, type Person } from "./subjects";

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

async function detect(source: HTMLCanvasElement, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason;
  const { width, height } = source;
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const grid = canvas(Math.floor(width * scale / 8) * 8, Math.floor(height * scale / 8) * 8);
  if (grid.width < 64 || grid.height < 64) throw new Error("Photo too small");
  grid.getContext("2d")!.drawImage(source, 0, 0, grid.width, grid.height);
  const people = await readPoses(grid, result => orderedPeople(result.landmarks.map((points, n): Person => {
    const m = result.segmentationMasks?.[n];
    if (!m || m.width !== grid.width || m.height !== grid.height) throw new Error("No usable outline");
    const raw = m.getAsFloat32Array();
    const mask = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      if (!Number.isFinite(raw[i])) throw new Error("Incomplete outline");
      mask[i] = Math.max(0, Math.min(255, raw[i] * 255));
    }
    // A chest point works for partial portraits as well as standing people.
    const chest = (k: "x" | "y") => .35 * (points[11][k] + points[12][k]) + .15 * (points[23][k] + points[24][k]);
    const x = Math.round(chest("x") * grid.width), y = Math.round(chest("y") * grid.height);
    if (!(x >= 0 && x < grid.width && y >= 0 && y < grid.height)) throw new Error("Person out of frame");
    return { x, y, mask };
  })), signal);
  return { people, width: grid.width, height: grid.height };
}

async function photoCanvas(file: File, signal?: AbortSignal) {
  function draw(image: ImageBitmap | HTMLImageElement, width: number, height: number) {
    if (signal?.aborted) throw signal.reason;
    const scale = Math.min(1, 2048 / Math.max(width, height));
    const source = canvas(Math.round(width * scale), Math.round(height * scale));
    source.getContext("2d")!.drawImage(image, 0, 0, source.width, source.height);
    return source;
  }

  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch (error) {
    // Some phone JPEGs open in the browser's image decoder but not as bitmaps.
    // Keep the temporary URL local and use the image's orientation-aware dimensions.
    if (signal?.aborted) throw signal.reason;
    if (file.type !== "image/jpeg" && file.type !== "image/png") throw error;
    const image = new Image();
    const url = URL.createObjectURL(file);
    const cancel = () => image.removeAttribute("src");
    try {
      signal?.addEventListener("abort", cancel, { once: true });
      image.src = url;
      await image.decode();
      return draw(image, image.naturalWidth, image.naturalHeight);
    } catch {
      throw signal?.aborted ? signal.reason : error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      URL.revokeObjectURL(url);
    }
  }
  try { return draw(bitmap, bitmap.width, bitmap.height); }
  finally { bitmap.close(); }
}

export async function groupPhoto(file: File, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason;
  const source = await photoCanvas(file, signal);
  return { source, signal, ...await detect(source, signal) };
}

export type GroupPhoto = { source: HTMLCanvasElement; signal?: AbortSignal } & Awaited<ReturnType<typeof detect>>;

/** Re-scan around an unmarked tap. A nearby person is never a substitute. Also
 * subtract every outline already seen in the wide view, even if it was missed here. */
export async function closerLook(group: GroupPhoto, x: number, y: number) {
  const { source, signal } = group;
  if (signal?.aborted) return null;
  const area = closerView(source.width, source.height, x, y);
  const tile = canvas(area.width, area.height);
  tile.getContext("2d")!.drawImage(source, -area.left, -area.top);
  const { people, width, height } = await detect(tile, signal);
  if (signal?.aborted) return null;
  const tx = (x * source.width - area.left) / area.width * width;
  const ty = (y * source.height - area.top) / area.height * height;
  const selected = personAt(people, width, tx, ty);
  if (selected === -1) return null;
  if (group.people.length) {
    const mask = new Uint8Array(width * height);
    for (let j = 0; j < height; j++) {
      const row = Math.floor((area.top + area.height * j / height) * group.height / source.height);
      for (let i = 0; i < width; i++) {
        const col = Math.floor((area.left + area.width * i / width) * group.width / source.width);
        for (const p of group.people) mask[j * width + i] = Math.max(mask[j * width + i], p.mask[row * group.width + col]);
      }
    }
    people.push({ x: 0, y: 0, mask });
  }
  return cutout({ source: tile, people, width, height, signal }, selected, Math.floor(ty) * width + Math.floor(tx));
}

/** Start blank. Copy only confident pixels from the chosen component.
 * Only this cutout is eligible for submission from the group picker. */
export async function cutout(group: GroupPhoto, selected: number, tapped?: number): Promise<File | null> {
  const { width, height, source, people, signal } = group;
  if (signal?.aborted) return null;
  const part = isolate(people, selected, width, height);
  if (!part || (tapped !== undefined && !part.alpha[tapped])) return null;
  const w = part.right - part.left + 1, h = part.bottom - part.top + 1;
  const scale = Math.min(source.width / width, source.height / height, 1100 / Math.max(w, h));
  const pad = Math.ceil(Math.max(w, h) * scale * .04);
  const out = canvas(Math.round(w * scale) + 2 * pad, Math.round(h * scale) + 2 * pad);
  const pen = out.getContext("2d")!;
  const pixels = pen.createImageData(out.width, out.height);
  pixels.data.fill(255);
  // Round outward in source pixels. Keep the original sampling grid and mask exactly.
  const left = Math.floor(part.left * source.width / width), top = Math.floor(part.top * source.height / height);
  const right = Math.ceil((part.right + 1) * source.width / width), bottom = Math.ceil((part.bottom + 1) * source.height / height);
  const input = source.getContext("2d")!.getImageData(left, top, right - left, bottom - top);
  for (let y = pad; y < out.height - pad; y++) {
    const gy = part.top + (y - pad) / scale;
    const sy = Math.floor(gy * source.height / height);
    for (let x = pad; x < out.width - pad; x++) {
      const gx = part.left + (x - pad) / scale;
      if (!part.alpha[Math.floor(gy) * width + Math.floor(gx)]) continue;
      const from = ((sy - top) * input.width + Math.floor(gx * source.width / width) - left) * 4;
      const to = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) pixels.data[to + c] = input.data[from + c];
    }
  }
  pen.putImageData(pixels, 0, 0);
  // Do not trust only the first pass: a connected outline can still contain two people.
  if ((await detect(out, signal)).people.length !== 1 || signal?.aborted) return null;
  const blob = await new Promise<Blob | null>(resolve => out.toBlob(resolve, "image/png"));
  return blob && new File([blob], "selected-person.png", { type: blob.type });
}
