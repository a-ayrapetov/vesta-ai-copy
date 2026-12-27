import { useEffect, useRef, useState } from "react";
import type { Item } from "../shared/types";
import { api, money, photoAt } from "./api";
import { Icon } from "./icons";
import { useMine } from "./Mine";
import { TryOn } from "./TryOn";

// React also delivers close events from the Android photo chooser to the containing dialog.
/** A whole look on the shopper's photo, one piece per garment. */
export function LookSheet({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className="sheet narrow" aria-labelledby="sheet-name" onClose={(e) => { if (e.target === e.currentTarget) onClose(); }} onClick={(e) => e.target === dialog.current && dialog.current!.close()}>
      <div className="sheet-in">
        <button className="round sheet-close" aria-label="Close" onClick={() => dialog.current!.close()}><Icon name="close" /></button>
        <TryOn items={items} />
      </div>
    </dialog>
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
    dialog.current!.scrollTop = 0;
  }, [item.id]);

  const findSimilar = async () => {
    setSimilar("loading");
    setProblem("");
    try {
      setSimilar(await api<Item[]>("POST", "similar", { gid: item.gid, fit: mine.fit }));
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
            <div className="gallery" tabIndex={0} aria-label="Photos">
              {item.images.map((src, i) => <img key={src} src={photoAt(src, 900)} alt={i === 0 ? item.name : `${item.name}, photo ${i + 1}`} />)}
            </div>
            <div className="sheet-text">
              <h2 id="sheet-name">{item.name}</h2>
              <p className="sheet-price">{item.priceCents !== undefined && <span className="price">{money(item.priceCents)}</span>} at {item.store}</p>
              {item.sizes.length > 0 && <p className="sheet-sizes"><strong>Sizes listed:</strong> {item.sizes.join(", ")}. Check stock in store.</p>}
              {item.fitNote && <p className="fit-note">{item.fitNote}</p>}
              <div className="actions">
                <a tabIndex={0} className="button main" href={item.url} target="_blank" rel="noopener noreferrer">Buy at {item.store}</a>
                <button className="button" aria-pressed={mine.isSaved(item.id)} onClick={() => mine.toggleSaved(item)}>{mine.isSaved(item.id) ? "Saved" : "Save"}</button>
                <button className="button" onClick={() => setTrying(true)}><Icon name="photo" />Try it on</button>
                {item.gid && <button className="button" onClick={findSimilar} disabled={similar === "loading"}>{similar === "loading" ? "Looking" : "More like this"}</button>}
              </div>
              {problem && <p role="alert" className="problem">{problem}</p>}
              {item.rating && <p>Rated {item.rating.value} out of 5 by {item.rating.count} {item.rating.count === 1 ? "buyer" : "buyers"}.</p>}
              {item.about && <p className="about">{item.about}{item.about.length >= 400 ? "..." : ""}</p>}
            </div>
            {Array.isArray(similar) && (
              <section className="similar">
                <h3>{similar.length ? "More like this" : "Nothing close enough turned up"}</h3>
                <ul>
                  {similar.map((s) => (
                    <li key={s.id}>
                      <button onClick={() => onItem(s)}>
                        <span className="card-photo"><img src={photoAt(s.image, 400)} alt="" loading="lazy" />{s.priceCents !== undefined && <span className="price">{money(s.priceCents)}</span>}</span>
                        <span className="card-name">{s.name}</span>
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
