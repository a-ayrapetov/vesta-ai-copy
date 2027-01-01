import type { Item } from "../shared/types";

export type Preview = { picture: Blob; note: string };
const lifetime = 10 * 60 * 1000;

// Legacy replies can lack proof of what was rendered. They have no shortcut.
export function replayable(res: Response, count: number, pruna: boolean) {
  const editor = res.headers.get("x-vesta-editor");
  return res.status === 200 && count > 0 && count <= 4 &&
    !res.headers.has("x-vesta-review") && !res.headers.has("content-range") &&
    /^image\/(jpeg|png)$/i.test(res.headers.get("content-type") ?? "") &&
    (editor === "flux" || (editor === "pruna" && pruna && count === 1)) &&
    res.headers.get("x-vesta-included") === Array.from({length:count}, (_,i) => i).join(",");
}

// Retain one finished preview only. The caller owns the current tab photo.
// Never store the input, a provider URL, an upload choice or a failed edit.
export function recentFitting() {
  let recent: { look: string; until: number; preview: Preview } | undefined;
  let release: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  const clear = () => {
    revision++;
    clearTimeout(release);
    recent = undefined;
  };
  return {
    clear,
    generation: () => revision,
    keep(items: Item[], result: Preview & { included: Item[] }, started = revision) {
      if (started !== revision) return;
      clear();
      if (!items.length || items.length !== result.included.length ||
          !items.every((item,i) => item === result.included[i]) || !result.picture.size) return;
      const { picture, note } = result;
      recent = { look: JSON.stringify(items), until: Date.now() + lifetime, preview: { picture, note } };
      release = setTimeout(clear, lifetime);
    },
    get(items: Item[]) {
      if (recent && recent.until <= Date.now()) clear();
      return recent?.look === JSON.stringify(items) ? recent.preview : undefined;
    },
  };
}
