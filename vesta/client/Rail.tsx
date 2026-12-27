import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Item, Rail as RailData } from "../shared/types";
import { lang, money, photoAt } from "./api";
import { Hook, Icon } from "./icons";
import { useMine } from "./Mine";
import { LookSheet, Sheet } from "./Sheet";

const Open = createContext<(item: Item) => void>(() => {});
export const useOpenItem = () => useContext(Open);
const Wear = createContext<(look: Item[]) => void>(() => {});
export const useWear = () => useContext(Wear);

/** Holds the one sheet: an item, or a whole look tried on. Anything inside can open it. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<Item | null>(null);
  const [look, setLook] = useState<Item[] | null>(null);
  // Swiping back on an iPhone turns the page underneath; the sheet on top has to go with it. On Android, Back closes the sheet by itself
  useEffect(() => {
    const close = () => document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
    addEventListener("popstate", close);
    return () => removeEventListener("popstate", close);
  }, []);
  return (
    <Open.Provider value={setItem}>
      <Wear.Provider value={setLook}>
        {children}
        {item && <Sheet item={item} onItem={setItem} onClose={() => setItem(null)} />}
        {look && <LookSheet items={look} onClose={() => setLook(null)} />}
      </Wear.Provider>
    </Open.Provider>
  );
}

export function Card({ item, children, showSizes }: { item: Item; children?: ReactNode; showSizes?: boolean }) {
  const open = useOpenItem();
  const mine = useMine();
  const kept = mine.isSaved(item.id);
  const own = item.owned && mine.closet.find((p) => p.id === item.id); // its photo is on this phone only
  return (
    <li className="card">
      <Hook />
      <button className="card-open" onClick={() => open(item)} disabled={item.owned}>
        <span className="card-photo">
          <img src={own ? own.image : photoAt(item.image, 400)} alt="" loading="lazy" width="200" height="260" />
          {item.priceCents !== undefined && <span className="price">{money(item.priceCents)}</span>}
        </span>
        <span className="card-name">{item.name}</span>
        {item.store && <span className="card-store">{item.store}</span>}
        {showSizes && item.sizes.length > 0 && <span className="card-sizes">Listed {item.sizes.length === 1 ? "size" : "sizes"} {item.sizes.join(", ")}</span>}
      </button>
      {!item.owned && (
        <button className="card-save" aria-pressed={kept} aria-label={`${kept ? "Remove from saved" : "Save"}: ${item.name}`} onClick={() => mine.toggleSaved(item)}>
          <Icon name="saved" filled={kept} />
        </button>
      )}
      {children}
    </li>
  );
}

export function Rail({ label, items, level = 3 }: RailData & { level?: 2 | 3 }) {
  const Heading = `h${level}` as const;
  return (
    <section className="rail">
      {label && <Heading lang={lang(label)}>{label}</Heading>}
      <ul className="track" tabIndex={0} aria-label={label || "Items"}>
        {items.map((item) => <Card key={item.id} item={item} />)}
      </ul>
    </section>
  );
}

/** Empty hangers, while Vesta is looking. */
export const EmptyRail = () => (
  <div className="rail" aria-hidden="true">
    <div className="track waiting">{Array.from({ length: 6 }, (_, i) => <div key={i} className="card"><Hook /><div className="card-photo" /></div>)}</div>
  </div>
);
