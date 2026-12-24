/** The little photo editing the server needs: cut a piece out, make it smaller, put two side by side. */
import { convertIndexedToRgb, decode as decodePng } from "fast-png";
import { decode, encode } from "jpeg-js";

export interface Picture { width: number; height: number; data: Uint8Array }
export interface Box { left: number; top: number; right: number; bottom: number }

/** Opens a JPEG or a PNG. See-through parts of a PNG become white. */
export function open(file: Uint8Array): Picture {
  if (file[0] !== 0x89) return decode(file, { useTArray: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 100 });
  // The size stands in the first bytes; a small file can claim to be a giant picture
  const size = new DataView(file.buffer, file.byteOffset);
  if (size.getUint32(16) * size.getUint32(20) > 16_000_000) throw new Error("picture too large");
  const png = decodePng(file);
  const { width, height } = png;
  const from = png.palette ? convertIndexedToRgb(png) : png.data;
  const channels = png.palette ? png.palette[0].length : png.channels, deep = !png.palette && png.depth === 16 ? 257 : 1;
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) {
    const at = i * channels, clear = channels % 2 === 0 ? from[at + channels - 1] / deep / 255 : 1;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round((from[at + (channels < 3 ? 0 : c)] / deep) * clear + 255 * (1 - clear));
  }
  return { width, height, data };
}
export const save = (p: Picture): Uint8Array<ArrayBuffer> => new Uint8Array(encode(p, 92).data);

/** The part of a picture inside `box` (in pixels), drawn at the given size. */
export function draw(from: Picture, box: Box, width: number, height: number): Picture {
  const out = { width, height, data: new Uint8Array(width * height * 4) };
  const stepX = (box.right - box.left) / width, stepY = (box.bottom - box.top) / height;
  // Several samples a pixel when shrinking, so fine lines don't turn into dots
  const n = Math.min(4, Math.max(1, Math.ceil(Math.max(stepX, stepY))));
  const at = (x: number, y: number, c: number) => from.data[(Math.min(from.height - 1, Math.max(0, y)) * from.width + Math.min(from.width - 1, Math.max(0, x))) * 4 + c];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const sx = box.left + (x + (i + 0.5) / n) * stepX - 0.5, sy = box.top + (y + (j + 0.5) / n) * stepY - 0.5;
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
      for (let c = 0; c < 3; c++) sum[c] += (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy;
    }
    const k = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) out.data[k + c] = Math.round(sum[c] / (n * n));
    out.data[k + 3] = 255;
  }
  return out;
}

/** A picture, or the part of it in `box`, as large as fits into `size` by `size`. */
export function within(p: Picture, size: number, box: Box = { left: 0, top: 0, right: p.width, bottom: p.height }): Picture {
  const w = box.right - box.left, h = box.bottom - box.top, k = size / Math.max(w, h);
  return draw(p, box, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
}

/** Two pictures next to each other on a white square. */
export function sideBySide(a: Picture, b: Picture, size: number): Picture {
  const out = { width: size, height: size, data: new Uint8Array(size * size * 4).fill(255) };
  const cell = Math.floor(size / 2) - 4;
  [a, b].forEach((p, i) => {
    const k = Math.min(cell / p.width, size / p.height);
    const small = draw(p, { left: 0, top: 0, right: p.width, bottom: p.height }, Math.max(1, Math.floor(p.width * k)), Math.max(1, Math.floor(p.height * k)));
    const left = i * (size - cell) + Math.floor((cell - small.width) / 2), top = Math.floor((size - small.height) / 2);
    for (let y = 0; y < small.height; y++) out.data.set(small.data.subarray(y * small.width * 4, (y + 1) * small.width * 4), ((top + y) * size + left) * 4);
  });
  return out;
}

/** The same picture with a white patch over `box`. */
export function cover(p: Picture, box: Box): Picture {
  const data = p.data.slice();
  const left = Math.max(0, Math.floor(box.left)), right = Math.min(p.width, Math.ceil(box.right));
  for (let y = Math.max(0, Math.floor(box.top)); y < Math.min(p.height, Math.ceil(box.bottom)); y++) data.fill(255, (y * p.width + left) * 4, (y * p.width + right) * 4);
  return { ...p, data };
}
