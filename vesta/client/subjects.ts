/** Coordinates and confidence masks are in the detector's pixel grid, never in CSS pixels. */
export interface Person { x: number; y: number; mask: Uint8Array }
export type FaceSpan = { x: number; width: number };
export const requiresIsolation = (bodies: number, faces: number) => bodies > 1 || faces > 1;

// A close portrait may have a detectable face but no pose. Ask its purpose
// before sending it. This is never an eligibility decision for a fitting.
export const hasSoloSubject = (bodies: number, faces: number) =>
  !requiresIsolation(bodies, faces) && (bodies === 1 || faces === 1);

/** Use separated faces to locate a second pass. These strips never leave the device. */
export function faceLanes(faces: FaceSpan[], width: number) {
  if (faces.length < 2 || faces.length > 6 || !Number.isFinite(width) ||
    faces.some(f => !(f.x >= 0 && f.width > 0 && f.x + f.width <= width))) return [];
  const sorted = [...faces].sort((a,b) => a.x - b.x);
  const edges = [0];
  for (let i = 1; i < sorted.length; i++) {
    const end = sorted[i-1].x + sorted[i-1].width;
    const start = sorted[i].x;
    if (start - end < Math.max(4, .08 * Math.min(sorted[i].width, sorted[i-1].width))) return [];
    edges.push(Math.round((end + start) / 2));
  }
  edges.push(width);
  return sorted.map((_, i) => ({ left: edges[i], right: edges[i+1] }));
}

/** A close snapshot can have both inferred hips a full frame below the camera.
 * Use a point just below the shoulders in that case. Never clamp a missing torso to an edge. */
export function torsoPoint(points: {x:number; y:number; visibility:number}[], width: number, height: number) {
  const [a,b,l,r] = [11,12,23,24].map(i => points[i]);
  const chest = (k: "x" | "y") => .35 * (a[k] + b[k]) + .15 * (l[k] + r[k]);
  let x = Math.round(chest("x") * width), y = Math.round(chest("y") * height);
  if (y >= height && l.y >= 1 && r.y >= 1 && [a,b].every(p =>
    p.visibility >= .8 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1)) {
    const span = Math.abs(a.x-b.x) * width;
    const room = (1 - Math.max(a.y,b.y)) * height;
    if (span >= 20 && room >= span * .22 && Math.abs(a.y-b.y) * height < span * .5) {
      x = Math.round((a.x+b.x) * width / 2);
      y = Math.round((a.y+b.y) * height / 2 + span * .17);
    }
  }
  if (!(x >= 0 && x < width && y >= 0 && y < height)) throw new Error("Person out of frame");
  return {x,y};
}
export const orderedPeople = (people: Person[]) => [...people].sort((a, b) => a.x - b.x || a.y - b.y);

/** Check the actual displayed photo and tap size. The detection grid stays unchanged. */
export function crowdedMarkers(group: { width: number; height: number; people: Pick<Person, "x" | "y">[] },
    width: number, height: number, diameter: number) {
  return group.people.some((a, i) => group.people.some((b, j) => j > i &&
    Math.hypot((a.x - b.x) * width / group.width, (a.y - b.y) * height / group.height) < diameter + 4));
}

const confident = 160, uncertain = 80;

export function closerView(w: number, h: number, x: number, y: number) {
  const side = Math.round(Math.max(w, h) / 2);
  const width = Math.min(w, side), height = Math.min(h, side);
  const left = Math.max(0, Math.min(w - width, Math.round(x * w - width / 2)));
  const top = Math.max(0, Math.min(h - height, Math.round(y * h - height / 2)));
  return { left, top, width, height };
}

export function personAt(people: Person[], width: number, x: number, y: number) {
  if (x < 0 || y < 0 || x >= width) return -1;
  const i = Math.floor(y) * width + Math.floor(x);
  const found = people.findIndex(p => p.mask[i] >= confident);
  return found >= 0 && people.every((p, n) => n === found || p.mask[i] < uncertain) ? found : -1;
}

/** Restrict the selected mask to its torso's connected component. No bounding-box
 * fallback: it can silently include another person's face or a hand on a shoulder. */
export function isolate(people: Person[], selected: number, width: number, height: number) {
  const size = width * height;
  const target = people[selected];
  if (!target || !Number.isSafeInteger(size) || size <= 0 || size > 1280 * 1280 ||
      people.some(p => p.mask.length !== size || !Number.isInteger(p.x) || !Number.isInteger(p.y) ||
        p.x < 0 || p.y < 0 || p.x >= width || p.y >= height)) return null;
  const seed = target.y * width + target.x;
  if (personAt(people, width, target.x, target.y) !== selected) return null;
  const alpha = new Uint8Array(size);
  let claimed = 0, shared = 0;
  for (let i = 0; i < size; i++) {
    if (target.mask[i] < confident) continue;
    claimed++;
    if (people.some((p, n) => n !== selected && p.mask[i] >= uncertain)) shared++;
    else alpha[i] = 1;
  }
  if (shared > claimed * 0.18) return null;
  const queue = new Uint32Array(claimed);
  let count = 0;
  const add = (i: number) => {
    if (alpha[i] === 1) { alpha[i] = 255; queue[count++] = i; }
  };
  let left = width, right = 0, top = height, bottom = 0;
  add(seed);
  for (let n = 0; n < count; n++) {
    const i = queue[n], x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    if (x) add(i - 1);
    if (x + 1 < width) add(i + 1);
    if (y) add(i - width);
    if (y + 1 < height) add(i + width);
  }
  if (bottom - top < 80 || right - left < 20 || count < 1000 || count < claimed * .65 || count > size * .93) return null;
  for (let i = 0; i < size; i++) if (alpha[i] !== 255) alpha[i] = 0;
  return { alpha, left, right, top, bottom };
}
