import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pickerProblem } from "./photoCanvas";
import type { GroupPhoto } from "./groupPhoto";
import { Icon } from "./icons";
import { PhotoPrivacy } from "./PhotoPrivacy";
import "./people.css";

// Avoid clicks on the nearest button when someone taps a gap on a phone.
export function guardMarkerGap(event: React.TouchEvent) {
  if (!event.cancelable || event.touches.length || event.changedTouches.length !== 1) return;
  const { clientX, clientY } = event.changedTouches[0];
  if (document.elementFromPoint(clientX, clientY) === event.currentTarget) event.preventDefault();
}

function StylingChoices({ choose, disabled }: { choose: (intent: "me" | "look") => void; disabled?: boolean }) {
  return <div className="styling-choices" onTouchEnd={guardMarkerGap}>
    <button type="button" className="button main" disabled={disabled} onClick={() => choose("me")}
      aria-labelledby="style-me" aria-describedby="style-advice photo-notice">
      <span id="style-me">Style me</span>
      <small id="style-advice">Use my photo to suggest outfits.</small>
    </button>
    <button type="button" className="button" disabled={disabled} onClick={() => choose("look")}
      aria-labelledby="style-look" aria-describedby="style-inspiration photo-notice">
      <span id="style-look">I like this outfit</span>
      <small id="style-inspiration">Find similar pieces in stores.</small>
    </button>
  </div>;
}

export function PersonPicker({ mode, file, close, onSolo }: {
  mode: "ask" | "tryon"; file: File; close: () => void;
  onSolo: (intent?: "look" | "me", allowBasics?: boolean) => void;
}) {
  const [allowBasics, setAllowBasics] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<GroupPhoto>();
  const [problem, setProblem] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const styling = mode === "ask" && photo?.people.length === 1;

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    const job = new AbortController();
    const { signal } = job;
    void import("./groupPhoto").then(m => m.groupPhoto(file, signal)).then(data => {
      if (signal.aborted) return;
      if (data.people.length > 1) setProblem("Choose a solo photo or crop it first. Nothing was sent.");
      else setPhoto(data);
    }).catch(error => {
      if (!signal.aborted) setProblem(pickerProblem(error));
    });
    return () => { job.abort(); sheet.close(); };
  }, [file]);

  useEffect(() => {
    if (photo && frame.current) {
      photo.source.setAttribute("aria-label", "Your photo");
      frame.current.replaceChildren(photo.source);
    }
  }, [photo]);

  const photoNotice = mode === "ask" ? (styling ? "Tap either choice to send the whole photo to Vesta now." :
    "Confirm that this shows only clothing to send the whole photo to Vesta now.") :
    "“Use my solo photo” sends this whole photo to Vesta now for try-on.";
  const reviewOptions = mode === "tryon" && <label className="keep coverage">
    <input type="checkbox" checked={allowBasics} onChange={e => setAllowBasics(e.target.checked)} />
    <span>Allow a white T-shirt or blue jeans if needed for coverage. Leave off to skip previews that need them.</span>
  </label>;
  return createPortal(<dialog className="sheet narrow people" ref={dialog} aria-labelledby="pick-name" onClose={close}
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="sheet-in">
      <button type="button" className="round sheet-close" onClick={close} aria-label="Cancel selection"><Icon name="close" /></button>
      <h2 id="pick-name">{styling ? "How should I use this photo?" : "Check your photo"}</h2>
      {photo ? <>
        <p>{mode === "ask" ? "Make sure you have permission to share this photo and no one else is visible." :
          "Continue only if you’re 18 or older and this shows just you."}</p>
        <div ref={frame} className="person-frame" style={{ aspectRatio: photo.source.width / photo.source.height,
          width: "min(100%, " + (35 * photo.source.width / photo.source.height) + "dvh)" }} />
        <p className="photo-notice" id="photo-notice">{photoNotice} Cloudflare AI processes it. We don’t keep it on our servers. <PhotoPrivacy /></p>
        {reviewOptions}
        {styling ? <StylingChoices choose={intent => onSolo(intent)} /> : mode === "ask" ?
          <button type="button" className="button main" aria-describedby="photo-notice" onClick={() => onSolo()}>Send clothing only</button> :
          <button type="button" aria-describedby="photo-notice" className="button main" onClick={() => onSolo("me", allowBasics)}>
            Use my solo photo
          </button>}
        <button type="button" className="link" onClick={close}>Cancel photo</button>
      </> : problem ? <>
        <p role="alert" className="problem">{problem}</p>
        <button type="button" className="button" onClick={close}>Back to photos</button>
      </> : <p role="status">Checking your photo on this device…</p>}
    </div>
  </dialog>, document.body);
}
