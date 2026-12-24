import { useRef, useState, type PointerEvent } from "react";
import type { Item } from "../shared/types";

/** Kept until the page closes, so the next piece does not ask again. Never uploaded. */
let lastPhoto: string | null = null;

export function TryOn({ item, onBack }: { item: Item; onBack: () => void }) {
  const [photo, setPhoto] = useState(lastPhoto);
  const [place, setPlace] = useState({ x: 50, y: 45, size: 45, turn: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);

  const choose = (file?: File) => {
    if (!file) return;
    if (lastPhoto) URL.revokeObjectURL(lastPhoto);
    lastPhoto = URL.createObjectURL(file);
    setPhoto(lastPhoto);
  };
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
    <div className="tryon">
      <h2 id="sheet-name">Hold it up to me</h2>
      <p>Like holding it up in front of a mirror: it shows color and style, not how it fits. Your photo stays on this device.</p>
      {photo && (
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
      )}
      <div className="actions">
        <label className={photo ? "button" : "button main"}>{photo ? "Use another photo" : "Choose a photo of you"}<input type="file" accept="image/*" className="unseen" onChange={(e) => choose(e.target.files?.[0])} /></label>
        <button className="button" onClick={onBack}>Back to the item</button>
      </div>
    </div>
  );
}
