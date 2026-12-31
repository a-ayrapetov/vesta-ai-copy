import { useState, type TouchEvent } from "react";
import { offerSizes } from "../shared/offerKey";
import type { Item } from "../shared/types";
import { money } from "./api";
import "./Offers.css";

/** Touch target adjustment can otherwise turn empty gutters into a nearby Save or store visit. */
export function guardOfferGap(event: TouchEvent<HTMLElement>) {
  if (!event.cancelable || event.changedTouches.length !== 1 || event.touches.length) return;
  const { clientX, clientY } = event.changedTouches[0];
  const hit = document.elementFromPoint(clientX, clientY);
  if (hit && event.currentTarget.contains(hit) && !hit.closest("button, a, input, label")) event.preventDefault();
}

export function OfferPhoto({ src, alt = "", lazy }: { src: string; alt?: string; lazy?: boolean }) {
  const [failed, setFailed] = useState("");
  return src && src !== failed
    ? <img src={src} alt={alt} loading={lazy ? "lazy" : "eager"} onError={() => setFailed(src)} />
    : <span className="no-photo">Photo unavailable</span>;
}

/** A product title can describe another color. Keep the seller’s offer distinct. */
export function offerName(item: Pick<Item, "name" | "listedColor">) {
  return item.listedColor ? item.name + ", Color " + item.listedColor : item.name;
}

export function OfferColor({ item }: { item: Item }) {
  return item.listedColor ? <span className="offer-color">Color {item.listedColor}</span> : null;
}

export function offerPrice(item: Item) {
  if (item.priceCents === undefined) return "Check price";
  return (item.sellerId === "rusclothing" && !item.listedSize ? "From " : "") + money(item.priceCents);
}

/** A listed size is not a selection or a promise of stock. */
export function OfferSummary({ item, showSizes }: { item: Item; showSizes?: boolean }) {
  const sizes = offerSizes(item, showSizes);
  return (
    <>
      {(item.priceCents !== undefined || sizes) && <span className="offer-line">
        {item.priceCents !== undefined && <span className="price">{offerPrice(item)}</span>}
        {sizes && <span className="card-sizes">{sizes}</span>}
      </span>}
      <span className="card-name">{item.name}</span>
      <OfferColor item={item} />
      {item.store && <span className="card-store">{item.store}</span>}
    </>
  );
}

interface Steps {
  subject: "item" | "photo";
  previous: boolean;
  next: boolean;
  move: (direction: number) => void;
}

/** Keep keyboard focus on the same arrow when the shopper reaches an end. */
export function Steps({ subject, previous, next, move }: Steps) {
  return (
    <div className="offer-steps">
      {[-1, 1].map(direction => {
        const enabled = direction < 0 ? previous : next;
        return <button key={direction} aria-label={`${direction < 0 ? "Previous" : "Next"} ${subject}`}
          aria-disabled={!enabled} onClick={() => enabled && move(direction)}>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d={direction < 0 ? "M13 3l-7 7 7 7" : "M7 3l7 7-7 7"} fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>;
      })}
    </div>
  );
}
