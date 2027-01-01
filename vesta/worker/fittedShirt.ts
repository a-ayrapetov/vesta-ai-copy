import { aiOptions, canReviewImage, shirtEditor, type Photo } from "./ai";
import type { Env } from "./env";
import { toBase64 } from "./eyes";
import { save, type Picture } from "./pictures";

/** Only an opt-in fitting may call this editor. Return bytes for the usual checks.
 * Never persist the signed result link or expose it to the browser. */
export async function fittedShirt(env: Env, photo: Photo, shirt: Picture, signal: AbortSignal) {
  const options = aiOptions({ ...env, AI_GATEWAY: "vesta-fitting" });
  const response = await env.AI!.run(shirtEditor.id as any, {
    person_image: `data:${photo.contentType};base64,${photo.base64}`,
    garment_images: ["data:image/jpeg;base64," + toBase64([save(shirt)])],
    prompt: "Replace only the shirt with the product shown, preserving all other details of the original photograph and pose.",
    turbo: false, output_format: "jpg", output_quality: 96, preserve_input_size: true,
  } as any, options) as unknown as { result?: { image?: string }; image?: string };
  if (signal.aborted) throw signal.reason;
  const invalid = () => new Error("No usable shirt preview");
  if (!canReviewImage(response)) throw invalid();
  const url = response?.result?.image ?? response?.image;
  if (typeof url !== "string") throw invalid();
  if (url.startsWith("data:image/jpeg;base64,") && url.length < 5_500_000) return url.slice(23);
  if (url.length > 8192 || !URL.canParse(url)) throw invalid();
  const link = new URL(url);
  if (link.protocol !== "https:" || link.username || link.password || link.port ||
      !/^ai-gateway-outputs\.[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(link.hostname)) throw invalid();
  const res = await fetch(link.href, { redirect: "error", signal, cache: "no-store" });
  const maximum = 4 * 1024 * 1024;
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > maximum) {
    await res.body?.cancel();
    throw invalid();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if ((size += value.length) > maximum) {
      await reader.cancel();
      throw invalid();
    }
    chunks.push(value);
  }
  const result = toBase64(chunks);
  if (!result.startsWith("/9j/")) throw invalid();
  return result;
}
