// Front widths in a 1,000 unit sketch. A circumference is not a pattern or a size.
// Approximate the outline with an oval, using the same vertical scale throughout.
const limit = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export function proportions(height: number, bust: number, waist: number, hips: number) {
  const width = (cm: number) => limit(cm * 335 / limit(height, 120, 230), 100, 380);
  return { chest: width(bust), waist: width(waist), hips: width(hips) };
}
type Point = { x: number; y: number; visibility: number };
export function tracked(poses: Point[][], width: number, height: number) {
  if (poses.length !== 1) return;
  const [a, b, l, r] = [11, 12, 23, 24].map(i => poses[0][i]);
  if (![a,b,l,r].every(p => p && p.visibility >= .55 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1)) return;
  const x = (a.x + b.x) * width / 2, y = (a.y + b.y) * height / 2;
  const span = Math.abs(a.x - b.x) * width;
  const length = (l.y + r.y) * height / 2 - y;
  if (span < width * .08 || length < span * .65 || length > span * 3) return;
  return { x, y, span, length, angle: Math.atan((a.y - b.y) * height / ((a.x - b.x) * width)) };
}
