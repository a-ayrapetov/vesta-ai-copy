import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("@mediapipe/tasks-vision", () => ({ PoseLandmarker: { createFromOptions: create } }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); create.mockReset(); });

test("a rejected bitmap gets one local decode, with cleanup on success, error and cancellation", async () => {
  const { groupPhoto } = await import("../client/groupPhoto");
  const file = new File([new Uint8Array(readFileSync("client/public/icon-192.png"))], "icon.png", { type: "image/png" });
  const original = new Error("Bitmap decode failed");
  vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(original));
  const drawImage = vi.fn(), decode = vi.fn().mockResolvedValue(undefined);
  const createObjectURL = vi.fn(() => "blob:local"), revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  vi.stubGlobal("Image", class {
    naturalWidth = 192; naturalHeight = 192; decode = decode;
    removeAttribute() {}
  });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage }) }) });
  const detect = vi.fn(() => ({ landmarks: [], close() {} }));
  create.mockResolvedValue({ detect });
  const { source } = await groupPhoto(file);
  expect([source.width, source.height]).toEqual([192, 192]);
  expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: "blob:local" }), 0, 0, 192, 192);
  expect(createObjectURL).toHaveBeenCalledWith(file);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:local");

  decode.mockRejectedValueOnce(new Error("Image decode failed"));
  await expect(groupPhoto(file)).rejects.toBe(original);
  const stop = new AbortController();
  decode.mockImplementationOnce(async () => { stop.abort(); });
  await expect(groupPhoto(file, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  await expect(groupPhoto(new File(["<svg/>"], "test.svg", { type: "image/svg+xml" }))).rejects.toBe(original);
  expect(createObjectURL).toHaveBeenCalledTimes(3);
  expect(revokeObjectURL).toHaveBeenCalledTimes(3);
  expect(detect).toHaveBeenCalledOnce();
  expect(drawImage).toHaveBeenCalledTimes(2);
});

test("closing while a photo decodes releases it without starting the pose engine", async () => {
  const { groupPhoto } = await import("../client/groupPhoto");
  const stop = new AbortController();
  create.mockResolvedValue({ detect: () => ({ landmarks: [], close() {} }) });
  const close = vi.fn();
  const canvas = vi.fn(() => ({ getContext: () => ({ drawImage() {} }) }));
  vi.stubGlobal("document", { createElement: canvas });
  vi.stubGlobal("createImageBitmap", async () => {
    stop.abort();
    return { width: 2000, height: 1500, close };
  });
  await expect(groupPhoto({} as File, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(close).toHaveBeenCalledOnce();
  expect(canvas).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

test("cancel while the engine loads skips detection without discarding the shared engine", async () => {
  const { readPoses } = await import("../client/bodyPhoto");
  const stop = new AbortController(), close = vi.fn();
  const detect = vi.fn(() => ({ close }));
  create.mockImplementationOnce(async () => { stop.abort(); return { detect }; });
  const canvas = {} as HTMLCanvasElement;
  await expect(readPoses(canvas, () => 1, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(detect).not.toHaveBeenCalled();
  expect(await readPoses(canvas, () => 2)).toBe(2);
  expect(detect).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

test("a cutout reads only its part of an odd-sized source and keeps every sampled pixel", async () => {
  const { cutout } = await import("../client/groupPhoto");
  const width = 248, height = 160, sw = 507, sh = 321;
  const mask = new Uint8Array(width * height);
  for (let y = 60; y < height; y++) mask.fill(255, y * width + 188, (y + 1) * width);
  const getImageData = vi.fn((x: number, y: number, w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let n = 0; n < w * h; n++) {
      data[n * 4] = (x + n % w) % 255;
      data[n * 4 + 1] = (y + Math.floor(n / w)) % 255;
    }
    return { data, width: w, height: h };
  });
  const source = { width: sw, height: sh, getContext: () => ({ getImageData }) } as unknown as HTMLCanvasElement;
  let result!: { data: Uint8ClampedArray; width: number; height: number };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (pixels: typeof result) => { result = pixels; }, drawImage() {},
  }) }) });
  // Simulate an ambiguous second scan. It must still reject the image after rendering.
  const close = vi.fn();
  create.mockResolvedValue({ detect: () => ({ landmarks: [], close }) });
  expect(await cutout({ source, width, height, people: [{ x: 208, y: 90, mask }] }, 0)).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  const scale = Math.min(sw / width, sh / height), pad = Math.ceil(100 * scale * .04);
  let mismatches = 0;
  for (let y = pad; y < result.height - pad; y++) for (let x = pad; x < result.width - pad; x++) {
    const i = 4 * (y * result.width + x);
    const sx = Math.floor((188 + (x - pad) / scale) * sw / width);
    const sy = Math.floor((60 + (y - pad) / scale) * sh / height);
    if (result.data[i] !== sx % 255 || result.data[i + 1] !== sy % 255) mismatches++;
  }
  expect(mismatches).toBe(0);
  const left = Math.floor(188 * sw / width), top = Math.floor(60 * sh / height);
  expect(getImageData).toHaveBeenCalledWith(left, top, sw - left, sh - top);
});
