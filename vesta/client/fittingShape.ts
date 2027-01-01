import { garmentOf } from "../worker/words";
import { swimPiece } from "../shared/swim";

export const layers = ["hosiery", "bottom", "dress", "top", "outerwear", "shoes"];
export const canSketch = (name: string) => layers.includes(garmentOf(name)) && !swimPiece(name);

// Front widths in a 1,000 unit sketch. A circumference is not a pattern or a size.
// Approximate the outline with an oval, using the same vertical scale throughout.
const limit = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export function proportions(height: number, bust: number, waist: number, hips: number) {
  const width = (cm: number) => limit(cm * 335 / limit(height, 120, 230), 100, 380);
  return { chest: width(bust), waist: width(waist), hips: width(hips) };
}
type Point = { x: number; y: number; visibility: number };
export function tracked(poses: Point[][], width: number, height: number) {
  return locate(poses, width, height, false);
}

export const shoulderPanel = (name: string) => !/\b(tank|sleeveless|cami|camisole|strapless)\b/i.test(name);
export const upperOnly = (kinds: string[]) => kinds.length > 0 && kinds.every(k => k === "top" || k === "outerwear");

export function cameraPose(poses: Point[][], width: number, height: number, kinds: string[]) {
  return locate(poses, width, height, upperOnly(kinds));
}

function locate(poses: Point[][], width: number, height: number, allowCrop: boolean) {
  if (poses.length !== 1) return;
  const [a, b, l, r] = [11, 12, 23, 24].map(i => poses[0][i]);
  const seen = (p?: Point) => !!p && p.visibility >= .55 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;
  if (!seen(a) || !seen(b)) return;
  const x = (a.x + b.x) * width / 2, y = (a.y + b.y) * height / 2;
  const dx = (a.x - b.x) * width, dy = (a.y - b.y) * height;
  const cropped = !seen(l) || !seen(r);
  const span = cropped ? Math.hypot(dx,dy) : Math.abs(dx);
  // Only a close, front-facing view can use shoulder scale. A partial hip,
  // ambiguous stance or face alone cannot place a garment reliably.
  if (cropped) {
    const face = poses[0][0];
    if (!allowCrop || seen(l) || seen(r) || !seen(face) ||
        Math.min(face.visibility,a.visibility,b.visibility) < .8 || dx < width * .24 ||
        Math.abs(dy) > dx * .45 || Math.abs(face.x * width - x) > span * .52 ||
        y - face.y * height < span * .22 || height - y < span * .24 || height - y > span * 1.35) return;
  }
  const length = cropped ? span * 315 / 203 : (l.y + r.y) * height / 2 - y;
  if (span < width * .08 || length < span * .65 || length > span * 3) return;
  const visible = (p?: Point) => p && p.visibility >= .55 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
    ? { x: p.x * width, y: p.y * height } : undefined;
  const arms = [11,12].flatMap(i => {
    const shoulder = visible(poses[0][i]), elbow = visible(poses[0][i+2]);
    const wrist = visible(poses[0][i+4]);
    if (!shoulder || !elbow || Math.hypot(shoulder.x - elbow.x, shoulder.y - elbow.y) > span * 1.6) return [];
    return [{ shoulder, elbow, wrist: wrist && Math.hypot(elbow.x - wrist.x, elbow.y - wrist.y) < span * 1.6 ? wrist : undefined }];
  });
  return { x, y, span, length, arms, cropped, angle: Math.atan(dy / dx) };
}
