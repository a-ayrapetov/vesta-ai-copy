import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GroupPhoto } from "./groupPhoto";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { personAt } from "./subjects";
import "./people.css";

type Mode = "ask" | "tryon" | "fit";
type Props = {
  mode: Mode;
  onPick: (file: File, intent: "look" | "me") => void;
  disabled?: boolean;
  compact?: boolean;
};

export function PersonButton({ disabled, compact, onStart, ...props }: Props & { onStart?: () => void }) {
  const [file, setFile] = useState<File>();
  return <>
    <PhotoButton className={compact ? "link pick-link" : "button pick-person"} disabled={disabled}
      privacy="Choose someone on this device. The group photo stays here." onFiles={([first]) => { onStart?.(); setFile(first); }}>
      <Icon name="photo" />{props.mode === "ask" ? "Pick a person in a photo" : "Pick me from a group"}
    </PhotoButton>
    {file && <PersonPicker {...props} file={file} close={() => setFile(undefined)} />}
  </>;
}

const unclear = "I couldn't separate that person clearly. Try someone else or choose a clearer photo.";
export function PersonPicker({ mode, file, onPick, close, onSolo }: Props & {
  file: File; close: () => void; onSolo?: (intent?: "look" | "me") => void;
}) {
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

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    const job = new AbortController();
    const { signal } = job;
    void import("./groupPhoto").then(m => m.groupPhoto(file, signal)).then(data => {
      if (!signal.aborted) setGroup(data);
    }).catch(() => {
      if (!signal.aborted) setProblem("I couldn't read this photo on this device. Try a clear JPEG or PNG, or describe the outfit.");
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
    onPick(preview, intent);
  }
  const photoNotice = mode === "fit" ? "The photo stays on this device for measurement."
    : solo ? (mode === "ask" ? "Either send option sends the whole photo to Vesta now." :
      "“Use my solo photo” sends this whole photo to Vesta now for try-on.")
    : mode === "ask" ? "Only this preview goes to Vesta when you tap Send in chat."
    : "“Try it on me” sends only this preview to Vesta now. The group stays here.";
  return createPortal(<dialog className="sheet narrow people" ref={dialog} aria-labelledby="pick-name" onClose={close}
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="sheet-in">
      <button type="button" className="round sheet-close" onClick={close} aria-label="Cancel selection"><Icon name="close" /></button>
      <h2 id="pick-name">{preview || solo ? "Check your photo" : mode === "ask" ? "Whose look?" : "Which one is you?"}</h2>
      {preview ? <>
        {picture && <img className="person-preview" alt="The selected person" src={picture}
          onLoad={() => setVisible(true)} onError={() => {
            setPreview(undefined); setPicture(""); setProblem("The preview couldn't open. Choose another photo.");
          }} />}
        <p>{mode === "ask" ? "Only one person in view? Find their outfit or use this as your own photo." :
          "Continue only if this shows just you."}</p>
        <p className="photo-notice" id="photo-notice">{photoNotice}</p>
        {mode === "ask" && <button type="button" aria-describedby="photo-notice" className="button main" disabled={!visible} onClick={() => accept("look")}>Find this look</button>}
        <button type="button" aria-describedby="photo-notice" className={mode === "ask" ? "button" : "button main"} disabled={!visible} onClick={() => accept("me")}>
          {mode === "ask" ? "This is me" : mode === "fit" ? "Measure me" : "Try it on me"}
        </button>
        <button type="button" className="link" onClick={() => { setPicture(""); setPreview(undefined); }}>Choose someone else</button>
      </> : <>
        {group && <>
          <p>{solo ? "Check the whole photo. If anyone else is in it, pick one person first." :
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
            {!solo && group.people.map(({ x, y }, i) => <button key={i} type="button" aria-label={"Person " + (i + 1)}
              style={{ left: 100 * x / group.width + "%", top: 100 * y / group.height + "%" }}
              disabled={reading} onClick={e => { e.stopPropagation(); void pick(i); }}>{i + 1}</button>)}
          </div>
          {solo && !reading && <>
            <p className="photo-notice" id="photo-notice">{photoNotice}</p>
            <button type="button" aria-describedby="photo-notice" className="button main" onClick={() => onSolo("me")}>
              {mode === "ask" ? "Send my photo" : "Use my solo photo"}
            </button>
            {mode === "ask" && (group.people.length
              ? <button type="button" className="button" aria-describedby="photo-notice" onClick={() => onSolo("look")}>Find this look</button>
              : <button type="button" className="button" aria-describedby="photo-notice" onClick={() => onSolo()}>Send clothing only</button>)}
            <button type="button" className="button" onClick={() => setPicking(true)}>Pick a person instead</button>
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
