import { useEffect, useState } from "react";
import type { Item } from "../shared/types";
import { IPHONE, money, shrink, wear } from "./api";

/** The shopper's photo as a data URL, kept until the page closes, so nobody has to choose it twice. */
let me: string | undefined;
export const rememberMe = (photo: string) => void (me = photo);

export function TryOn({ items, onBack }: { items: Item[]; onBack?: () => void }) {
  const [photo, setPhoto] = useState(me);
  const [picture, setPicture] = useState<string>();
  const [made, setMade] = useState<File>();
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0); // choosing the same photo again is a second try

  useEffect(() => {
    if (!photo) return;
    let gone = false, address = "";
    const stop = new AbortController(); // closing the sheet stops the request, so no picture is made for nobody
    setPicture(undefined);
    setProblem("");
    wear(photo, items, stop.signal).then(
      (done) => {
        address = done.address;
        if (gone) return URL.revokeObjectURL(address);
        setMade(new File([done.picture], done.picture.type === "image/png" ? "Vesta look.png" : "Vesta look.jpg", { type: done.picture.type }));
        setNote(done.note);
        setPicture(address);
      },
      (e: Error) => !gone && setProblem(e.message),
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
            <li key={item.id}><img src={item.image} alt={item.name} />{item.priceCents !== undefined && <span className="price">{money(item.priceCents)}</span>}</li>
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
        <label className={photo ? "button" : "button main"}>{photo ? "Use another photo" : "Choose a photo of you"}<input type="file" accept="image/*" className="unseen" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {onBack && <button className="button" onClick={onBack}>Back to the item</button>}
      </div>
      <p className="quiet small-print">Your photo is used once to make this picture and isn't kept.</p>
    </div>
  );
}
