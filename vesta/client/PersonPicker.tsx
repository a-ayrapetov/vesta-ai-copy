import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pickerProblem } from "./photoCanvas";
import type { GroupPhoto } from "./groupPhoto";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { PhotoPrivacy } from "./PhotoPrivacy";
import { crowdedMarkers, personAt } from "./subjects";
import "./people.css";

type Mode = "ask" | "tryon" | "fit";
type Props = {
  mode: Mode;
  onPick: (file: File, intent: "look" | "me", allowBasics: boolean) => void;
  disabled?: boolean;
  compact?: boolean;
};

export function PersonButton({ disabled, compact, onStart, ...props }: Props & { onStart?: () => void }) {
  const [file, setFile] = useState<File>();
  return <>
    <PhotoButton className={compact ? "link pick-link" : "button pick-person"} disabled={disabled}
      privacy="Choose someone on this device. The group photo stays here." onFiles={([first]) => { onStart?.(); setFile(first); }}>
      <Icon name="people" />{props.mode === "ask" ? "Pick a person in a photo" : "Pick me from a group"}
    </PhotoButton>
    {file && <PersonPicker {...props} file={file} close={() => setFile(undefined)} />}
  </>;
}

// On phones a tap in the gap can turn into a click on the nearest number.
export function guardMarkerGap(event: React.TouchEvent) {
  if (!event.cancelable || event.touches.length || event.changedTouches.length !== 1) return;
  const { clientX, clientY } = event.changedTouches[0];
  if (document.elementFromPoint(clientX, clientY) === event.currentTarget) event.preventDefault();
}

const unclear = "I couldn't separate that person clearly. Try someone else or choose a clearer photo.";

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

export function PersonPicker({ mode, file, onPick, close, onSolo }: Props & {
  file: File; close: () => void; onSolo?: (intent?: "look" | "me", allowBasics?: boolean) => void;
}) {
  const [allowBasics, setAllowBasics] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [group, setGroup] = useState<GroupPhoto>();
  const [preview, setPreview] = useState<File>();
  const [reading, setReading] = useState(true);
  const [problem, setProblem] = useState("");
  const [picture, setPicture] = useState("");
  const [visible, setVisible] = useState(false);
  const [picking, setPicking] = useState(false);
  // A missed person is possible. Even a presumed solo photo needs an explicit review.
  const solo = onSolo && group && group.people.length <= 1 && !picking;
  const frame = useRef<HTMLDivElement>(null);
  const number = useRef(0);
  const [crowded, setCrowded] = useState(false);
  const firstMarker = useRef<HTMLButtonElement>(null);
  const restoreMarker = useRef(-1);

  useLayoutEffect(() => {
    const photo = frame.current, target = firstMarker.current;
    const restore = restoreMarker.current;
    restoreMarker.current = -1;
    if (!group || !photo || !target) return;
    // Moving the numbers between the photo and row replaces their DOM nodes.
    const buttons = Array.from(target.parentElement!.querySelectorAll("button"));
    if (restore >= 0 && document.activeElement === document.body) buttons[restore]?.focus();
    const measure = () => {
      const next = crowdedMarkers(group, photo.clientWidth, photo.clientHeight, target.offsetWidth);
      if (next !== crowded) restoreMarker.current = buttons.findIndex(button => button === document.activeElement);
      setCrowded(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(photo);
    observer.observe(target);
    return () => observer.disconnect();
  }, [group, preview, solo, crowded]);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    const job = new AbortController();
    const { signal } = job;
    void import("./groupPhoto").then(m => m.groupPhoto(file, signal)).then(data => {
      if (!signal.aborted) setGroup(data);
    }).catch(error => {
      if (!signal.aborted) setProblem(pickerProblem(error));
    }).finally(() => { if (!signal.aborted) setReading(false); });
    return () => { job.abort(); number.current++; sheet.close(); };
  }, [file]);

  useEffect(() => {
    // Show the decoded canvas itself, even after reselecting. No second full-size copy.
    if (group && !preview && frame.current) {
      group.source.setAttribute("aria-label", "Your photo");
      frame.current.replaceChildren(group.source);
    }
    if (!preview) return;
    const url = URL.createObjectURL(preview);
    setPicture(url);
    return () => URL.revokeObjectURL(url);
  }, [group, preview]);

  async function pick(index: number, tap?: { x: number; y: number }) {
    if (reading || !group) return;
    // Coverage consent is for one preview, including a crop chosen by tapping.
    setAllowBasics(false);
    const step = ++number.current;
    setProblem("");
    setReading(true);
    try {
      const { cutout, closerLook } = await import("./groupPhoto");
      const pixel = tap && Math.floor(tap.y * group.height) * group.width + Math.floor(tap.x * group.width);
      const chosen = index < 0 && tap ? await closerLook(group, tap.x, tap.y) : await cutout(group, index, pixel);
      if (number.current !== step) return;
      if (chosen) { setVisible(false); setPreview(chosen); }
      else setProblem(unclear);
    } catch {
      if (number.current === step) setProblem(unclear);
    } finally {
      if (number.current === step) setReading(false);
    }
  }

  function accept(intent: "look" | "me") {
    if (!preview || !visible) return;
    close();
    onPick(preview, intent, allowBasics);
  }
  const styling = mode === "ask" && (preview || (solo && group?.people.length === 1));
  const photoNotice = mode === "fit" ? "The photo stays on this device for measurement."
    : solo ? (mode === "ask" ? "Tap either choice to send the whole photo to Vesta now." :
      "“Use my solo photo” sends this whole photo to Vesta now for try-on.")
    : mode === "ask" ? "Only this selection goes to Vesta when you tap Send to stylist. The group stays here."
    : "“Try it on me” sends only this preview to Vesta now. The group stays here.";
  const reviewOptions = mode === "tryon" && <label className="keep coverage">
    <input type="checkbox" checked={allowBasics} onChange={e => setAllowBasics(e.target.checked)} />
    <span>Allow a white T-shirt or blue jeans if needed for coverage. Leave off to skip previews that need them.</span>
  </label>;
  const privacyLink = mode !== "fit" && <PhotoPrivacy />;
  const markers = !solo && group?.people.map(({ x, y }, i) => <button key={i} ref={i === 0 ? firstMarker : undefined}
    type="button" aria-label={"Person " + (i + 1)}
    style={crowded ? undefined : { left: 100 * x / group.width + "%", top: 100 * y / group.height + "%" }}
    disabled={reading} onClick={e => { e.stopPropagation(); void pick(i); }}>{i + 1}</button>);
  return createPortal(<dialog className="sheet narrow people" ref={dialog} aria-labelledby="pick-name" onClose={close}
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="sheet-in">
      <button type="button" className="round sheet-close" onClick={close} aria-label="Cancel selection"><Icon name="close" /></button>
      <h2 id="pick-name">{styling ? "How should I use this photo?" : preview || solo ? "Check your photo" : mode === "ask" ? "Whose look?" : "Which one is you?"}</h2>
      {preview ? <>
        {picture && <img className="person-preview" alt="The selected person" src={picture}
          onLoad={() => setVisible(true)} onError={() => {
            setPreview(undefined); setPicture(""); setProblem("The preview couldn't open. Choose another photo.");
          }} />}
        <p>{mode === "ask" ? "Check that only the person you chose is visible." :
          mode === "tryon" ? "Continue only if you are 18 or older and this shows just you. Check your face, hands and anything you’re holding." : "Continue only if this shows just you."}</p>
        <p className="photo-notice" id="photo-notice">{photoNotice} {privacyLink}</p>
        {reviewOptions}
        {mode === "ask" ? <StylingChoices choose={accept} disabled={!visible} /> :
          <button type="button" aria-describedby="photo-notice" className="button main" disabled={!visible} onClick={() => accept("me")}>
            {mode === "fit" ? "Measure me" : "Try it on me"}
          </button>}
        <button type="button" className="link" onClick={() => { setAllowBasics(false); setPicture(""); setPreview(undefined); }}>Choose someone else</button>
      </> : <>
        {group && <>
          <p>{solo ? (mode === "tryon" ? "Continue only if you are 18 or older. Check the whole photo. If anyone else is in it, pick one person first." : "Check the whole photo. If anyone else is in it, pick one person first.") :
            crowded ? "People are close together. Tap an outfit or check the numbers below from left to right." :
            group.people.length ? "Tap a number or the outfit you want." : "Tap the person’s outfit for a closer look."}</p>
          <div className="person-frame" style={{ aspectRatio: group.source.width / group.source.height,
            width: "min(100%, " + (44 * group.source.width / group.source.height) + "dvh)" }}
            onClick={e => {
              setPicking(true);
              const box = e.currentTarget.getBoundingClientRect();
              const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
              void pick(personAt(group.people, group.width, x * group.width, y * group.height), { x, y });
            }}>
            <div ref={frame} style={{ height: "100%" }} />
            {!crowded && markers}
          </div>
          {crowded && <div className="person-row" onTouchEnd={guardMarkerGap}>{markers}</div>}
          {solo && !reading && <>
            <p className="photo-notice" id="photo-notice">{photoNotice} {privacyLink}</p>
            {reviewOptions}
            {styling ? <StylingChoices choose={intent => onSolo(intent)} /> : <>
              <button type="button" aria-describedby="photo-notice" className="button main" onClick={() => onSolo("me", allowBasics)}>
                {mode === "ask" ? "Send my photo" : "Use my solo photo"}
              </button>
              {mode === "ask" && <button type="button" className="button" aria-describedby="photo-notice" onClick={() => onSolo()}>Send clothing only</button>}
            </>}
            <button type="button" className="button" onClick={() => { setAllowBasics(false); setPicking(true); }}>Pick a person instead</button>
            <button type="button" className="link" onClick={close}>Cancel photo</button>
          </>}
        </>}
        {reading && <p role="status">{group ? "Separating the person…" : "Finding people on this device…"}</p>}
        {problem && <p role="alert" className="problem">{problem}</p>}
        {problem && <button type="button" className="button" onClick={close}>Back to photos</button>}
      </>}
      {!preview && !solo && !problem && <p className="quiet small-print">Choose on this device. Use the close button to cancel.</p>}
    </div>
  </dialog>, document.body);
}
