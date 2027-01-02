import { encode } from "fast-png";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { spentToday } from "../worker/data";
import { open, studioFrames } from "../worker/pictures";
import { isEyes, isTryOn, PHOTO, says, server, stopServer, type AiCall } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

// A dark silhouette with sleeves, a contrasting detail and white studio margins.
function listing(shade: number, margin = 50) {
  const size = 240;
  const data = new Uint8Array(size * size * 3).fill(255);
  for (let y = margin; y < size - margin; y++) for (let x = margin; x < size - margin; x++) {
    if (y > size * 0.55 && (x < margin + 22 || x >= size - margin - 22)) continue;
    const i = 3 * (y * size + x);
    data.fill(x > 110 && x < 130 && y < 100 ? 200 : shade, i, i + 3);
  }
  return encode({ width: size, height: size, channels: 3, data });
}

const shirt = "Printed T-shirt", legs = "Opaque diamond tights";
type Scores = Record<string, number | undefined>;
async function run(names: string[], first: Scores, second: Scores = {}, margin = 50) {
  const photos = names.map(name => listing(name === shirt ? 24 : 75, margin));
  let count = 0, fetched = 0;
  const { browser, aiCalls, env } = await server({
    image: () => new Response(new Uint8Array(photos[fetched++]), { headers: { "content-type": "image/png" } }),
    ai(call) {
      if (isTryOn(call)) {
        count++;
        return { image: PHOTO.split(",")[1] };
      }
      if (!isEyes(call)) return /every hand/i.test(call.input.messages[0].content)
        ? says({ hands: ["left", "right"] })
        : says({ subjects: "one", head: { left: 30, right: 70, top: 4, bottom: 24 }, hips: true, feet: true });
      const review: Scores = (call.input.questions.same || call.input.questions.match3) ? count === 1 ? first : second : {};
      const answers = Object.fromEntries(Object.keys(call.input.questions).map(id => [id, {
        type: "noul", noul: id in review ? review[id] : /^(bare|minor|shoes|hat|slim|undressed|swim)/.test(id) ? 0.01 : 0.99,
      }]));
      return { answers, usage: { input_tokens: 1000 } };
    },
  });
  const garments = names.map((name, i) => ({ name, image: `https://cdn.shopify.com/${i}.png` }));
  const answer = await (await browser()).send("POST", "/api/tryon", { photo: PHOTO, garments });
  const draws = aiCalls.filter(isTryOn);
  return {
    answer, photos, draws, models: draws.map(c => c.model.split("-").at(-1)),
    checks: aiCalls.filter(c => isEyes(c) && c.input.questions.same),
    cost: await spentToday(env.DB),
  };
}

async function form(call: AiCall) {
  const { body, contentType } = call.input.multipart;
  return new Response(body, { headers: { "content-type": contentType } }).formData();
}
async function pixels(f: FormData, i: number) {
  return new Uint8Array(await (f.get(`input_image_${i}`) as Blob).arrayBuffer());
}
function swatchWidth(bytes: Uint8Array) {
  const { data, width, height } = open(bytes);
  expect(Math.max(width, height)).toBeLessThan(512);
  const row = 4 * width * Math.floor(height / 2);
  let dark = 0;
  for (let x = 0; x < width; x++) if (data[row + 4 * x] < 128) dark++;
  return dark;
}

test.each([
  { names: [shirt, legs], issue: "print3", index: 2 },
  { names: [legs, shirt], issue: "print4", index: 3 },
  { names: [shirt, legs], issue: "legs4", index: 3 },
  { names: [legs, shirt], issue: "legs3", index: 2 },
])("only refocus the missing $issue on the second cheap draw", async ({ names, issue, index }) => {
  const { answer, photos, draws, models, cost, checks } = await run(names, { [issue]: 0.84 });
  expect(answer.status).toBe(200);
  expect(models).toEqual(["4b", "4b"]);
  expect(checks).toHaveLength(2);
  for (const c of checks) {
    expect(c.input.images.slice(2).map((p: { base64: string }) => p.base64)).toEqual(photos.map(p => Buffer.from(p).toString("base64")));
  }
  // Two conservative 4B reservations plus three text calls and four Clef reviews.
  expect(cost).toBeCloseTo((4000 + 3 * 420 + 4 * 240) / 1e6, 7);
  const [a, b] = await Promise.all(draws.map(form));
  for (let i = 0; i < 4; i++) {
    const before = await pixels(a, i), after = await pixels(b, i);
    if (i !== index) expect(Buffer.compare(before, after)).toBe(0);
    else {
      const initial = swatchWidth(before);
      expect(initial).toBeGreaterThan(360); // Uncropped reference was ~298 pixels wide.
      expect(swatchWidth(after)).toBeGreaterThan(initial * 1.10);
    }
  }
  expect(b.get("prompt")).toContain(`detail in image ${index}`);
});

test.each([{ match3: 0.8 }, { face: 0.8 }, { pose: 0.79 }, { legs4: 0.8 }, { slim: 0.51 }])(
  "a broader mismatch keeps the stronger editor %j", async fault => {
    expect((await run([shirt, legs], { print3: 0.8, ...fault })).models).toEqual(["4b", "9b"]);
  });
test("without a better view of the product, keep the stronger editor", async () => {
  expect((await run([shirt], { print3: 0.8 }, {}, 0)).models).toEqual(["4b", "9b"]);
});
test.each([{ print3: 0.84 }, { face: 0.84 }, { covered: 0.89 }, { pose: 0.79 }, { legs4: undefined }])(
  "a second failed review is never delivered or bought again %j", async fault => {
    const { answer, models } = await run([shirt, legs], { print3: 0.84 }, fault);
    expect(models).toEqual(["4b", "4b"]);
    expect(answer.status).toBe(503);
  });
test("never crop edge detail, a tiny isolated logo or a non-white backdrop", () => {
  expect(studioFrames(open(listing(30, 0)))).toBeUndefined();
  expect(studioFrames(open(listing(30, 100)))).toBeUndefined();
  const p = open(listing(30));
  p.data[0] = 254;
  expect(studioFrames(p)).toBeUndefined();
  p.data.fill(175);
  expect(studioFrames(p)).toBeUndefined();
});

test("a sparse print or outline is not enough to locate the whole product", () => {
  const p = open(listing(25));
  for (let y = 53; y < 187; y++) p.data.fill(255, 4 * (y * p.width + 53), 4 * (y * p.width + 187));
  expect(studioFrames(p)).toBeUndefined();
});

test.each([252, 254, 255])("a pale garment (%i) cannot be reduced to a large central print", shade => {
  const p = open(listing(25, 60));
  for (let y = 20; y < 220; y++) for (let x = 20; x < 220; x++) {
    const i = 4 * (y * p.width + x);
    p.data.fill(x >= 60 && x < 180 && y >= 60 && y < 180 ? 25 : shade, i, i + 3);
  }
  expect(studioFrames(p)).toBeUndefined();
});
