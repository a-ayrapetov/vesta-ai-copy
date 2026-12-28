import { Transfer } from "./Transfer";
import { useEffect, useMemo, useRef, useState } from "react";
import { BODY_SHAPES, bodyProfileInputSchema, SHAPE_LABELS, type BodyProfileInput, type BodyShape, type FitPreference, type ProfileAudience } from "../shared/bodyProfile";
import { PhotoMeasureError, type PhotoMeasurements } from "../shared/photoMeasure";
import type { Rail as RailData } from "../shared/types";
import { fitView } from "../worker/fit";
import { ANDROID_APP, fitResults, Offline } from "./api";
import { useMine } from "./Mine";
import { FitConflict, withFit } from "./store";
import { Choice, SHOP_FOR } from "./Choice";
import { PhotoButton } from "./PhotoButton";
import { PersonButton } from "./PersonPicker";
import { EmptyRail, Rail } from "./Rail";

type Unit = "cm" | "in";
const IN = 2.54;
const HEIGHT = { key: "height", label: "Height", min: 130, max: 215, start: 170, how: "Without shoes" } as const;
const TAPES = [
  { key: "bust", label: "Bust or chest", min: 65, max: 150, start: 95, how: "Around the fullest part" },
  { key: "waist", label: "Waist", min: 50, max: 150, start: 78, how: "Around the narrowest part" },
  { key: "hips", label: "Hips", min: 65, max: 160, start: 100, how: "Around the fullest part" },
] as const;
type Key = (typeof TAPES)[number]["key"] | "height";
type Numbers = Partial<Record<Key, number>>;

const shown = (cm: number, unit: Unit) => String(Math.round((unit === "cm" ? cm : cm / IN) * 2) / 2);
const feet = (cm: number) => { const inches = Math.round(cm / IN); return `${Math.floor(inches / 12)}'${inches % 12}"`; };

/** A number you can type, or pull along the tape. */
function Tape({ tape, unit, value, onChange }: { tape: (typeof TAPES)[number] | typeof HEIGHT; unit: Unit; value?: number; onChange: (cm?: number) => void }) {
  const [text, setText] = useState(value === undefined ? "" : shown(value, unit));
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(value === undefined ? "" : shown(value, unit)); }, [value, unit]);
  const type = (next: string) => {
    setText(next);
    // 5'7, 5 ft 7 and 5 7 are feet and inches
    const feet = unit === "in" ? /^\s*(\d)\s*(?:'|′|ft\.?|feet|foot|\s)\s*(\d{1,2}(?:[.,]\d+)?)?\s*(?:"|″|in\.?|inch(?:es)?)?\s*$/i.exec(next) : null;
    const n = feet ? Number(feet[1]) * 12 + Number((feet[2] ?? "0").replace(",", ".")) : parseFloat(next.replace(",", "."));
    onChange(Number.isFinite(n) && n > 0 ? (unit === "cm" ? n : n * IN) : undefined);
  };
  return (
    <div className="tape">
      <label htmlFor={tape.key}>{tape.label} <span className="quiet">{tape.how}</span></label>
      <span className="tape-number">
        <input id={tape.key} inputMode="decimal" value={text} placeholder="?" onFocus={() => (typing.current = true)} onBlur={() => { typing.current = false; setText(value === undefined ? "" : shown(value, unit)); }} onChange={(e) => type(e.target.value)} />
        {unit}{tape.key === "height" && unit === "in" && value ? ` (${feet(value)})` : ""}
      </span>
      <input type="range" aria-label={`${tape.label}, tape`} aria-valuetext={value === undefined ? "not set" : `${shown(value, unit)} ${unit}`} className={value === undefined ? "unset" : ""} min={tape.min} max={tape.max} step={unit === "cm" ? 1 : IN / 2} value={value ?? tape.start} onChange={(e) => { typing.current = false; onChange(+e.target.value); }} />
    </div>
  );
}

export function Fit() {
  const mine = useMine();
  const [stale, setStale] = useState(false);
  const saved = useMemo(() => stale ? null : fitView(mine.fit), [mine.fit, stale]);
  const [unit, setUnit] = useState<Unit>(() => (navigator.language === "en-US" ? "in" : "cm"));
  // A late profile import can fill untouched fields without erasing this visit's edits.
  const [chosenAudience, setAudience] = useState<ProfileAudience>();
  const [measurements, setNumbers] = useState<Numbers>({});
  const [chosenPreference, setPreference] = useState<FitPreference>();
  const [chosenShape, setShape] = useState<BodyShape | "">();
  const audience = chosenAudience ?? mine.fit?.audience ?? "any";
  // Mask inherited numbers without erasing the shopper's local unsaved edits.
  const numbers: Numbers = stale ? {} : { height: mine.fit?.heightCm ?? undefined, ...mine.fit?.measurements, ...measurements };
  const preference = chosenPreference ?? mine.fit?.fitPreference ?? "regular";
  const shape = chosenShape ?? mine.fit?.shape ?? "";
  const [picks, setPicks] = useState<RailData[] | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ height: number; estimate: PhotoMeasurements }>();
  const estimate = !stale && preview?.height === numbers.height ? preview?.estimate : undefined;
  const [problem, setProblem] = useState("");
  /** Beside the Save button: up at the photo nobody saw it. */
  const [saveNote, setSaveNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const result = useRef<HTMLElement>(null);

  const conflict = (error: unknown) => {
    if (!(error instanceof FitConflict)) return false;
    setStale(true);
    setPicks([]);
    setPreview(undefined);
    setSaveNote({ text: error.message, bad: true });
    return true;
  };
  useEffect(() => {
    if (!mine.fit || stale) return;
    let active = true;
    const check = () => {
      if (!document.hidden) void withFit(mine.fit, async () => {}).catch(error => { if (active) conflict(error); });
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [mine.fit, stale]);

  useEffect(() => {
    setPicks(null);
    if (!mine.fit || stale) return;
    let active = true;
    fitResults<RailData[]>("picks", mine.fit).then(value => {
      if (active) setPicks(value);
    }, (e: Error) => {
      if (!active || conflict(e)) return;
      setPicks([]);
      if (!(e instanceof Offline)) setProblem(e.message);
    });
    return () => { active = false; };
  }, [mine.fit, stale]);

  const save = async () => {
    if (stale) return;
    setSaving(true);
    setProblem("");
    setSaveNote(null);
    const { height, bust, waist, hips } = numbers;
    const round = (n?: number) => (n === undefined ? undefined : Math.round(n * 10) / 10);
    const profile: BodyProfileInput = {
      audience, shape: shape || null, heightCm: round(height) ?? null, fitPreference: preference,
      measurements: Object.fromEntries(Object.entries({ bust: round(bust), waist: round(waist), hips: round(hips) }).filter(([, v]) => v !== undefined)),
    };
    try {
      const checked = bodyProfileInputSchema.safeParse(profile);
      if (!checked.success) {
        const wrong = [HEIGHT, ...TAPES].filter(({ key }) => checked.error.issues.some((i) => i.path.includes(key === "height" ? "heightCm" : key))).map((t) => t.label.toLowerCase());
        throw new Error(wrong.length ? `Check ${wrong.join(" and ")}: that can't be right.` : "Those numbers don't look right. Check them against the tape.");
      }
      await mine.keepFit(checked.data);
      setPreview(undefined);
      setSaveNote({ text: mine.temporary ? "Fit kept in this tab until you reload or close it."
        : height || bust || waist || hips || shape ? "Saved." : "Saved. Add your height and measurements, and I can tell you which cuts suit you." });
      requestAnimationFrame(() => result.current?.scrollIntoView({ block: "start" }));
    } catch (e) {
      if (!conflict(e)) setSaveNote({ text: (e as Error).message, bad: true });
    }
    setSaving(false);
  };

  const readPhoto = async (file?: File) => {
    if (!file) return;
    setProblem("");
    setPreview(undefined);
    setReading(true);
    try {
      const { measureBodyPhoto } = await import("./bodyPhoto");
      const height = numbers.height!;
      setPreview({ height, estimate: await measureBodyPhoto(file, height) });
    } catch (e) {
      setProblem(e instanceof PhotoMeasureError ? e.message : "This browser could not read that photo. Try a JPEG or PNG, or use a tape measure.");
    }
    setReading(false);
  };

  const forget = async () => {
    if (!confirm("Delete your fit, closet, saved items and chats from this phone? This can't be undone.")) return;
    try {
      await mine.forget();
      location.replace("/");
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  if (!mine.ready) return <div className="page fit"><h1>My <em>fit</em></h1><p role="status">Opening your fit…</p></div>;
  const enoughForPhoto = numbers.height !== undefined && numbers.height >= 120 && numbers.height <= 230;
  return (
    <div className="page fit">
      <h1>My <em>fit</em></h1>
      <p className="lead">Add your measurements for advice on sizes and cuts.</p>
      {stale && <p role="alert" className="problem">My fit changed in another tab. Old measurements are hidden. <button type="button" className="link" onClick={() => location.reload()}>Reload my fit</button></p>}
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Choice legend="I shop for" value={audience} options={SHOP_FOR} onChange={setAudience} />
        <Choice legend="Measure in" value={unit} options={[["cm", "Centimetres"], ["in", "Inches"]]} onChange={setUnit} />
        <Tape key={String(stale)} tape={HEIGHT} unit={unit} value={numbers.height} onChange={(height) => { setPreview(undefined); setNumbers(old => ({ ...old, height })); }} />

        <div className="from-photo">
          <h2>No tape measure? Use a photo</h2>
          <p>Use a solo photo or pick yourself from a group. Stand head to feet facing the camera, in fitted clothes with your arms slightly apart and hands empty. Your photo stays on this device.</p>
          <PhotoButton className="button" disabled={!enoughForPhoto || reading} privacy="This photo is read on your phone. It never leaves it." onFiles={([file]) => void readPhoto(file)}>{reading ? "Reading your photo" : "Read my photo"}</PhotoButton>
          <PersonButton mode="fit" disabled={!enoughForPhoto || reading} onPick={file => void readPhoto(file)} />
          {!enoughForPhoto && <p className="quiet">Set your height first. The photo is measured against it.</p>}
        </div>
        {estimate && <section className="note" role="status">
          <h3>Photo estimates</h3>
          <ul>
            {TAPES.map(({ key, label }) => (
              <li key={key}>{label} ≈ {shown(estimate[key], unit)} {unit}</li>
            ))}
          </ul>
          <p>{estimate.note}</p>
          <p>Enter the measurements you’ve checked below. Only the numbers in the fields are saved.</p>
        </section>}
        {problem && <p role="alert" className="problem">{problem}</p>}

        {TAPES.map((tape) => <Tape key={tape.key + String(stale)} tape={tape} unit={unit} value={numbers[tape.key]} onChange={(v) => setNumbers(old => ({ ...old, [tape.key]: v }))} />)}
        <Choice legend="I like my clothes" value={preference} options={[["fitted", "Close"], ["regular", "Regular"], ["relaxed", "Loose"]]} onChange={setPreference} />
        <label className="shape">Body shape
          <select value={shape} onChange={(e) => setShape(e.target.value as BodyShape | "")}>
            <option value="">Work it out from my numbers</option>
            {BODY_SHAPES.map((s) => <option key={s} value={s}>{SHAPE_LABELS[s]}</option>)}
          </select>
        </label>
        <button className="button main" disabled={saving} aria-disabled={stale}>{saving ? "Saving" : "Save my fit"}</button>
        {saveNote && <p role={saveNote.bad ? "alert" : "status"} className={saveNote.bad ? "problem" : "note"}>{saveNote.text}</p>}
      </form>

      {saved && Boolean(mine.fit?.shape || mine.fit?.heightCm || Object.keys(mine.fit?.measurements ?? {}).length) && (
        <section className="result" ref={result}>
          <h2>{saved.shapeLabel ?? "Add bust or chest, waist and hips to see your shape"}</h2>
          {saved.shapeSummary && <p className="lead">{saved.shapeSummary}</p>}
          {saved.advice.length > 0 && <ul className="advice">{saved.advice.map((line) => <li key={line}>{line}</li>)}</ul>}
          {picks === null && saved.shapeLabel && <EmptyRail />}
          {picks?.map((rail) => <Rail key={rail.label} {...rail} />)}
        </section>
      )}
      {!mine.temporary && <p className="quiet small-print">{ANDROID_APP
        ? "Your measurements, chats, closet and saved pieces are in this app. Your browser keeps its own copy of anything you saved there."
        : "Your numbers, chats, closet and saved pieces stay in this browser. Clearing its data for Vesta removes them."}</p>}
      <Transfer stale={stale} onConflict={conflict} />
      {ANDROID_APP && <p className="quiet small-print">To erase your separate budget, open Budget and tap Clear budget and note.</p>}
      <p className="forget"><button className="link" onClick={forget}>{ANDROID_APP ? "Delete fit, closet, saved items and chats" : "Delete everything Vesta knows about me"}</button></p>
    </div>
  );
}
