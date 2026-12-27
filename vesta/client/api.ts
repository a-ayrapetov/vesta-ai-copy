import { visitorScope } from "./workspace";
import type { ChatEvent, ChatRequest, Item, Turn } from "../shared/types";

/** No connection, or one that never answers, as in a tunnel. Then the same thing can simply be sent again later. */
export class Offline extends Error {
  constructor() { super("No connection. Check your internet and try again."); }
}
const PATIENCE_MS = 75_000;

async function send(method: string, path: string, body?: unknown, accept = "application/json", stop?: AbortSignal, patience = PATIENCE_MS): Promise<Response> {
  let res: Response;
  const signal = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(patience), ...(stop ? [stop] : [])]) : stop;
  try {
    res = await fetch(`/api/${path}`, { method, headers: { accept, ...(visitorScope ? { "x-vesta-visitor": visitorScope } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal });
  } catch {
    throw new Offline();
  }
  if (res.ok) return res;
  const { message } = (await res.json().catch(() => ({}))) as { message?: string };
  throw new Error(message || "Something broke. Try again.");
}

/** The sign-in page of a hotel's or a train's wifi answers everything with a page of its own. That is no connection. */
export const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => (await send(method, path, body)).json().catch(() => { throw new Offline(); }) as Promise<T>;

/** The shopper's photo, dressed in these pieces. The caller frees the address when done. */
export async function wear(photo: string, items: Item[], signal?: AbortSignal): Promise<{ address: string; picture: Blob; note: string }> {
  const res = await send("POST", "tryon", { photo, garments: items.map((i) => ({ name: i.name, image: i.image })) }, "image/*", signal);
  const blob = await res.blob().catch(() => { throw new Offline(); });
  if (!blob.type.startsWith("image/")) throw new Offline();
  return { address: URL.createObjectURL(blob), picture: blob, note: res.headers.get("x-vesta-note") ?? "" };
}

/** Sends a message; `onLooking` runs as soon as Vesta knows what she is searching for. */
export async function chat(request: Omit<ChatRequest, "chatId"> & { mine: object; retryWithoutAI?: boolean }, onLooking: (labels: string[]) => void): Promise<Turn> {
  const res = await send("POST", "chat", request, "application/x-ndjson", undefined, 45_000);
  return readTurn(res, onLooking);
}

/** Only the typed words go to the store. Never fall back to the stylist. */
export async function searchStores(message: string): Promise<Turn> {
  return readTurn(await send("POST", "search", { message }, "application/x-ndjson", undefined, 45_000));
}

async function readTurn(res: Response, onLooking?: (labels: string[]) => void): Promise<Turn> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  for (;;) {
    const { value, done } = await reader.read().catch(() => { throw new Offline(); });
    waiting += value ?? "";
    const lines = waiting.split("\n");
    waiting = lines.pop()!;
    for (const line of lines.filter(Boolean)) {
      let event: ChatEvent;
      try { event = JSON.parse(line); } catch { throw new Offline(); }
      if (event.step === "looking") onLooking?.(event.labels);
      else if (event.step === "done") {
        const { ask, reply, rails, seen, you, again } = event;
        return { ask, reply, rails, ...(seen ? { seen } : {}), ...(you ? { you } : {}), ...(again === undefined ? {} : { again }) };
      }
      else throw new Error(event.message);
    }
    if (done) throw new Offline();
  }
}

/** A phone photo is several megabytes; this keeps what matters and the right way up. */
export async function shrink(file: File, max = 1200): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This browser can't open that photo. Use a JPEG or PNG.");
  }
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#fff"; // a cut-out PNG would turn black as JPEG
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export const photoFrom = (file: Blob): Promise<string> => new Promise((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => fail(new Error("That photo can't be read."));
  reader.readAsDataURL(file);
});
export const fileFrom = async (dataUrl: string): Promise<Blob> => {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/jpeg" });
};
/** A store photo no wider than it is shown: 30 KB instead of megabytes, and small enough to keep for later. */
export const photoAt = (address: string, width: number): string => {
  if (!address.startsWith("https://cdn.shopify.com/")) return address;
  const url = new URL(address);
  url.searchParams.set("width", String(width));
  return url.href;
};

export const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Opened from its own icon, not in a browser. */
export const IN_APP = matchMedia("(display-mode: standalone)").matches;

/** The font draws Cyrillic the Bulgarian way unless told the text is Russian. */
export const lang = (text: string) => (/[а-яё]/i.test(text) ? "ru" : undefined);

export const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
