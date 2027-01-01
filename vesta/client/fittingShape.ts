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

// The cropped view is clipped to the live silhouette. Express each sleeve
// edge in the same 203-unit shoulder frame used by the shirt front.
export function sleeveEdge(pose: NonNullable<ReturnType<typeof cameraPose>>, name: string, side: -1 | 1) {
  if (!pose.cropped || !shoulderPanel(name)) return;
  const short = /\b(?:tee|t[- ]?shirt|short[- ]sleeve(?:d)?)\b/i.test(name);
  const base = short ? { outer:168, bottom:272 } : { outer:187, bottom:342 };
  const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle);
  const unit = 203 / pose.span;
  for (const { shoulder, elbow } of pose.arms) {
    if ((shoulder.x-pose.x)*side <= 0) continue;
    const dx = elbow.x-pose.x, dy = elbow.y-pose.y;
    const outward = side*(dx*cos + dy*sin)*unit;
    const down = (dy*cos - dx*sin)*unit;
    // A raised or crossed arm does not establish an outer edge.
    if (!(outward > 74 && outward < 212 && down > 55 && down < 245)) continue;
    const length = short ? .58 : 1;
    return {
      outer: limit(101.5 + (outward-101.5)*length + 46, 147, 224),
      bottom: short ? limit(175+down*length,235,292) : limit(175+down+17,302,408),
    };
  }
  return base;
}

// A tiny monochrome contrast map follows folds in the live picture.
// Use only local differences. Flat dark and light shirts retain the
// selected fabric color. The camera and the store swatch stay separate.
export function fabricLight(data: Uint8ClampedArray, width: number, height: number) {
  const light = new Uint8Array(width*height);
  for (let k=0,i=0; k<light.length; k++,i+=4) {
    light[k] = (data[i]*77 + data[i+1]*150 + data[i+2]*29) >> 8;
  }
  for (let y=0; y<height; y++) {
    const up = Math.max(y-5,0)*width, down = Math.min(y+5,height-1)*width;
    for (let x=0; x<width; x++) {
      const left = Math.max(0,x-5), right = Math.min(width-1,x+5);
      const k = y*width+x, i = k*4;
      const nearby = (light[up+left]+light[up+right]+light[down+left]+light[down+right]+
        light[up+x]+light[down+x]+light[y*width+left]+light[y*width+right])/8;
      // Filter sensor noise and avoid reproducing sharp edges in a print.
      const x0 = Math.max(x-1,0), x1 = Math.min(x+1,width-1);
      const y0 = Math.max(y-1,0)*width, y1 = Math.min(y+1,height-1)*width;
      const center = (light[k]*4 + 2*(light[y*width+x0]+light[y*width+x1]+light[y0+x]+light[y1+x]) +
        light[y0+x0]+light[y0+x1]+light[y1+x0]+light[y1+x1])/16;
      const contrast = (center-nearby)/(nearby+25);
      data[i]=data[i+1]=data[i+2]=contrast>0 ? 255 : 0;
      data[i+3] = contrast>0 ? Math.min(28,contrast*70) : Math.min(41,-contrast*92);
    }
  }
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
