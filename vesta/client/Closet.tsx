import { useEffect, useState } from "react";
import type { ChatRequest, Item } from "../shared/types";
import { api, lang, shrink } from "./api";
import { Card } from "./Rail";

export function Closet({ onAsk, busy }: { onAsk: (r: ChatRequest) => void; busy: boolean }) {
  const [pieces, setPieces] = useState<Item[] | null>(null);
  const [adding, setAdding] = useState(0);
  const [problem, setProblem] = useState("");
  useEffect(() => void api<Item[]>("GET", "closet").then(setPieces, (e: Error) => { setPieces([]); setProblem(e.message); }), []);

  const add = async (files: File[]) => {
    setProblem("");
    setAdding(files.length);
    for (const file of files) {
      try {
        const piece = await api<Item>("POST", "closet", { photo: await shrink(file, 900) });
        setPieces((old) => [piece, ...(old ?? [])]);
      } catch (e) {
        setProblem((e as Error).message);
      }
      setAdding((n) => n - 1);
    }
  };
  const rename = async (piece: Item, name: string) => {
    if (!name.trim() || name.trim() === piece.name) return;
    setPieces((old) => old!.map((p) => (p.id === piece.id ? { ...p, name: name.trim() } : p)));
    await api("PATCH", `closet/${piece.id.slice(4)}`, { name }).catch((e: Error) => setProblem(e.message));
  };
  const drop = async (piece: Item) => {
    setPieces((old) => old!.filter((p) => p.id !== piece.id));
    await api("DELETE", `closet/${piece.id.slice(4)}`).catch((e: Error) => { setProblem(e.message); setPieces((old) => [piece, ...old!]); });
  };

  const button = (
    <label className="button main" aria-disabled={adding > 0}>
      {adding > 0 ? `Hanging up ${adding}` : "Add photos of your clothes"}
      <input type="file" accept="image/*" multiple className="unseen" disabled={adding > 0} onChange={(e) => { void add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </label>
  );
  return (
    <div className="page">
      <h1>My closet</h1>
      <p className="lead">Photograph what you own, one piece per photo. Then ask what goes with it, or what you already have for Friday.</p>
      {button}
      {problem && <p role="alert" className="problem">{problem}</p>}
      <p role="status" className="unseen">{adding > 0 ? "Adding your photos" : ""}</p>
      {pieces && pieces.length > 0 && (
        <ul className="wall closet">
          {pieces.map((piece) => (
            <Card key={piece.id} item={piece}>
              <input className="piece-name" aria-label="Name of this piece" defaultValue={piece.name} lang={lang(piece.name)} maxLength={80} onBlur={(e) => rename(piece, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              <button className="button small" disabled={busy} onClick={() => onAsk({ message: `What goes with my ${piece.name.toLowerCase()}?`, wardrobeId: piece.id.slice(4) })}>What goes with it?</button>
              <button className="link" onClick={() => drop(piece)}>Remove<span className="unseen"> {piece.name}</span></button>
            </Card>
          ))}
        </ul>
      )}
    </div>
  );
}
