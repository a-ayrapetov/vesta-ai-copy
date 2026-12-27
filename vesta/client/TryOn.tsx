import { useEffect, useRef, useState } from "react";
import type { Item } from "../shared/types";
import { PhotoButton } from "./PhotoButton";
import { PersonButton, PersonPicker } from "./PersonPicker";
import { fileFrom, IPHONE, money, Offline, photoAt, shrink, wear } from "./api";
import * as store from "./store";

/** The shopper's photo as a data URL, kept until the page closes, so nobody has to choose it twice. On the phone for longer only if they say so. */
let me: string | undefined;
export const rememberMe = (photo: string) => { me = photo; };

export function TryOn({ items, onBack }: { items: Item[]; onBack?: () => void }) {
  // Previously saved photos may predate the person picker. Review again before sending.
  const [last, setLast] = useState(me);
  const [photo, setPhoto] = useState<string>();
  const [picture, setPicture] = useState<string>();
  const [made, setMade] = useState<File>();
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0); // choosing the same photo again is a second try
  const [retry, setRetry] = useState(false);
  const [solo, setSolo] = useState<{ original: File; preview: string }>();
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
      if (prior && !me && !version.current) setLast(prior);
    }, () => {
      if (active) setStorageIssue("I couldn't check for a saved photo. Reopen the fitting room to try again.");
    });
    return () => { active = false; };
  }, []);

  // Consent is for one photo. Only change the checkbox after the storage transaction commits.
  const keepPhoto = async (next?: string) => {
    if (writing || !canSave) return;
    setWriting(true);
    setStorageIssue("");
    try {
      if (!await store.replacePhoto(saved, next)) {
        const latest = await store.get<string>("notes", "me");
        if (me === saved) me = undefined;
        setSaved(latest);
        setLast(latest);
        setStorageIssue("Your saved photo changed in another tab. Nothing was changed here. Check the new choice before trying again.");
        return;
      }
      if (!next) {
        if (me === saved) me = undefined;
        if (last === saved) setLast(undefined);
      }
      setSaved(next);
    } catch {
      setStorageIssue(next ? "I couldn't save this photo. Try again." :
        "I couldn't remove your photo. It's still saved on this device. Try removing it again.");
    } finally {
      setWriting(false);
    }
  };

  useEffect(() => {
    if (!photo) return;
    let gone = false, address = "";
    const stop = new AbortController(); // closing the sheet stops the request, so no picture is made for nobody
    setPicture(undefined);
    setProblem("");
    setRetry(false);
    wear(photo, items, stop.signal).then(
      (done) => {
        address = done.address;
        if (gone) return URL.revokeObjectURL(address);
        setMade(new File([done.picture], done.picture.type === "image/png" ? "Vesta look.png" : "Vesta look.jpg", { type: done.picture.type }));
        setNote(done.note);
        setPicture(address);
      },
      (e: Error) => {
        if (gone) return;
        // A lost response does not prove the server never received the photo.
        setRetry(e instanceof Offline);
        setProblem(e instanceof Offline ? "The connection broke. I won't send your photo again unless you ask." : e.message);
      },
    );
    return () => { gone = true; stop.abort(); URL.revokeObjectURL(address); };
  }, [photo, attempt, items.map((i) => i.id).join()]);

  const usePhoto = (preview: string) => {
    rememberMe(preview);
    setSolo(undefined);
    setPhoto(preview);
    setAttempt(n => n + 1);
  };

  // A replacement may fail to decode or be cancelled. Retire the old request
  // before opening the picker so retry and save cannot target a hidden photo.
  const retirePhoto = () => {
    if (!photo) return;
    setLast(me);
    setPhoto(undefined);
    setPicture(undefined);
    setMade(undefined);
    setProblem("");
    setRetry(false);
  };
  const startChoice = () => { if (!picture) retirePhoto(); };

  const choose = async (file?: File, confirmed = false) => {
    if (!file) return;
    startChoice();
    const current = ++version.current;
    setReading(true);
    try {
      const preview = await shrink(file);
      if (version.current !== current) return;
      if (confirmed) usePhoto(preview);
      else setSolo({ original: file, preview });
    } catch (e) {
      if (version.current !== current) return;
      retirePhoto();
      setProblem((e as Error).message);
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  const reviewLast = async () => {
    if (!last || reading) return;
    const current = ++version.current;
    setReading(true);
    try {
      const blob = await fileFrom(last);
      if (version.current === current) setSolo({ original: new File([blob], "last-photo", { type: blob.type }), preview: last });
    } catch {
      if (version.current === current) setProblem("I couldn't open that photo. Choose a different one.");
    } finally {
      if (version.current === current) setReading(false);
    }
  };

  return (
    <div className="tryon">
      <h2 id="sheet-name">{items.length > 1 ? "This look on you" : "Try it on"}</h2>
      {!photo && <>
        <ul className="fitting-items" aria-label="What you’re trying on">
          {items.map(item => <li key={item.id}>
            <img src={photoAt(item.image, 180)} alt="" />
            <div><strong>{item.name}</strong>
              <span>{item.priceCents !== undefined && money(item.priceCents)}{item.store && " · " + item.store}</span>
            </div>
          </li>)}
        </ul>
        <p>Choose a clear photo from head to knees. You’ll review it before sending.</p>
      </>}
      {photo && !problem && (picture
        ? <img className="worn" src={picture} alt={`You wearing ${items.map((i) => i.name).join(", ")}`} />
        : <div className="dressing"><img src={photo} alt="Your photo" /><p role="status">Putting it on you. Give it a few seconds.</p></div>
      )}
      {problem && <p role="alert">{problem}</p>}
      {problem && (
        <ul className="laid-out">
          {items.map((item) => (
            <li key={item.id}><img src={photoAt(item.image, 400)} alt={item.name} />{item.priceCents !== undefined && <span className="price">{money(item.priceCents)}</span>}</li>
          ))}
        </ul>
      )}
      {picture && note && <p>{note}</p>}
      {picture && <p className="quiet">Made by AI. It shows the style and color, not your size.</p>}
      <div className="actions">
        {!photo && last && <button type="button" className="button last-photo" disabled={reading} onClick={() => void reviewLast()}>
          <img src={last} alt="" />Review last photo
        </button>}
        {/* On an iPhone a download goes to Files, or nowhere from a Home Screen app; its share sheet has Save Image */}
        {picture && made && (IPHONE && navigator.canShare?.({ files: [made] })
          ? <button className="button main" onClick={() => void navigator.share({ files: [made] }).catch(() => {})}>Save or share the picture</button>
          : <a className="button main" href={picture} download={made.name}>Save the picture</a>)}
        {retry && <button type="button" className="button" disabled={reading} onClick={() => setAttempt(n => n + 1)}>Try again</button>}
        <PhotoButton className={photo ? "button" : "button main"} disabled={reading} onFiles={([file]) => void choose(file)}>{photo ? "Use another solo photo" : "Choose a photo of just you"}</PhotoButton>
        <PersonButton mode="tryon" disabled={reading} onStart={startChoice} onPick={file => void choose(file, true)} />
        {solo && <PersonPicker mode="tryon" file={solo.original} close={() => setSolo(undefined)}
          onPick={file => void choose(file, true)} onSolo={() => usePhoto(solo.preview)} />}
        {onBack && <button className="button" onClick={onBack}>Back to the item</button>}
      </div>
      {photo && canSave && <label className="keep">
        <input type="checkbox" disabled={writing} checked={saved === photo} onChange={e => void keepPhoto(e.target.checked ? photo : undefined)} />
        {saved && saved !== photo ? "Replace my saved photo with this one" : "Keep my photo on this phone for next time"}
      </label>}
      {saved && saved !== photo && <button type="button" className="link" disabled={writing} onClick={() => void keepPhoto()}>Remove saved photo</button>}
      {storageIssue && <p role="alert" className="problem">{storageIssue}</p>}
      {items.length === 1 && <a className="seller-link" href={items[0].url} target="_blank" rel="noopener noreferrer">
        View at {items[0].store || "the store"} ↗
      </a>}
      <p className="quiet small-print">Vesta uses your photo to make the preview. The store doesn’t receive it.</p>
    </div>
  );
}
