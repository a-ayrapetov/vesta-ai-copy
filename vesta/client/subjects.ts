/** Coordinates and confidence masks are in the detector's pixel grid, never in CSS pixels. */
export interface Person { x: number; y: number; mask: Uint8Array; tight?: boolean; eyes?: number[] }
export type FaceSpan = { x: number; width: number };
export type FaceBox = FaceSpan & { y: number; height: number };

/** Smaller faces can disappear in a wide photo. Cover the same grid in
 * overlapping views. Limit the extra work even for a full-size original. */
export function faceTiles(width: number, height: number) {
  const longest = Math.max(width, height);
  if (longest <= 192) return [];
  // Keep context around small features and at least 64 pixels of overlap.
  let side = Math.min(longest, Math.max(256, Math.ceil(longest / 32) * 8));
  const steps = (length: number) => Math.max(0, Math.ceil((length - side) / (side - 64)));
  while ((steps(width) + 1) * (steps(height) + 1) > 16) side += 8;
  function offsets(length: number) {
    if (length <= side) return [0];
    const distance = length - side, count = steps(length);
    return Array.from({length: count + 1}, (_, i) => Math.round(distance * i / count / 8) * 8);
  }
  return offsets(height).flatMap(y => offsets(width).map(x => ({
    x, y, width: Math.min(width, side), height: Math.min(height, side)
  })));
}

/** Keep every original detection. Extra zooms on lettering and fabric can
 * resemble faces, so require strong evidence on both additional views. */
export function keepFaceDetection(score:number, wholeFrame:boolean) {
  if (!Number.isFinite(score)) throw new Error("Incomplete face detection");
  return wholeFrame || score >= .8;
}

/** Compare positions only. No identification or biometric matching. */
export function sameFaceArea(a: FaceBox, b: FaceBox) {
  const dx = a.x + a.width / 2 - (b.x + b.width / 2);
  const dy = a.y + a.height / 2 - (b.y + b.height / 2);
  return Math.abs(dx) < .4 * Math.max(a.width, b.width) && Math.abs(dy) < .4 * Math.max(a.height, b.height);
}

/** Preserve all earlier detections. Two faces found together must never
 * both disappear as duplicates of the same previous location. */
export function addFaceScan(previous: FaceBox[], scan: FaceBox[], left: number, top: number) {
  const found = previous.slice();
  const remaining = new Set(previous);
  for (const box of scan) {
    if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || !(box.width > 0 && box.height > 0))
      throw new Error("Incomplete face detection");
    const next = {...box, x: left + box.x, y: top + box.y};
    const duplicate = previous.find(p => remaining.has(p) && sameFaceArea(p, next));
    if (duplicate) remaining.delete(duplicate);
    else found.push(next);
  }
  return found;
}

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

/** Retry on separate regions only when no original mask worked. A face at
 * the frame edge can exclude pixels without itself being a valid target. */
export function portraitLanes(faces: FaceBox[], width: number, height: number, files: (Blob|null)[]) {
  if (files.some(Boolean) || faces.length < 2 || faces.length > 6 ||
      ![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      faces.some(f => ![f.x,f.y,f.width,f.height].every(Number.isFinite) ||
        !(f.width > 0 && f.height > 0 && f.x < width && f.y < height && f.x+f.width > 0 && f.y+f.height > 0))) return [];
  const sorted = [...faces].sort((a,b) => a.x-b.x);
  const complete = (f: FaceBox) => f.y >= 0 && f.y + f.height <= height && f.x >= 0 && f.x + f.width <= width;
  return sorted.flatMap((face,i) => {
    if (!complete(face)) return [];
    let left = 0, right = width, top = 0;
    for (const [j, other] of sorted.entries()) {
      if (i === j) continue;
      const pair = faceLanes([face,other], width);
      if (pair.length) {
        if (j < i) left = Math.max(left, pair[0].right);
        else right = Math.min(right, pair[0].right);
        continue;
      }
      // A distant face above a foreground subject can be excluded at
      // the top. Never take a rear portrait through the person below it.
      const bottom = other.y + other.height;
      const margin = Math.max(4,.08*other.width);
      if (other.width <= face.width/2 && bottom + 2*margin < face.y) {
        top = Math.max(top, Math.ceil((bottom+face.y)/2));
        continue;
      }
      // A clipped neighbor gets a full exclusion margin even where it
      // cuts a little off our search area. Never accept overlapping faces.
      if (complete(other)) return [];
      if (other.x + other.width < face.x) left = Math.max(left, Math.ceil(other.x+other.width+margin));
      else if (other.x > face.x + face.width) right = Math.min(right, Math.floor(other.x-margin));
      else return [];
    }
    if (left > face.x + .08*face.width || right < face.x + .92*face.width) return [];
    return [{left, right, top, face}];
  });
}

/** Give the pose detector shoulder room on tight portraits. Only blank
 * pixels may fill that space. Coordinates here convert to source pixels. */
export function portraitPadding({left,right,face}: {left:number; right:number; face:FaceSpan}, scale:number) {
  if (right-left >= face.width*2) return {before:0,after:0};
  return {
    before:Math.round(scale*Math.max(0,left+face.width-face.x)),
    after:Math.round(scale*Math.max(0,face.x+2*face.width-right))
  };
}

/** Advice only. Keep the two positions on the device and use the same
 * scan as the person picker. A small or unclear subject gets no guess. */
export function tightShoulders(points: {x:number; y:number; visibility:number}[]) {
  const a = points[11], b = points[12];
  if (![a,b].every(p => p && p.visibility >= .8 && Number.isFinite(p.x) && p.y > 0 && p.y < 1)) return false;
  return Math.abs(a.x-b.x) >= .24 && (Math.min(a.x,b.x) < .07 || Math.max(a.x,b.x) > .93);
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
    const tilt = (a.y-b.y) * height * Math.sign(a.x-b.x);
    if (span >= 20 && Math.abs(tilt) < span * .5) {
      const cx = (a.x+b.x) * width / 2, cy = (a.y+b.y) * height / 2;
      if (room >= span * .22) {
        x = Math.round(cx);
        y = Math.round(cy + span * .17);
      } else {
        // For a tilted close-up, measure below the shoulder midpoint and
        // step perpendicular to the shoulder line. Require a visible head
        // above both shoulders and clearance for the full diagonal span.
        const nose = points[0];
        if (nose?.visibility >= .9 && nose.y > 0 && nose.y < Math.min(a.y,b.y) &&
            nose.x > Math.min(a.x,b.x) && nose.x < Math.max(a.x,b.x) &&
            height-cy >= Math.hypot(span,tilt) * .22) {
          x = Math.round(cx - tilt * .17);
          y = Math.round(cy + span * .17);
        }
      }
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

const confident = 160, uncertain = 80, maxShared = .18;

/** Compare only reliable eye positions to the unpadded camera grid. Keep
 * a negative sentinel for a position outside it. No part of this is sent. */
export function eyePixels(points: { x: number; y: number; visibility: number }[], width: number, height: number) {
  return [points[2], points[5]].filter(p => p?.visibility >= .8).map(p =>
    p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1
      ? Math.floor(p.y * height) * width + Math.floor(p.x * width) : -1);
}

// This only vetoes a crop. The full review still runs on the isolated image.
export function eyesInOutline(cells: number[] | undefined, alpha: Uint8Array) {
  return !cells || cells.every(i => alpha[i] === 255);
}

// Counts alone cannot tell us that a face on one side belongs to the only
// body on the other. Compare positions and the existing foreground mask.
// Do not infer identity or fit. A covered face alone is not a conflict.
export function conflictingSubject(body: Person, face: FaceBox, width: number, height: number) {
  const x = face.x + face.width / 2, y = face.y + face.height / 2;
  if (Math.abs(x - body.x) <= Math.max(face.width * 1.5, width * .2) &&
      y - body.y <= Math.max(face.height, height * .15)) return false;
  const left = Math.max(0, Math.floor(x - face.width / 4));
  const top = Math.max(0, Math.floor(y - face.height / 4));
  const right = Math.min(width, Math.ceil(x + face.width / 4));
  const bottom = Math.min(height, Math.ceil(y + face.height / 4));
  let seen = 0;
  const area = (right - left) * (bottom - top);
  if (right <= left || bottom <= top) return true;
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      if (body.mask[row * width + col] >= uncertain && ++seen >= area / 4) return false;
    }
  }
  return true;
}

/** A close scan can absorb a neighbor's shoulder. Subtract the wide view's
 * other outlines before isolating the torso, even if no second head remains. */
export function protectNeighbors(group: {people:Person[]; width:number; height:number},
    lane:{left:number; right:number; top:number}, mask:Uint8Array, width:number, height:number,
    bounds:{left:number; right:number}, faceBottom=0) {
  const others = group.people.filter(p=>p.x < lane.left || p.x >= lane.right || p.y < lane.top);
  if (group.people.length - others.length > 1) return false;
  if (!others.length) return true;
  const dx = (lane.right-lane.left)/(bounds.right-bounds.left);
  const dy = (group.height-lane.top)/height;
  // Measure the conflict before erasing it. Otherwise the final single
  // mask has no record of how much clothing the neighbor removed.
  let claimed=0, shared=0, below=0, lost=0;
  for (let y=0; y<height; y++) {
    const row = Math.floor(lane.top + (y+.5)*dy)*group.width;
    for (let x=bounds.left; x<bounds.right; x++) {
      const i = y*width+x;
      if (!mask[i]) continue;
      const foreground = mask[i] >= confident;
      const clothing = foreground && y >= faceBottom;
      if (foreground) claimed++;
      if (clothing) below++;
      const j = row + Math.floor(lane.left + (x-bounds.left+.5)*dx);
      for (const other of others) if (other.mask[j] >= uncertain) {
        if (foreground) shared++;
        if (clothing) lost++;
        mask[i]=0;
        break;
      }
    }
  }
  // A large face can hide a missing shoulder in a close-up.
  return claimed > 0 && below > 0 && shared <= claimed * maxShared && lost <= below * maxShared;
}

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
export function isolate(people: Person[], selected: number, width: number, height: number,
    bounds?: {left:number; right:number}) {
  const size = width * height;
  const target = people[selected];
  if (!target || !Number.isSafeInteger(size) || size <= 0 || size > 1280 * 1280 ||
      people.some(p => p.mask.length !== size || !Number.isInteger(p.x) || !Number.isInteger(p.y) ||
        p.x < 0 || p.y < 0 || p.x >= width || p.y >= height)) return null;
  const from = bounds?.left ?? 0, until = bounds?.right ?? width;
  if (!(from >= 0 && from <= target.x && target.x < until && until <= width)) return null;
  const seed = target.y * width + target.x;
  if (personAt(people, width, target.x, target.y) !== selected) return null;
  const alpha = new Uint8Array(size);
  let claimed = 0, shared = 0;
  for (let i = 0; i < size; i++) {
    if (target.mask[i] < confident || (bounds && (i%width < from || i%width >= until))) continue;
    claimed++;
    if (people.some((p, n) => n !== selected && p.mask[i] >= uncertain)) shared++;
    else alpha[i] = 1;
  }
  if (shared > claimed * maxShared) return null;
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
  if (bottom - top < 80 || right - left < 20 || count < 1000 || count < claimed * .65 || count > (until-from) * height * .93) return null;
  for (let i = 0; i < size; i++) if (alpha[i] !== 255) alpha[i] = 0;
  return { alpha, left, right, top, bottom };
}
