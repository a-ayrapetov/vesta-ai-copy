import type { ChatEvent, ChatRequest, Item, Turn } from "../shared/types";

async function send(method: string, path: string, body?: unknown, accept = "application/json", signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { method, headers: { accept, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal });
  } catch {
    throw new Error("No connection. Check your internet and try again.");
  }
  if (res.ok) return res;
  const { message } = (await res.json().catch(() => ({}))) as { message?: string };
  throw new Error(message || "Something broke. Try again.");
}

export const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => (await send(method, path, body)).json();

/** The shopper's photo, dressed in these pieces. The caller frees the address when done. */
export async function wear(photo: string, items: Item[], signal?: AbortSignal): Promise<{ address: string; picture: Blob; note: string }> {
  const res = await send("POST", "tryon", { photo, garments: items.map((i) => ({ name: i.name, image: i.image })) }, "image/*", signal);
  const blob = await res.blob();
  return { address: URL.createObjectURL(blob), picture: blob, note: res.headers.get("x-vesta-note") ?? "" };
}

/** Sends a message; `onLooking` runs as soon as Vesta knows what she is searching for. */
export async function chat(request: ChatRequest, onLooking: (labels: string[]) => void): Promise<Turn & { chatId: string }> {
  const res = await send("POST", "chat", request, "application/x-ndjson");
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  for (;;) {
    const { value, done } = await reader.read();
    waiting += value ?? "";
    const lines = waiting.split("\n");
    waiting = lines.pop()!;
    for (const line of lines.filter(Boolean)) {
      const event: ChatEvent = JSON.parse(line);
      if (event.step === "looking") onLooking(event.labels);
      else if (event.step === "done") return event;
      else throw new Error(event.message);
    }
    if (done) throw new Error("The answer was cut off. Send that again.");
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

export const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Opened from its own icon, not in a browser. */
export const IN_APP = matchMedia("(display-mode: standalone)").matches;

/** The font draws Cyrillic the Bulgarian way unless told the text is Russian. */
export const lang = (text: string) => (/[а-яё]/i.test(text) ? "ru" : undefined);

export const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
