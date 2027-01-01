import { useEffect, useRef, useState } from "react";
import { offerSizes } from "../shared/offerKey";
import type { Item } from "../shared/types";
import { fitResults, photoAt } from "./api";
import { Icon } from "./icons";
import { useMine } from "./Mine";
import { guardOfferGap, OfferColor, offerName, offerPrice, OfferPhoto, OfferSummary, Steps } from "./Offers";
import { sellerFor, TryOn } from "./TryOn";

// React also delivers close events from the Android photo chooser to the containing dialog.
/** A whole look on the shopper's photo, one piece per garment. */
export function LookSheet({ items, originalCount, onClose }: { items: Item[]; originalCount?: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className="sheet narrow" aria-labelledby="sheet-name" onClose={(e) => { if (e.target === e.currentTarget) onClose(); }} onClick={(e) => e.target === dialog.current && dialog.current!.close()}>
      <div className="sheet-in">
        <button className="round sheet-close" aria-label="Close" onClick={() => dialog.current!.close()}><Icon name="close" /></button>
        <TryOn items={items} originalCount={originalCount} />
      </div>
    </dialog>
  );
}

function ProductPhotos({ item }: { item: Item }) {
  const gallery = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const photos = item.images.length ? item.images : [item.image];
  return (
    <div className="product-photos" role="group" aria-label="Photos" onTouchEnd={guardOfferGap}>
      <div className="gallery" ref={gallery} tabIndex={photos.length > 1 ? 0 : undefined}
        onScroll={({ currentTarget: el }) => setIndex(Math.round(el.scrollLeft / el.clientWidth))}>
        {photos.map((src, i) => <div key={i} className="photo-frame">
          <OfferPhoto src={photoAt(src, 900)} alt={i === 0 ? offerName(item) : `${offerName(item)}, photo ${i + 1}`} />
        </div>)}
      </div>
      {photos.length > 1 && <>
        <Steps subject="photo" previous={index > 0} next={index < photos.length - 1}
          move={direction => gallery.current!.scrollBy(direction * gallery.current!.clientWidth, 0)} />
        <span className="photo-number" role="status">{index + 1} / {photos.length}</span>
      </>}
    </div>
  );
}

export function Sheet({ item, onItem, onClose }: { item: Item; onItem: (item: Item) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mine = useMine();
  const [trying, setTrying] = useState(false);
  const [similar, setSimilar] = useState<Item[] | "loading" | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => dialog.current!.showModal(), []);
  useEffect(() => {
    setTrying(false);
    setSimilar(null);
    setProblem("");
  }, [item.id]);
  useEffect(() => {
    const sheet = dialog.current!;
    sheet.scrollTop = 0;
    // The previous item or fitting can take the focused button with it.
    sheet.querySelector<HTMLButtonElement>(".sheet-close")?.focus({ preventScroll: true });
  }, [item.id, trying]);

  const origin = useRef<Element | null>(null);
  const results = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!Array.isArray(similar) || trying) return;
    const heading = results.current;
    if (!heading || !dialog.current?.open) return;
    // A tap in mobile WebKit leaves focus on the previous control.
    if (document.activeElement !== origin.current && document.activeElement !== document.body) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "center" });
  }, [similar, trying]);

  const findSimilar = async () => {
    origin.current = document.activeElement;
    setSimilar("loading");
    setProblem("");
    try {
      setSimilar(await fitResults<Item[]>("similar", mine.fit, item.gid));
    } catch (e) {
      setSimilar(null);
      setProblem((e as Error).message);
    }
  };

  return (
    <dialog ref={dialog} className="sheet" aria-labelledby="sheet-name" onClose={(e) => { if (e.target === e.currentTarget) onClose(); }} onClick={(e) => e.target === dialog.current && dialog.current!.close()}>
      <div className="sheet-in">
        <button className="round sheet-close" aria-label="Close" onClick={() => dialog.current!.close()}><Icon name="close" /></button>
        {trying ? (
          <TryOn items={[item]} onBack={() => setTrying(false)} />
        ) : (
          <>
            <ProductPhotos key={item.id} item={item} />
            <div className="sheet-text">
              <h2 id="sheet-name">{item.name}</h2>
              <OfferColor item={item} />
              <p className="sheet-price">
                <span className="price">{item.priceCents !== undefined ? offerPrice(item) : "Check price"}</span>
                {item.store}
              </p>
              {item.sizes.length > 0 && <p className="sheet-sizes"><strong>{offerSizes(item, true)}</strong>{item.sizes.length !== 1 || item.listedSize === item.sizes[0] ? " · Check stock in store." : ""}</p>}
              {item.fitNote && <p className="fit-note">{item.fitNote}</p>}
              <div className="actions" onTouchEnd={guardOfferGap}>
                {sellerFor(item) ? <a tabIndex={0} className="button main" href={item.url} target="_blank" rel="noopener noreferrer">
                  {item.store ? `View at ${item.store}` : "View in store"}<span aria-hidden="true">↗</span>
                </a> : <p className="quiet">Store link unavailable.</p>}
                <button className="button fitting-action" onClick={() => setTrying(true)}><Icon name="photo" />Try it on</button>
                <button className="button" aria-pressed={mine.isSaved(item)} onClick={() => void mine.toggleSaved(item).then(setProblem)}><Icon name="saved" filled={mine.isSaved(item)} />{mine.isSaved(item) ? "Saved" : "Save"}</button>
                {item.gid && <button className="button similar-action" onClick={findSimilar} disabled={similar === "loading"}>{similar === "loading" ? "Looking" : "More like this"}</button>}
              </div>
              {problem && <p role="alert" className="problem">{problem}</p>}
              {item.rating && <p>Rated {item.rating.value} out of 5 by {item.rating.count} {item.rating.count === 1 ? "buyer" : "buyers"}.</p>}
              {item.about && <p className="about">{item.about}{item.about.length >= 400 ? "..." : ""}</p>}
            </div>
            {Array.isArray(similar) && (
              <section aria-live="polite" className="similar" onTouchEnd={guardOfferGap}>
                <h3 ref={results} tabIndex={-1}>{similar.length ? "More like this" : "Nothing close enough turned up"}</h3>
                <ul>
                  {similar.map((s) => (
                    <li key={s.id}>
                      <button onClick={() => onItem(s)}>
                        <span className="card-photo"><OfferPhoto src={photoAt(s.image, 400)} lazy /></span>
                        <OfferSummary item={s} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
