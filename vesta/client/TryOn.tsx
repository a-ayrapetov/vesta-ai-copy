import { useEffect, useState } from "react";
import type { Item } from "../shared/types";
import { PhotoButton } from "./PhotoButton";
import { IPHONE, money, Offline, photoAt, shrink, wear } from "./api";
import * as store from "./store";

/** The shopper's photo as a data URL, kept until the page closes, so nobody has to choose it twice. On the phone for longer only if they say so. */
let me: string | undefined;
export const rememberMe = (photo: string) => {
  me = photo;
  void store.get("notes", "me").then((old) => old && store.put("notes", "me", photo)).catch(() => {});
};

export function TryOn({ items, onBack }: { items: Item[]; onBack?: () => void }) {
  const [photo, setPhoto] = useState(me);
  const [picture, setPicture] = useState<string>();
  const [made, setMade] = useState<File>();
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0); // choosing the same photo again is a second try
  const [waiting, setWaiting] = useState(false);
  const [kept, setKept] = useState(false);

  useEffect(() => void store.get<string>("notes", "me").then((photo) => {
    if (!photo) return;
    setKept(true);
    if (!me) { me = photo; setPhoto(photo); }
  }, () => {}), []);
  useEffect(() => {
    if (!waiting) return;
    const again = () => setAttempt((n) => n + 1);
    addEventListener("online", again);
    return () => removeEventListener("online", again);
  }, [waiting]);

  useEffect(() => {
    if (!photo) return;
    let gone = false, address = "";
    const stop = new AbortController(); // closing the sheet stops the request, so no picture is made for nobody
    setPicture(undefined);
    setProblem("");
    setWaiting(false);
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
        setWaiting(e instanceof Offline);
        setProblem(e instanceof Offline ? "Pictures need a connection. I'll make this one as soon as you're back." : e.message);
      },
    );
    return () => { gone = true; stop.abort(); URL.revokeObjectURL(address); };
  }, [photo, attempt, items.map((i) => i.id).join()]);

  const choose = async (file?: File) => {
    if (!file) return;
    try {
      rememberMe(await shrink(file));
      setPhoto(me);
      setAttempt((n) => n + 1);
    } catch (e) {
      setPicture(undefined);
      setProblem((e as Error).message);
    }
  };

  return (
    <div className="tryon">
      <h2 id="sheet-name">{items.length > 1 ? "This look on you" : "Try it on"}</h2>
      {!photo && <p>Choose a photo of yourself, from the knees up or more. The whole of you works best.</p>}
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
        {/* On an iPhone a download goes to Files, or nowhere from a Home Screen app; its share sheet has Save Image */}
        {picture && made && (IPHONE && navigator.canShare?.({ files: [made] })
          ? <button className="button main" onClick={() => void navigator.share({ files: [made] }).catch(() => {})}>Save or share the picture</button>
          : <a className="button main" href={picture} download={made.name}>Save the picture</a>)}
        <PhotoButton className={photo ? "button" : "button main"} onFiles={([file]) => void choose(file)}>{photo ? "Use another photo" : "Choose a photo of you"}</PhotoButton>
        {onBack && <button className="button" onClick={onBack}>Back to the item</button>}
      </div>
      {photo && <label className="keep"><input type="checkbox" checked={kept} onChange={(e) => { const yes = e.target.checked; setKept(yes); void (yes ? store.put("notes", "me", photo) : store.drop("notes", "me")).catch(() => setKept(false)); }} />Keep my photo on this phone for next time</label>}
      <p className="quiet small-print">Your photo goes out once, to make this picture. No server keeps it.</p>
    </div>
  );
}
