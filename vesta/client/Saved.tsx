import { useEffect, useRef, useState } from "react";
import { specialistPhoto } from "../shared/specialist";
import { Link } from "wouter";
import type { Item } from "../shared/types";
import { offerSizes, offerKey as offer, legacyOffer, lookTotal } from "../shared/offerKey";
import { swimPiece } from "../shared/swim";
import { garmentOf } from "../worker/words";
import { money, photoAt } from "./api";
import { Card, useOpenItem, useWear } from "./Rail";
import { guardOfferGap, OfferColor, offerName, OfferPhoto } from "./Offers";
import { Icon } from "./icons";
import { useMine } from "./Mine";
import * as store from "./store";
import "./Saved.css";

export function competingPieces(chosen: Pick<Item, "name">[]) {
  const kinds = chosen.flatMap(({ name }) => {
    const swim = swimPiece(name);
    // A listing with unclear contents could overlap either half of the outfit.
    if (swim === "set" || swim === "uncertain") return ["top", "bottom"];
    const kind = swim ?? garmentOf(name);
    return kind === "accessory" || kind === "unknown" ? [] : [kind];
  });
  return new Set(kinds).size < kinds.length;
}

function price(items: Item[]) {
  const total = lookTotal(items);
  return total === undefined ? "Check prices" : money(total);
}

export function Saved({ message, savingOffer }: { message?: string; savingOffer?: boolean }) {
  const { ready, saved, problem, temporary } = useMine();
  const open = useOpenItem(), wear = useWear();
  const builder = useRef<HTMLElement>(null);
  const [looks, setLooks] = useState<store.Look[]>();
  const [active, setActive] = useState("");
  const [name, setName] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    void store.get<store.Look[]>("notes", store.LOOKS).then(list => setLooks(list ?? []), (e: Error) => setNotice(e.message));
  }, []);
  const available = new Map(saved.map(item => [offer(item), item]));
  for (const item of saved) available.set(legacyOffer(item), item);
  const chosen = keys.flatMap(key => available.get(key) ?? []);
  const selected = chosen.map(offer);
  const duplicate = competingPieces(chosen);
  const multiplePairs = duplicate && chosen.filter(item => garmentOf(item.name) === "hosiery").length > 1;
  const missingPhoto = chosen.some(item => (!item.image.startsWith("https://cdn.shopify.com/") && !specialistPhoto(item.image)) || item.name.length > 200);
  const toggle = (key: string) => {
    setNotice("");
    setRemoving(false);
    setKeys(selected.includes(key) ? selected.filter(id => id !== key) : [...selected, key]);
  };
  const edit = (look?: store.Look) => {
    setActive(look?.id ?? "");
    setKeys(look?.pieces ?? []);
    setName(look?.name ?? "");
    setRemoving(false);
    setNotice("");
  };
  const write = async (remove: boolean) => {
    if (busy || !looks || (!remove && (!chosen.length || !name.trim()))) return;
    setBusy(true);
    setNotice(remove ? "Removing look…" : "Saving look…");
    try {
      const previous = looks.find(look => look.id === active);
      const entry = { id: active || crypto.randomUUID(), name: name.trim(), pieces: selected };
      const result = await store.writeLook(previous, remove ? undefined : entry);
      setLooks(result.looks);
      if (!result.changed) {
        const latest = result.looks.find(look => look.id === active);
        edit(latest);
        setNotice(latest ? "This look changed in another tab. Review the latest version before editing it." :
          "This look was removed in another tab. Your changes weren't saved.");
        return;
      }
      edit(remove ? undefined : entry);
      setNotice(temporary ? (remove ? "Look removed from this tab." : "Look kept in this tab until you reload or close it.")
        : remove ? "Look removed. Your pieces are still saved." : active ? "Look updated." : "Look saved on this device.");
    } catch (error) {
      // Keep the draft, but a failed deletion needs a new confirmation.
      setRemoving(false);
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page saved-page" onTouchEnd={guardOfferGap}>
      <div className="saved-heading">
        <h1>Saved</h1>
        {ready && saved.length > 0 && <span>{saved.length} {saved.length === 1 ? "piece" : "pieces"}</span>}
      </div>
      {message && !problem && <p role="status" className="look-notice">{message}</p>}
      {problem && <p role="alert" className="problem">{problem}</p>}
      {ready && (saved.length > 0 || !!looks?.length) && (
        <section className="look-builder" aria-label="Outfit builder" aria-busy={busy} ref={builder} tabIndex={-1}>
          {!!looks?.length && <div className="look-list">
            <button className="button small" onClick={() => edit()} disabled={busy}>New look</button>
            {looks.map(look => <button key={look.id} className="button small" disabled={busy}
              aria-pressed={active === look.id} onClick={() => edit(look)}>{look.name}</button>)}
          </div>}
          <div className="look-title">
            <h2>{chosen.length ? "Shop the look" : "Build a look"}</h2>
            {!!chosen.length && !duplicate && <span aria-live="polite" aria-atomic="true">
              <span className="unseen">Outfit total </span>
              <strong className="look-total price">{price(chosen)}</strong>
            </span>}
          </div>
          {keys.length > chosen.length && <p className="problem">A piece is no longer in Saved. Add another or update the look without it.</p>}
          {chosen.length ? <>
            <ul className="look-pieces">
              {chosen.map(item => <li key={item.id}>
                <button aria-label={`View ${offerName(item)}`} onClick={event => {
                  event.currentTarget.focus({ preventScroll: true });
                  open(item);
                }}>
                  <span className="look-photo"><OfferPhoto src={photoAt(item.image, 400)} /></span>
                  <span className="look-piece-name">{item.name}<OfferColor item={item} /></span>
                  {item.store && <span className="look-store">{item.store}</span>}
                  <span className="look-offer">
                    <strong>{price([item])}</strong>
                    {item.sizes.length === 1 && <span className="look-piece-size">{offerSizes(item)}</span>}
                  </span>
                </button>
                <button className="look-take" disabled={busy} aria-label={`Take out ${offerName(item)}`} onClick={() => toggle(offer(item))}><Icon name="close" /></button>
              </li>)}
            </ul>
            <p className="quiet small-print">Saved prices exclude tax and shipping. Check the current price and select your size again at the store.</p>
            {!duplicate && !missingPhoto && <button type="button" className="button main small" onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              wear(chosen);
            }}><Icon name="photo" />Try on this look</button>}
            <form className="look-actions" onSubmit={e => { e.preventDefault(); void write(false); }}>
              <input aria-label="Look name" placeholder="Name your look" maxLength={48} value={name} readOnly={busy}
                onChange={e => { setName(e.target.value); setNotice(""); setRemoving(false); }} />
              <button className="button small" disabled={busy || !looks || !name.trim()}>{active ? "Update look" : "Save look"}</button>
            </form>
            {duplicate && <p className="quiet small-print" role="status">{multiplePairs
              ? "Choose one pair of stockings or tights. Take out the others using the × beside each pair. They’ll stay in Saved."
              : "Choose one piece of each kind to try on this look."}</p>}
            {missingPhoto && <p className="quiet small-print">One of these items is unavailable for try-on.</p>}
          </> : <p className="look-hint">Add up to four pieces to save or try on together.</p>}
          {active && <div className="look-delete">
            <button disabled={busy} onClick={() => removing ? void write(true) : setRemoving(true)}>{removing ? "Confirm removal" : "Delete look"}</button>
            {removing && <button disabled={busy} onClick={() => setRemoving(false)}>Cancel</button>}
          </div>}
        </section>
      )}
      {notice && <p role="status" className="look-notice">{notice}</p>}
      {!!chosen.length && <button className="look-review button small" onClick={() => {
        builder.current?.focus({ preventScroll: true });
        builder.current?.scrollIntoView({ block: "start" });
      }}>{duplicate ? (multiplePairs ? "Review and choose one pair" : "Review and choose pieces") :
        `Review ${chosen.length} ${chosen.length === 1 ? "piece" : "pieces"} for ${price(chosen)}`}</button>}
      {ready && !savingOffer && saved.length === 0 && (
        <>
          <p className="lead">Nothing here yet. Tap the tag on a piece to save it here and build a look.</p>
          <Link tabIndex={0} href="/" className="button main">Find something</Link>
        </>
      )}
      {ready && saved.length > 0 && <ul className="wall saved-pieces">{saved.map(item => {
        const key = offer(item), picked = selected.includes(key);
        return <Card key={item.id} item={item} showSizes>
          <button className="button small pick-piece" aria-pressed={picked}
            aria-label={`${picked ? "Remove from" : "Add to"} look: ${offerName(item)}`}
            disabled={busy || (!picked && chosen.length === 4)} onClick={() => toggle(key)}>
            <Icon name={picked ? "close" : "plus"} />{picked ? "In look" : "Add to look"}
          </button>
        </Card>;
      })}</ul>}
    </div>
  );
}
