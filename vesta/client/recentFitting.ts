import type { Item } from "../shared/types";

export type Preview = { picture: Blob; note: string };
const lifetime = 10 * 60 * 1000;

// Retain one finished preview only. The caller owns the current tab photo.
// Never store the input, a provider URL, an upload choice or a failed edit.
export function recentFitting() {
  let recent: { look: string; until: number; preview: Preview } | undefined;
  let release: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(release);
    recent = undefined;
  };
  return {
    clear,
    keep(items: Item[], result: Preview & { included: Item[] }) {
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
