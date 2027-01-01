import { useEffect, useRef, useState } from "react";
import { retryOutline } from "./sellerFrame";
import { offerSizes } from "../shared/offerKey";
import type { Item } from "../shared/types";
import { OfferColor, offerName, offerPrice } from "./Offers";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { garmentOf } from "../worker/words";
import { canSketch } from "./fittingShape";
import { LocalFitting } from "./LocalFitting";
import { recentFitting, type Preview } from "./recentFitting";
import { PersonPicker } from "./PersonPicker";
import { ANDROID_APP, fileFrom, IPHONE, Offline, photoAt, PhotoReviewRequired, shrink, wear } from "./api";
import * as store from "./store";

/** The shopper's photo as a data URL, kept until the page closes, so nobody has to choose it twice. On the phone for longer only if they say so. */
// Once kept, the device store owns the photo. Never resurrect it from tab memory.
let me: string | undefined;
const recent = recentFitting();
if (typeof window !== "undefined") window.addEventListener("pagehide", recent.clear);
export const rememberMe = (photo: string | undefined) => {
  if (photo !== me) recent.clear();
  me = photo;
};

export function sellerFor(item: Item) {
  if (item.owned || !item.url) return;
  try {
    const url = new URL(item.url);
    if (url.protocol === "https:" && !url.username && !url.password) return item.store || url.hostname;
  } catch { /* Keep the piece visible even if its store link is missing. */ }
}

/** Worker positions refer to the submitted subset. Map them back to the open list.
 * Keep product names local, including when two pieces share a store URL or ID. */
function selectionProblem(message: string, slots: number[], chosen: Item[], rows: number[]) {
  if (slots.some(slot => slot > chosen.length)) return "I couldn't identify the unavailable piece. Review your selection again.";
  const labels = slots.map(slot => {
    const item = chosen[slot - 1];
    const size = offerSizes(item, true);
    return "Piece " + rows[slot - 1] + " · " + offerName(item) + (size ? " · " + size : "") + (item.store ? " · " + item.store : "");
  });
  const reason = message.replace(/^Pieces? [0-9, ]+ unavailable[.]\s*/i, "");
  const next = slots.length === chosen.length
    ? "A store photo didn't load. Close the preview to return to your pieces and choose a replacement."
    : reason;
  return "Unavailable: " + labels.join("; ") + ". " + next;
}

/** Local comparison uses the two originals. A rejected render is never shown. */
function PhotoComparison({ photo, items }: { photo: string; items: Item[] }) {
  const [index, setIndex] = useState<number>();
  const open = index !== undefined;
  const item = items[index ?? 0];
  return (
    <div className="compare-fitting">
      <button type="button" className="button" aria-expanded={open} onClick={() => setIndex(open ? undefined : 0)}>
        {open ? "Hide comparison" : "Compare with my photo"}
      </button>
      {open && <section aria-label="Photo comparison">
        <figure><img src={photo} alt="Your original photo" /><figcaption>You</figcaption></figure>
        <figure><img src={photoAt(item.image, 180)} alt={offerName(item)} /><figcaption>Store photo</figcaption></figure>
        <div className="compare-caption" aria-live="polite" aria-atomic="true">
          {items.length > 1 && <span>Piece {(index ?? 0) + 1} of {items.length} · </span>}
          <strong>{offerName(item)}</strong>
          <OfferColor item={item} />
        </div>
        {items.length > 1 && <button type="button" className="button"
          onClick={() => setIndex(current => ((current ?? 0) + 1) % items.length)}>Next piece</button>}
        <p>Original photos. Comparing them here doesn’t send your photo again.</p>
      </section>}
    </div>
  );
}

export function fittingCount(count: number, original: number, finished = false) {
  return count + " of " + original + (finished ? " pieces shown" : " selected");
}

export function TryOn({ items, originalCount = items.length, onBack }: { items: Item[]; originalCount?: number; onBack?: () => void }) {
  const [mode, setMode] = useState<"camera" | "avatar">();
  // Review saved photos again before sending.
  const [last, setLast] = useState<string>();
  // Positions are fixed for this open look. Different variants can share a product ID.
  const [excluded, setExcluded] = useState<number[]>([]);
  const rows = items.flatMap((_, index) => excluded.includes(index) ? [] : [index + 1]);
  const selected = rows.map(row => items[row - 1]);
  // A send belongs to one confirmed photo and piece list. Editing the list cannot trigger it.
  const [request, setRequest] = useState<{ photo: string; items: Item[]; rows: number[]; allowBasics: boolean; allowPruna: boolean; tryOutline?: boolean; savedSource?: string; local?: Preview }>();
  const photo = request?.photo;
  const [picture, setPicture] = useState<string>();
  const [made, setMade] = useState<File>();
  const [includedItems, setIncludedItems] = useState<Item[]>([]);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const refusal = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (problem) refusal.current?.focus();
  }, [problem]);
  const [retry, setRetry] = useState<"offline" | "review" | "selection" | "isolate" | "front" | "local">();
  const [solo, setSolo] = useState<{ original: File; preview: string; prior?: string }>();
  const [reading, setReading] = useState(false);
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);
  const [saved, setSaved] = useState<string>();
  const [writing, setWriting] = useState(false);
  const [canSave, setCanSave] = useState(false);
  const [storageIssue, setStorageIssue] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([store.temporary, store.get<string>("notes", "me")]).then(([temporary, prior]) => {
      if (!active) return;
      setCanSave(!temporary);
      setSaved(prior);
      if (prior === me) rememberMe(undefined);
      if (!version.current) setLast(me ?? prior);
    }, () => {
      if (active) setStorageIssue("I couldn't check for a saved photo. Reopen the fitting room to try again.");
    });
    return () => { active = false; };
  }, []);

  const forgetSaved = (latest?: string) => {
    if (me === saved) rememberMe(undefined);
    if (saved && (photo === saved || request?.savedSource === saved) && !picture) retirePhoto();
    if (latest || last === saved) setLast(latest);
    setSaved(latest);
  };

  // Consent is for one photo. Only change the checkbox after the storage transaction commits.
  const keepPhoto = async (next?: string) => {
    if (writing || !canSave) return;
    setWriting(true);
    setStorageIssue("");
    try {
      if (!await store.replacePhoto(saved, next)) {
        forgetSaved(await store.get<string>("notes", "me"));
        setStorageIssue("Your saved photo changed in another tab. Nothing was changed here. Check the new choice before trying again.");
        return;
      }
      if (next) {
        if (me === next) rememberMe(undefined);
        setLast(next);
        setSaved(next);
      } else forgetSaved();
    } catch {
      setStorageIssue(next ? "I couldn't save this photo. Try again." :
        "I couldn't remove your photo. It's still saved on this device. Try removing it again.");
    } finally {
      setWriting(false);
    }
  };

  useEffect(() => {
    if (!request) return;
    let gone = false, address = "";
    const stop = new AbortController(); // closing the sheet stops the request, so no picture is made for nobody
    setPicture(undefined);
    setProblem("");
    setRetry(undefined);
    const started = recent.generation();
    const result = request.local
      ? Promise.resolve({ ...request.local, address: URL.createObjectURL(request.local.picture), included: request.items, canReplay: false })
      : wear(request.photo, request.items, request.allowBasics, stop.signal, request.allowPruna, request.savedSource, request.tryOutline);
    result.then(
      (done) => {
        address = done.address;
        if (gone) return URL.revokeObjectURL(address);
        if (done.canReplay && request.photo === me) recent.keep(request.items, done, started);
        setMade(new File([done.picture], done.picture.type === "image/png" ? "Vesta look.png" : "Vesta look.jpg", { type: done.picture.type }));
        setIncludedItems(done.included);
        setNote(done.note);
        setPicture(address);
      },
      (e: Error) => {
        if (gone) return;
        if (e instanceof store.SavedPhotoChanged) {
          setLast(undefined);
          setSaved(undefined);
          setRequest(undefined);
          setProblem(e.message);
          return;
        }
        // A lost response does not prove the server never received the photo.
        if (e instanceof Offline) setRetry("offline");
        if (e instanceof PhotoReviewRequired && e.unavailable) {
          setProblem(selectionProblem(e.message, e.unavailable, request.items, request.rows));
          if (e.unavailable.length < request.items.length) setRetry("selection");
          return;
        }
        if (e instanceof PhotoReviewRequired) setRetry(e.recovery ?? "review");
        setProblem(e instanceof Offline ? "The connection broke. I won't send your photo again unless you ask." : e.message);
      },
    );
    return () => { gone = true; stop.abort(); URL.revokeObjectURL(address); };
  }, [request]);

  const usePhoto = (preview: string, basics = false, allowPruna = false, savedSource?: string) => {
    if (!savedSource && preview !== saved) rememberMe(preview);
    setSolo(undefined);
    const tryOutline = retryOutline(request, retry, preview, selected, allowPruna);
    setRequest({ photo: preview, items: selected, rows, allowBasics: basics, allowPruna, savedSource, tryOutline });
  };

  // A replacement may fail to decode or be cancelled. Retire the old request
  // before opening the picker so retry and save cannot target a hidden photo.
  const retirePhoto = () => {
    if (!photo) return;
    setLast(me);
    setRequest(undefined);
    setPicture(undefined);
    setMade(undefined);
    setProblem("");
    setRetry(undefined);
  };
  const changePiece = (index: number, include: boolean) => {
    if (reading || writing || solo || (photo && !problem) || (!include && selected.length === 1)) return;
    retirePhoto();
    setExcluded(previous => {
      if (include) return previous.filter(value => value !== index);
      if (previous.includes(index) || previous.length >= items.length - 1) return previous;
      return [...previous, index];
    });
  };

  const startChoice = () => { if (!picture) retirePhoto(); };

  const choose = async (file?: File, prior?: string) => {
    if (!file) return;
    startChoice();
    const current = ++version.current;
    setReading(true);
    try {
      const preview = await shrink(file);
      if (version.current !== current) return;
      setSolo({ original: file, preview, prior });
    } catch (e) {
      if (version.current !== current) return;
      retirePhoto();
      setProblem((e as Error).message);
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  // Another tab can remove a saved photo while this review is open.
  const currentPhoto = async (source: string, current: number) => {
    if (!await store.isCurrentPage()) return false;
    if (saved === source) {
      const latest = await store.get<string>("notes", "me");
      if (version.current !== current) return false;
      if (latest !== source) {
        forgetSaved(latest);
        setStorageIssue("Your saved photo changed in another tab. Choose a photo again.");
        return false;
      }
    }
    return version.current === current;
  };

  const reopen = async () => {
    if (!last || last !== me || reading || writing || photo) return;
    const current = ++version.current;
    setReading(true);
    try {
      if (!await currentPhoto(last, current) || me !== last) return;
      const local = recent.get(selected);
      if (local) setRequest({photo:last, items:selected, rows, local, allowBasics:false, allowPruna:false});
      else setStorageIssue("This preview expired. No photo was sent.");
    } catch {
      setStorageIssue("I couldn't reopen the preview. No photo was sent.");
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  const retryOffline = async () => {
    if (!request || retry !== "offline" || reading || writing) return;
    if (request.allowPruna) return reviewPhoto(request.photo);
    const current = ++version.current;
    setReading(true);
    try {
      if (!await currentPhoto(request.savedSource ?? request.photo, current)) return;
      setRetry(undefined);
      setRequest({ ...request, savedSource: request.savedSource ?? (request.photo === saved ? saved : undefined) });
    } catch {
      if (version.current === current) setProblem("I couldn't check this photo. Nothing was sent this time. Try again or choose a photo.");
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  const reviewPhoto = async (source: string) => {
    if (reading || writing) return;
    const current = ++version.current;
    setReading(true);
    try {
      const blob = await fileFrom(source);
      const prior = source === request?.photo && source !== request.savedSource ? request.savedSource : undefined;
      if (await currentPhoto(prior ?? source, current)) setSolo({ original: new File([blob], "review-photo", { type: blob.type }), preview: source, prior });
    } catch {
      if (version.current === current) setProblem("I couldn't open that photo. Choose a different one.");
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  const confirmReview = async (basics = false, allowPruna = false) => {
    if (!solo || reading) return;
    setSolo(undefined);
    const current = ++version.current;
    setReading(true);
    try {
      if (!await currentPhoto(solo.prior ?? solo.preview, current)) return;
      const fromSaved = (solo.prior ?? solo.preview) === saved || solo.preview === saved;
      usePhoto(solo.preview, basics, allowPruna, fromSaved ? saved : undefined);
    } catch {
      if (version.current === current) setStorageIssue("I couldn't check this photo. Choose a photo again.");
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  if (mode) return <LocalFitting mode={mode} items={selected} back={() => setMode(undefined)}
    snapshot={file => { setMode(undefined); void choose(file); }} />;
  const multiple = items.length > 1;
  const finishedLook = !!picture && multiple;
  const choosing = multiple && (!photo || !!problem);
  const pieces = picture ? includedItems : items;
  const localChoices = !!problem && (retry === "review" || retry === "front" || retry === "local");
  const offerAvatar = localChoices && selected.some(item => canSketch(item.name));
  const photoAction = (
    <>
      {!photo && last && last === me && recent.get(selected) && <button type="button" className="button main" disabled={reading || writing} onClick={() => void reopen()}>
        View last try-on
      </button>}
      {!photo && last && <button type="button" className="button last-photo" disabled={reading || writing} onClick={() => void reviewPhoto(last)}>
        <img src={last} alt="" />Review last photo
      </button>}
      {retry === "offline" && photo && <button type="button" className="button" disabled={reading || writing}
        onClick={() => void retryOffline()}>Try again</button>}
      {(retry === "review" || retry === "selection") && photo && <button type="button" className={offerAvatar ? "button" : "button main"} disabled={reading || writing}
        onClick={() => void reviewPhoto(photo)}>Review this photo again</button>}
    </>
  );
  return (
    <div className="tryon">
      <h2 id="sheet-name">{multiple ? "This look on you" : "Try it on"}</h2>
      {problem && <p ref={refusal} tabIndex={-1} role="alert">{problem}</p>}
      {offerAvatar && <div className="actions">
        <button type="button" className="button main" disabled={reading || writing} onClick={() => setMode("avatar")}>
          <Icon name="fit" />Preview on my avatar
        </button>
        <span className="quiet small-print">See a sketch with My Fit measurements. No photo upload.</span>
      </div>}
      {localChoices && request && !solo && !reading && (
        <PhotoComparison photo={request.photo} items={request.items} />
      )}
      {photo && !problem && (picture
        ? <img className="worn" src={picture} alt={`You wearing ${pieces.map(offerName).join(", ")}`} />
        : <div className="dressing">
          <p role="status">Creating and checking your preview. This can take about a minute.</p>
          <div className="dressing-photo"><img src={photo} alt="Your photo" /></div>
        </div>
      )}
      {picture && request?.local && <p role="status">Reopened on this device. No new upload or AI request.</p>}
      {picture && note && <p>{note}</p>}
      {picture && <p className="quiet">Made by AI. It shows the style and color, not your size.</p>}
      {finishedLook && <h3>{pieces.length > 1 ? "Shop this look" : "Shop this piece"}</h3>}
      {choosing && (retry || (!photo && last)) && <div className="actions">{photoAction}</div>}
      {(choosing || originalCount > items.length || (picture && pieces.length < originalCount)) &&
        <p className="piece-count" role="status">
          {originalCount > items.length ? "Partial look" : choosing ? "Choose pieces" : "Preview"} · {fittingCount(picture ? pieces.length : selected.length, originalCount, !!picture)}
        </p>}
      {(!photo || problem || finishedLook) && (
        <ul className="fitting-items" aria-label={finishedLook ? "Pieces in this look" : "What you’re trying on"}>
          {pieces.map((item, index) => {
            const included = !excluded.includes(index);
            const seller = finishedLook && sellerFor(item);
            const sizes = offerSizes(item, multiple);
            return <li key={index} className={choosing ? "piece-choice" : undefined}>
              <img src={photoAt(item.image, 180)} alt="" />
              <div>{choosing && <span>Piece {index + 1}</span>}<strong>{item.name}</strong>
                <OfferColor item={item} />
                <span>{[item.priceCents !== undefined ? offerPrice(item) : "", sizes,
                  seller ? "" : item.store].filter(Boolean).join(" · ")}</span>
                {seller && <a tabIndex={0} className="seller-link" href={item.url} target="_blank" rel="noopener noreferrer"
                  aria-label={`View at ${seller}, ${offerName(item)}`}>View at {seller} ↗</a>}
              </div>
              {choosing && <label>
                <input type="checkbox" aria-label={[`Try on ${offerName(item)}`, sizes, item.store, `Piece ${index + 1}`].filter(Boolean).join(", ")} checked={included}
                  disabled={reading || writing || !!solo || (included && selected.length === 1)}
                  onChange={e => changePiece(index, e.target.checked)} />
              </label>}
            </li>;
          })}
        </ul>
      )}
      {!photo && <p>Use a solo photo from head to knees. Camera and avatar previews work without uploading.</p>}
      <div className="actions">
        {!multiple && photoAction}
        {/* On an iPhone a download goes to Files, or nowhere from a Home Screen app; its share sheet has Save Image */}
        {picture && made && !ANDROID_APP && (IPHONE && navigator.canShare?.({ files: [made] })
          ? <button className="button main" onClick={() => void navigator.share({ files: [made] }).catch(() => {})}>Save or share the picture</button>
          : <a tabIndex={0} className="button main" href={picture} download={made.name}>Save the picture</a>)}
        <PhotoButton className={photo ? "button" : "button main"} disabled={reading || writing} onFiles={([file]) => void choose(file)}>
          <Icon name="photo" />{photo ? "Use another solo photo" : "Upload my photo"}
        </PhotoButton>
        {(!photo || problem || picture) && <>
          <button type="button" className="button" disabled={reading || writing} onClick={() => setMode("camera")}>
            <Icon name="camera" />Use my camera
          </button>
          {!offerAvatar && <button type="button" className="button" disabled={reading || writing} onClick={() => setMode("avatar")}>
            <Icon name="fit" />Use an avatar
          </button>}
        </>}
        {solo && <PersonPicker mode="tryon" file={solo.original} close={() => setSolo(undefined)}
          onReplace={file => { setSolo(undefined); void choose(file); }}
          onCrop={solo.prior ? undefined : file => { setSolo(undefined); void choose(file, solo.preview); }}
          shirt={selected.length === 1 && garmentOf(selected[0].name) === "top"}
          onSolo={(_, basics, allowPruna) => void confirmReview(basics, allowPruna)} />}
        {onBack && <button className="button" onClick={onBack}>Back to the item</button>}
      </div>
      {photo && canSave && <label className="keep">
        <input type="checkbox" disabled={writing || reading} checked={saved === photo} onChange={e => void keepPhoto(e.target.checked ? photo : undefined)} />
        {saved && saved !== photo ? "Replace my saved photo with this one" : "Keep my photo on this phone for next time"}
      </label>}
      {saved && saved !== photo && <button type="button" className="link" disabled={writing || reading} onClick={() => void keepPhoto()}>Remove saved photo</button>}
      {storageIssue && <p role="alert" className="problem">{storageIssue}</p>}
      {items.length === 1 && photo && !problem && <OfferColor item={items[0]} />}
      {items.length === 1 && !items[0].owned && (sellerFor(items[0]) ? <a tabIndex={0} className="seller-link" href={items[0].url} target="_blank" rel="noopener noreferrer">
        View at {sellerFor(items[0])} ↗
      </a> : <p className="quiet">Store link unavailable.</p>)}
      <p className="quiet small-print">Only photos you confirm go to Cloudflare AI. We don’t keep them on our servers or send them to stores. Live video stays on this device.</p>
    </div>
  );
}
