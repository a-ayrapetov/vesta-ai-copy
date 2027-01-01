import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Item, Rail as RailData } from "../shared/types";
import { offerKey } from "../shared/offerKey";
import { lang, photoAt } from "./api";
import { guardOfferGap, offerName, OfferPhoto, OfferSummary, Steps } from "./Offers";
import { Hook, Icon } from "./icons";
import { useMine } from "./Mine";
import { LookSheet, Sheet } from "./Sheet";

const Open = createContext<(item: Item) => void>(() => {});
export const useOpenItem = () => useContext(Open);
const Wear = createContext<(look: Item[], originalCount?: number) => void>(() => {});
export const useWear = () => useContext(Wear);

/** Holds the one sheet: an item, or a whole look tried on. Anything inside can open it. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<Item | null>(null);
  const [look, setLook] = useState<{ items: Item[]; originalCount?: number } | null>(null);
  // Swiping back on an iPhone turns the page underneath; the sheet on top has to go with it. On Android, Back closes the sheet by itself
  useEffect(() => {
    const close = () => document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
    addEventListener("popstate", close);
    return () => removeEventListener("popstate", close);
  }, []);
  return (
    <Open.Provider value={setItem}>
      <Wear.Provider value={(items, originalCount) => setLook({ items, originalCount })}>
        {children}
        {item && <Sheet item={item} onItem={setItem} onClose={() => setItem(null)} />}
        {look && <LookSheet {...look} onClose={() => setLook(null)} />}
      </Wear.Provider>
    </Open.Provider>
  );
}

export function Card({ item, children, showSizes }: { item: Item; children?: ReactNode; showSizes?: boolean }) {
  const open = useOpenItem();
  const mine = useMine();
  const kept = mine.isSaved(item);
  const [saveProblem, setSaveProblem] = useState("");
  const own = item.owned && mine.closet.find((p) => p.id === item.id); // its photo is on this phone only
  return (
    <li className="card">
      {item.owned && children && <Hook />}
      <button className="card-open" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        open(item);
      }} disabled={item.owned}>
        <span className="card-photo">
          <OfferPhoto src={own ? own.image : photoAt(item.image, 400)} lazy />
        </span>
        <OfferSummary item={item} showSizes={showSizes} />
      </button>
      {!item.owned && (
        <button className="card-save" aria-pressed={kept} aria-label={`${kept ? "Remove from saved" : "Save"}: ${offerName(item)}`} onClick={() => void mine.toggleSaved(item).then(setSaveProblem)}>
          <Icon name="saved" filled={kept} />
        </button>
      )}
      {saveProblem && <p role="alert" className="problem">{saveProblem}</p>}
      {children}
    </li>
  );
}

export function Rail({ label, items, level = 3 }: RailData & { level?: 2 | 3 }) {
  const Heading = `h${level}` as const;
  const track = useRef<HTMLUListElement>(null);
  const [previous, setPrevious] = useState(false);
  const [next, setNext] = useState(false);
  useEffect(() => {
    const list = track.current!;
    const update = () => {
      setPrevious(list.scrollLeft > 1);
      setNext(list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(list);
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    list.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", update);
    };
  }, [items]);
  const move = (direction: number) => {
    const list = track.current!;
    const [a, b] = list.children;
    if (a && b) list.scrollBy(direction * (b.getBoundingClientRect().left - a.getBoundingClientRect().left), 0);
  };
  return (
    <section className="rail" onTouchEnd={guardOfferGap}>
      {(label || previous || next) && <div className="rail-heading">
        {label && <Heading lang={lang(label)}>{label}</Heading>}
        {(previous || next) && <Steps subject="item" previous={previous} next={next} move={move} />}
      </div>}
      <ul ref={track} className="track" tabIndex={0} aria-label={label || "Items"}>
        {items.map((item, index) => <Card key={index + ":" + offerKey(item)} item={item} />)}
      </ul>
    </section>
  );
}

/** Reserve the same space while Vesta is looking. */
export const EmptyRail = () => (
  <div className="rail" aria-hidden="true">
    <div className="track waiting">{Array.from({ length: 6 }, (_, i) => <div key={i} className="card"><div className="card-photo" /></div>)}</div>
  </div>
);
