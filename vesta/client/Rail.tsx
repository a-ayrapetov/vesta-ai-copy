import { createContext, useContext, useState, type ReactNode } from "react";
import type { Item, Rail as RailData } from "../shared/types";
import { money } from "./api";
import { Hook, Icon } from "./icons";
import { useSaved } from "./Saved.context";
import { Sheet } from "./Sheet";

const Open = createContext<(item: Item) => void>(() => {});
export const useOpenItem = () => useContext(Open);

/** Holds the one item sheet; any card inside can open it. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<Item | null>(null);
  return (
    <Open.Provider value={setItem}>
      {children}
      {item && <Sheet item={item} onItem={setItem} onClose={() => setItem(null)} />}
    </Open.Provider>
  );
}

export function Card({ item, children }: { item: Item; children?: ReactNode }) {
  const open = useOpenItem();
  const saved = useSaved();
  const kept = saved.has(item.id);
  return (
    <li className="card">
      <Hook />
      <button className="card-open" onClick={() => open(item)} disabled={item.owned}>
        <span className="card-photo">
          <img src={item.image} alt="" loading="lazy" width="200" height="260" />
          {item.priceCents !== undefined && <span className="price">{money(item.priceCents)}</span>}
        </span>
        <span className="card-name">{item.name}</span>
        {item.store && <span className="card-store">{item.store}</span>}
      </button>
      {!item.owned && (
        <button className="card-save" aria-pressed={kept} aria-label={`${kept ? "Remove from saved" : "Save"}: ${item.name}`} onClick={() => saved.toggle(item)}>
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
      {label && <Heading>{label}</Heading>}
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
