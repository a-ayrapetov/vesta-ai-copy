import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hasSoloSubject } from "./subjects";
import { pickerProblem } from "./photoCanvas";
import type { GroupPhoto } from "./groupPhoto";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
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

export function PersonPicker({ mode, file, close, onSolo, onCrop, shirt, onReplace }: {
  mode: "ask" | "tryon"; file: File; close: () => void;
  shirt?: boolean;
  onReplace?: (file: File) => void;
  onSolo: (intent?: "look" | "me", allowBasics?: boolean, allowPruna?: boolean) => void;
  onCrop?: (file: File) => void;
}) {
  const [allowBasics, setAllowBasics] = useState(false);
  const [clothingOnly, setClothingOnly] = useState<File>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<GroupPhoto>();
  const [problem, setProblem] = useState("");
  const [choices, setChoices] = useState<{ index: number; file: File; url: string }[]>([]);
  const [separating, setSeparating] = useState(false);
  const picked = useRef(false);
  const [ready, setReady] = useState<number[]>([]);
  const frame = useRef<HTMLDivElement>(null);
  const styling = mode === "ask" && photo && hasSoloSubject(photo.people.length, photo.faces?.length ?? 0);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    const job = new AbortController();
    const { signal } = job;
    const urls: string[] = [];
    void import("./groupPhoto").then(async m => {
      const data = await m.groupPhoto(file, signal);
      if (signal.aborted) return;
      if (data.conflict) {
        setProblem("I couldn't match the face to the body. Crop to one person or choose another solo photo. Nothing was sent.");
        return;
      }
      if (data.group) {
        // A group never enters the submit-ready state. The shopper chooses a
        // specific image, not a position that can shift as the layout changes.
        if (mode === "tryon" && onCrop) {
          setSeparating(true);
          const options = [];
          const portraits = await m.separatePortraits(data);
          for (let index = 0; index < portraits.length; index++) {
            if (signal.aborted) return;
            const isolated = portraits[index];
            if (!isolated || signal.aborted) continue;
            const url = URL.createObjectURL(isolated);
            urls.push(url);
            options.push({ index, file: isolated, url });
          }
          if (signal.aborted) return;
          setSeparating(false);
          if (options.length) {
            setChoices(options);
            return;
          }
        }
        setProblem("Choose a solo photo or crop it first. Nothing was sent.");
        return;
      }
      setPhoto(data);
    }).catch(error => {
      if (!signal.aborted) setProblem(pickerProblem(error));
    });
    return () => {
      job.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      sheet.close();
    };
  }, [file, mode]);

  useEffect(() => {
    if (photo && frame.current) {
      photo.source.setAttribute("aria-label", "Your photo");
      frame.current.replaceChildren(photo.source);
    }
  }, [photo]);

  const tight = mode === "tryon" && shirt && photo?.people.length === 1 && photo.people[0].tight;
  const photoNotice = mode === "ask" ? (styling ? "Tap either choice to send the whole photo to Vesta now." :
    "If anyone is visible, cancel and choose a clearer solo photo. Sending shares the whole photo with Vesta.") :
    shirt ? "The two AI options below send this photo to Vesta now for try-on." :
    "“Use my solo photo” sends this whole photo to Vesta now for try-on.";
  const reviewOptions = mode === "tryon" && <label className="keep coverage">
    <input type="checkbox" checked={allowBasics} onChange={e => setAllowBasics(e.target.checked)} />
    <span>Allow a white T-shirt or blue jeans if needed for coverage. Leave off to skip previews that need them.</span>
  </label>;
  return createPortal(<dialog className="sheet narrow people" ref={dialog} aria-labelledby="pick-name"
    onClose={e => { if (e.target === e.currentTarget) close(); }}
    onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}>
    <div className="sheet-in">
      <button type="button" className="round sheet-close" onClick={close} aria-label="Cancel selection"><Icon name="close" /></button>
      <h2 id="pick-name">{choices.length === 1 ? "Is this you?" : choices.length ? "Which one is you?" : styling ? "How should I use this photo?" : "Check your photo"}</h2>
      {choices.length && onCrop ? <>
        <p>{choices.length === 1 ? "Choose a solo photo if this is someone else or your clothing is cut off." :
          "Choose your preview. Use a solo photo if yours is missing or incomplete."}</p>
        <div className="solo-options" onTouchEnd={guardMarkerGap}>
          {choices.map((option, position) => <button type="button" disabled={!ready.includes(option.index)} key={option.index} onClick={() => {
            if (picked.current) return;
            picked.current = true;
            onCrop(option.file);
          }}>
            <img alt="" src={option.url} onLoad={() => setReady(current => [...current, option.index])} />
            {choices.length === 1 ? "Review this crop" : "Review person " + (position + 1)}
          </button>)}
        </div>
        <p className="photo-notice">The group stays on this device. Only the preview you confirm goes to Cloudflare AI.</p>
        <button type="button" className="button" onClick={close}>Back to photos</button>
      </> : photo ? <>
        <p>{mode === "ask" ? "Make sure you have permission to share this photo and no one else is visible." :
          "Continue only if you’re 18 or older and this shows just you."}</p>
        <div ref={frame} className="person-frame" style={{ aspectRatio: photo.source.width / photo.source.height,
          width: "min(100%, " + (35 * photo.source.width / photo.source.height) + "dvh)" }} />
        {tight && onReplace && <div className="frame-tip">
          <p id="frame-tip">A shoulder is near the edge. Leave space on both sides for a better try-on.</p>
          <PhotoButton className="button" onFiles={([file]) => onReplace(file)}>Choose a wider photo</PhotoButton>
        </div>}
        <p className="photo-notice" id="photo-notice">{photoNotice} Cloudflare AI processes it. We don’t keep it on our servers. <PhotoPrivacy /></p>
        {reviewOptions}
        {styling ? <StylingChoices choose={intent => onSolo(intent)} /> : mode === "ask" ?
          <>
            <label className="keep">
              <input type="checkbox" checked={clothingOnly === file}
                onChange={e => setClothingOnly(e.target.checked ? file : undefined)} />
              <span>This shows clothing only, with no people or faces.</span>
            </label>
            <button type="button" className="button main" aria-describedby="photo-notice" disabled={clothingOnly !== file}
              onClick={() => clothingOnly === file && onSolo()}>Send clothing only</button>
          </> : <>
            {shirt && <>
              <p id="shirt-privacy" className="quiet small-print">For one clear top, this lets Cloudflare send your photo to Pruna AI for fitting. Providers may keep copies for up to 30 days. <PhotoPrivacy short /></p>
              <button type="button" className="button main" aria-describedby="shirt-privacy" onClick={() => onSolo("me", allowBasics, true)}>Try with Pruna AI</button>
            </>}
            <button type="button" aria-labelledby="solo-label" aria-describedby={shirt ? "solo-editor photo-notice" : "photo-notice"}
              className={shirt ? "button" : "button main"} onClick={() => onSolo("me", allowBasics)}>
              <span id="solo-label">Use my solo photo</span>{shirt && <small id="solo-editor">Cloudflare only</small>}
            </button>
          </>}
        <button type="button" className="link" onClick={close}>Cancel photo</button>
      </> : problem ? <>
        <p role="alert" className="problem">{problem}</p>
        <button type="button" className="button" onClick={close}>Back to photos</button>
      </> : <p role="status">{separating ? "Making individual previews on this device…" : "Checking your photo on this device…"}</p>}
    </div>
  </dialog>, document.body);
}
