import { drawPhoto } from "./photoCanvas";
import { readPoses } from "./bodyPhoto";
import { conflictingSubject, eyePixels, eyesInOutline, keepFaceDetection, addFaceScan, sameFaceArea, faceTiles, portraitLanes, portraitPadding, protectNeighbors, requiresIsolation, closerView, isolate, orderedPeople, personAt, torsoPoint, tightShoulders, type Person } from "./subjects";

let detector: Promise<import("@mediapipe/tasks-vision").FaceDetector> | undefined;

/** Body detection misses people in close selfies. Count faces independently, on this device. */
async function faceSpans(grid: HTMLCanvasElement, signal?: AbortSignal) {
  detector ??= import("@mediapipe/tasks-vision").then(({ FaceDetector }) => FaceDetector.createFromOptions({
    wasmLoaderPath: "/vendor/mediapipe/vision_wasm_internal.js",
    wasmBinaryPath: "/vendor/mediapipe/vision_wasm_internal.wasm",
  }, {
    baseOptions: {modelAssetPath: "/models/blaze_face_short_range.tflite", delegate: "CPU"},
    runningMode: "IMAGE",
    minDetectionConfidence: .5,
  })).catch(error => { detector = undefined; throw error; });
  const engine = await detector;
  // The whole-frame result can only gain detections. Nothing leaves the device.
  function scan(frame: HTMLCanvasElement) {
    if (signal?.aborted) throw signal.reason;
    return engine.detect(frame).detections.filter(d=>keepFaceDetection(d.categories[0]?.score, frame === grid)).map(({boundingBox: box}) => {
      if (!box) throw new Error("Incomplete face detection");
      return { x: box.originX, y: box.originY, width: box.width, height: box.height };
    });
  }
  let faces = addFaceScan([], scan(grid), 0, 0);
  const views = faceTiles(grid.width, grid.height);
  if (!views.length || (views[0].width === grid.width && views[0].height === grid.height)) return faces;
  const tile = canvas(views[0].width, views[0].height);
  const pen = tile.getContext("2d")!;
  const check = canvas(8, 8);
  let checks = 0;
  const start = (center: number, span: number, limit: number) =>
    Math.max(0, Math.min(limit - span, Math.round((center - span / 2) / 8) * 8));
  for (const {x, y} of views) {
    if (faces.length > 6) break;
    pen.drawImage(grid, -x, -y);
    const proposals = addFaceScan(faces, scan(tile), x, y).slice(faces.length);
    // A tile can cut a face in half and make its chin look like someone
    // else. Independently confirm new positions in a centered view.
    const confirmed = [];
    for (const box of proposals) {
      if (++checks > 16) throw new Error("Incomplete face detection");
      const side = Math.max(128, Math.ceil(Math.max(box.width, box.height) / 2) * 8);
      check.width = Math.min(grid.width, side);
      check.height = Math.min(grid.height, side);
      const left = start(box.x + box.width / 2, check.width, grid.width);
      const top = start(box.y + box.height / 2, check.height, grid.height);
      check.getContext("2d")!.drawImage(grid, -left, -top);
      const seen = addFaceScan([], scan(check), left, top);
      if (seen.some(f => sameFaceArea(box, f))) confirmed.push(box);
    }
    faces = addFaceScan(faces, confirmed, 0, 0);
  }
  return faces;
}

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
  const faces = await faceSpans(grid, signal);
  const people: Person[] = await readPoses(grid, result => orderedPeople(result.landmarks.map((points, n): Person => {
    const m = result.segmentationMasks?.[n];
    if (!m || m.width !== grid.width || m.height !== grid.height) throw new Error("No usable outline");
    const raw = m.getAsFloat32Array();
    const mask = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      if (!Number.isFinite(raw[i])) throw new Error("Incomplete outline");
      mask[i] = Math.max(0, Math.min(255, raw[i] * 255));
    }
    const {x,y} = torsoPoint(points, grid.width, grid.height);
    return { x, y, mask, eyes: eyePixels(points, grid.width, grid.height), tight: tightShoulders(points) };
  })), signal).catch(error => {
    if (faces.length > 1 && error instanceof Error && error.message === "Person out of frame") return [];
    throw error;
  });
  const conflict = people.length === 1 && faces.length === 1 &&
    conflictingSubject(people[0], faces[0], grid.width, grid.height);
  return { people, faces, conflict, group: conflict || requiresIsolation(people.length, faces.length), width: grid.width, height: grid.height };
}

async function photoCanvas(file: File, signal?: AbortSignal) {
  function draw(image: ImageBitmap | HTMLImageElement, width: number, height: number) {
    if (signal?.aborted) throw signal.reason;
    const scale = Math.min(1, 2048 / Math.max(width, height));
    const source = canvas(Math.round(width * scale), Math.round(height * scale));
    source.getContext("2d")!.drawImage(image, 0, 0, source.width, source.height);
    return source;
  }

  return drawPhoto(file, draw, signal);
}

export async function groupPhoto(file: File, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason;
  const source = await photoCanvas(file, signal);
  return { source, signal, ...await detect(source, signal) };
}

type Scan = Awaited<ReturnType<typeof detect>>;
export type GroupPhoto = { source: HTMLCanvasElement; signal?: AbortSignal; bounds?: {left:number; right:number} } & Omit<Scan, "faces" | "group" | "conflict"> & Partial<Pick<Scan, "faces" | "group" | "conflict">>;

export async function separatePortraits(photo: Awaited<ReturnType<typeof groupPhoto>>) {
  const { source, faces, people, signal, width } = photo;
  const files: (File | null)[] = [];
  if (!photo.group || photo.conflict || signal?.aborted) return files;
  if (faces.length <= people.length) {
    for (let i = 0; i < people.length && !signal?.aborted; i++) {
      files.push(await cutout(photo, i).catch(() => null));
    }
  }
  const lanes = portraitLanes(faces, width, photo.height, files);
  if (!lanes.length) return files;
  files.length = 0;
  for (const lane of lanes) {
    if (signal?.aborted) break;
    const left = Math.round(lane.left * source.width / width);
    const top = Math.round(lane.top * source.height / photo.height);
    const columns = Math.round(lane.right * source.width / width) - left;
    const {before,after} = portraitPadding(lane, source.width / width);
    const tile = canvas(before+columns+after, source.height-top);
    const pen = tile.getContext("2d")!;
    pen.fillStyle = "#d6d3cf";
    pen.fillRect(0,0,tile.width,tile.height);
    pen.drawImage(source,left,top,columns,tile.height,before,0,columns,tile.height);
    // Never offer the strip itself. Require a face, a body and a clean isolated portrait.
    const scan = await detect(tile, signal).catch(() => null);
    if (!scan || scan.group || scan.faces.length !== 1 || scan.people.length !== 1) {
      files.push(null);
      continue;
    }
    // Match the location back to the original, even if the tile missed
    // the intended subject and found a different person instead.
    const face = scan.faces[0], sx = tile.width / scan.width * width / source.width;
    const sy = tile.height / scan.height * photo.height / source.height;
    if (!sameFaceArea(lane.face, {
      x:(left-before) * width / source.width + face.x*sx, y:top * photo.height / source.height + face.y*sy,
      width:face.width*sx, height:face.height*sy
    })) {
      files.push(null);
      continue;
    }
    // The neutral border contributes neither pixels nor area to isolation.
    const bounds = {left:Math.ceil(before*scan.width/tile.width), right:Math.floor((before+columns)*scan.width/tile.width)};
    if (!protectNeighbors(photo,lane,scan.people[0].mask,scan.width,scan.height,bounds,face.y+face.height)) {
      files.push(null);
      continue;
    }
    files.push(await cutout({source: tile, signal, bounds, ...scan}, 0).catch(() => null));
  }
  return files;
}

/** Re-scan around an unmarked tap. A nearby person is never a substitute. Also
 * subtract every outline already seen in the wide view, even if it was missed here. */
export async function closerLook(group: GroupPhoto, x: number, y: number) {
  const { source, signal } = group;
  if (signal?.aborted) return null;
  const area = closerView(source.width, source.height, x, y);
  const tile = canvas(area.width, area.height);
  tile.getContext("2d")!.drawImage(source, -area.left, -area.top);
  const { people, width, height, conflict } = await detect(tile, signal);
  if (conflict || group.conflict || signal?.aborted) return null;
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

/** An opaque studio background separates white and dark fabrics from the
 * surround. No color or texture is sampled from the other people. */
export function fillBackdrop(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 214;
    data[i+1] = 211;
    data[i+2] = 207;
    data[i+3] = 255;
  }
}

/** A narrow silhouette needs space for sleeves. End the image where the
 * camera cut off a subject, without inventing a gap below the legs. */
export function portraitFrame(w: number, h: number, cropped: boolean) {
  const pad = Math.ceil(Math.max(w, h) * .04);
  const full = h + 2 * pad;
  const width = Math.max(w + 2 * pad, Math.ceil(full * .75));
  return { width, height: cropped ? h + pad : full, x: Math.floor((width - w) / 2), y: pad };
}

/** Start blank. Copy only confident pixels from the chosen component.
 * Only this cutout is eligible for submission from the group picker. */
export async function cutout(group: GroupPhoto, selected: number, tapped?: number): Promise<File | null> {
  const { width, height, source, people, signal } = group;
  if (signal?.aborted) return null;
  const part = isolate(people, selected, width, height, group.bounds);
  if (!part || group.conflict || (tapped !== undefined && !part.alpha[tapped])) return null;
  // A border added for the next detector pass cannot supply a missing eye.
  if (!eyesInOutline(people[selected].eyes, part.alpha)) return null;
  const w = part.right - part.left + 1, h = part.bottom - part.top + 1;
  const scale = Math.min(source.width / width, source.height / height, 1100 / Math.max(w, h));
  const cols = Math.round(w * scale), rows = Math.round(h * scale);
  const frame = portraitFrame(cols, rows, part.bottom === height - 1);
  const out = canvas(frame.width, frame.height);
  const pen = out.getContext("2d")!;
  const pixels = pen.createImageData(out.width, out.height);
  fillBackdrop(pixels.data);
  // Round outward in source pixels. Keep the original sampling grid and mask exactly.
  const left = Math.floor(part.left * source.width / width), top = Math.floor(part.top * source.height / height);
  const right = Math.ceil((part.right + 1) * source.width / width), bottom = Math.ceil((part.bottom + 1) * source.height / height);
  const input = source.getContext("2d")!.getImageData(left, top, right - left, bottom - top);
  for (let y = frame.y; y < frame.y + rows; y++) {
    const gy = part.top + (y - frame.y) / scale;
    const sy = Math.floor(gy * source.height / height);
    for (let x = frame.x; x < frame.x + cols; x++) {
      const gx = part.left + (x - frame.x) / scale;
      if (!part.alpha[Math.floor(gy) * width + Math.floor(gx)]) continue;
      const from = ((sy - top) * input.width + Math.floor(gx * source.width / width) - left) * 4;
      const to = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) pixels.data[to + c] = input.data[from + c];
    }
  }
  pen.putImageData(pixels, 0, 0);
  // Do not trust only the first pass: a connected outline can still contain two people.
  const review = await detect(out, signal);
  if (review.group || review.people.length !== 1 || signal?.aborted) return null;
  if (group.faces?.length && review.faces.length !== 1) return null;
  const blob = await new Promise<Blob | null>(resolve => out.toBlob(resolve, "image/png"));
  return blob && new File([blob], "selected-person.png", { type: blob.type });
}
