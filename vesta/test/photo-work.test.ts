import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("@mediapipe/tasks-vision", () => ({
  PoseLandmarker: { createFromOptions: create },
  FaceDetector: { createFromOptions: async () => ({ detect: () => ({ detections: [] }) }) },
}));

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

// Synthetic file type boxes and a simulated browser decoder. No actual HEIC pixels.
function fileTypeBox(major: string, compatible = "", size = 16 + compatible.length) {
  const bytes = new TextEncoder().encode("....ftyp" + major + "\0\0\0\0" + compatible + "....meta");
  new DataView(bytes.buffer).setUint32(0, size);
  return bytes;
}

test.each([
  ["heic", "mif1", "image/heic"], ["heix", "mif1", ""], ["mif1", "miafheic", "application/octet-stream"],
])("HEIC fallback: decode a %s still locally, release on success, failure and cancellation", async (brand, compatible, type) => {
  const { drawPhoto } = await import("../client/photoCanvas");
  const file = new File([fileTypeBox(brand, compatible)], "photo.bin", { type });
  const error = new Error("Bitmap unavailable");
  const decode = vi.fn().mockResolvedValue(undefined), remove = vi.fn(), draw = vi.fn();
  const createObjectURL = vi.fn(() => "blob:local"), revokeObjectURL = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(error));
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  vi.stubGlobal("Image", class {
    naturalWidth = 390; naturalHeight = 720; decode = decode; removeAttribute = remove;
  });
  await drawPhoto(file, draw);
  expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: "image/heic", size: file.size }));
  expect(draw).toHaveBeenCalledWith(expect.objectContaining({ src: "blob:local" }), 390, 720);
  decode.mockRejectedValueOnce(new Error("Unsupported codec"));
  await expect(drawPhoto(file, draw)).rejects.toBe(error);
  const stop = new AbortController();
  decode.mockImplementationOnce(async () => stop.abort());
  await expect(drawPhoto(file, draw, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(remove).toHaveBeenCalledWith("src");
  expect(draw).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledTimes(3);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:local");
});

test("HEIC fallback: reject a misleading filename, other containers and malformed brands before decoding", async () => {
  const { drawPhoto } = await import("../client/photoCanvas");
  const error = new Error("Bitmap unavailable"), createObjectURL = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(error));
  vi.stubGlobal("URL", { createObjectURL });
  const wrongBox = fileTypeBox("heic");
  wrongBox[4] = 0;
  const minorVersion = fileTypeBox("mif1");
  minorVersion.set(new TextEncoder().encode("heic"), 12);
  for (const bytes of [
    "<svg/>", wrongBox, minorVersion, fileTypeBox("heic").slice(0, 12), fileTypeBox("heic", "", 128),
    fileTypeBox("heic", "", 17), fileTypeBox("mif1", "heic", 16), fileTypeBox("mif1", "avif"),
    fileTypeBox("mp42", "heic"), fileTypeBox("hevc"), fileTypeBox("avif", "mif1"),
  ]) {
    const file = new File([bytes], "fake.heic", { type: "image/heic" });
    await expect(drawPhoto(file, vi.fn())).rejects.toBe(error);
  }
  expect(createObjectURL).not.toHaveBeenCalled();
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
  const cols = Math.round(60 * scale), start = Math.floor((result.width - cols) / 2);
  expect(result.height).toBe(Math.round(100 * scale) + pad);
  expect(result.width).toBe(Math.ceil((result.height + pad) * .75));
  let mismatches = 0;
  for (let y = pad; y < result.height; y++) for (let x = start; x < start+cols; x++) {
    const i = 4 * (y * result.width + x);
    const sx = Math.floor((188 + (x - start) / scale) * sw / width);
    const sy = Math.floor((60 + (y - pad) / scale) * sh / height);
    if (result.data[i] !== sx % 255 || result.data[i + 1] !== sy % 255) mismatches++;
  }
  expect(mismatches).toBe(0);
  const left = Math.floor(188 * sw / width), top = Math.floor(60 * sh / height);
  expect(getImageData).toHaveBeenCalledWith(left, top, sw - left, sh - top);
});
