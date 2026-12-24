import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Item } from "../shared/types";
import { shrink, wear } from "./api";

/** The shopper's photo as a data URL, kept until the page closes, so nobody has to choose it twice. */
let me: string | undefined;
export const rememberMe = (photo: string) => void (me = photo);

export function TryOn({ items, onBack }: { items: Item[]; onBack?: () => void }) {
  const [photo, setPhoto] = useState(me);
  const [picture, setPicture] = useState<string>();
  const [problem, setProblem] = useState("");
  const [holding, setHolding] = useState(false);
  const [attempt, setAttempt] = useState(0); // choosing the same photo again is a second try

  useEffect(() => {
    if (!photo) return;
    let gone = false, address = "";
    setPicture(undefined);
    setProblem("");
    wear(photo, items).then(
      (made) => { address = made; gone ? URL.revokeObjectURL(made) : setPicture(made); },
      (e: Error) => !gone && setProblem(e.message),
    );
    return () => { gone = true; URL.revokeObjectURL(address); };
  }, [photo, attempt, items.map((i) => i.id).join()]);

  const choose = async (file?: File) => {
    if (!file) return;
    try {
      rememberMe(await shrink(file));
      setHolding(false);
      setPhoto(me);
      setAttempt((n) => n + 1);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  return (
    <div className="tryon">
      <h2 id="sheet-name">{items.length > 1 ? "This look on you" : "Try it on"}</h2>
      {!photo && <p>Choose a photo of yourself, standing, from the knees up or more. One person, adults only.</p>}
      {photo && holding && <HoldUp photo={photo} item={items[0]} />}
      {photo && !holding && (
        picture ? <img className="worn" src={picture} alt={`You wearing ${items.map((i) => i.name).join(", ")}`} />
        : !problem && <div className="dressing"><img src={photo} alt="Your photo" /><p role="status">Putting it on you. It takes about ten seconds.</p></div>
      )}
      {problem && <p role="alert" className="problem">{problem}</p>}
      {picture && !holding && <p className="quiet">Made by AI. It shows the style and color, not your size.</p>}
      <div className="actions">
        {picture && !holding && <a className="button main" href={picture} download="Vesta look.jpg">Save the picture</a>}
        <label className={photo ? "button" : "button main"}>{photo ? "Use another photo" : "Choose a photo of you"}<input type="file" accept="image/*" className="unseen" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {problem && photo && !holding && <button className="button" onClick={() => { setProblem(""); setHolding(true); }}>Hold it up instead</button>}
        {onBack && <button className="button" onClick={onBack}>Back to the item</button>}
      </div>
      <p className="quiet small-print">Your photo goes once to an image service, <a href="https://docs.api.pruna.ai/terms" target="_blank" rel="noopener noreferrer">Pruna</a>, through Cloudflare. It is deleted there within 30 days. Vesta doesn't keep it.</p>
    </div>
  );
}

/** Without AI: the product picture over the photo, moved by hand, like holding it up at a mirror. */
function HoldUp({ photo, item }: { photo: string; item: Item }) {
  const [place, setPlace] = useState({ x: 50, y: 45, size: 45, turn: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);
  const drag = (e: PointerEvent) => {
    if (!grip.current) return;
    const box = stage.current!.getBoundingClientRect();
    const dx = ((e.clientX - grip.current.x) / box.width) * 100;
    const dy = ((e.clientY - grip.current.y) / box.height) * 100;
    grip.current = { x: e.clientX, y: e.clientY };
    setPlace((p) => ({ ...p, x: Math.min(100, Math.max(0, p.x + dx)), y: Math.min(100, Math.max(0, p.y + dy)) }));
  };
  const nudge = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key];
    if (!step) return;
    e.preventDefault();
    setPlace((p) => ({ ...p, x: p.x + step[0], y: p.y + step[1] }));
  };
  return (
    <>
      <div className="stage" ref={stage}>
        <img src={photo} alt="You" />
        <img
          className="held" src={item.image} alt={`${item.name}. Drag it, or use the arrow keys.`} tabIndex={0} draggable={false}
          style={{ left: `${place.x}%`, top: `${place.y}%`, width: `${place.size}%`, transform: `translate(-50%, -50%) rotate(${place.turn}deg)` }}
          onPointerDown={(e) => { grip.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={drag} onPointerUp={() => (grip.current = null)} onPointerCancel={() => (grip.current = null)} onKeyDown={nudge}
        />
      </div>
      <label className="slide">Size<input type="range" min="10" max="120" value={place.size} onChange={(e) => setPlace({ ...place, size: +e.target.value })} /></label>
      <label className="slide">Turn<input type="range" min="-45" max="45" value={place.turn} onChange={(e) => setPlace({ ...place, turn: +e.target.value })} /></label>
    </>
  );
}
