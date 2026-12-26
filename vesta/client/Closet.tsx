import { useState } from "react";
import type { ChatRequest, Item } from "../shared/types";
import { api, fileFrom, lang, photoFrom, shrink } from "./api";
import { useMine } from "./Mine";
import { PhotoButton } from "./PhotoButton";
import { Card } from "./Rail";

export function Closet({ onAsk, busy }: { onAsk: (r: ChatRequest) => void; busy: boolean }) {
  const mine = useMine();
  const [adding, setAdding] = useState(0);
  const [problem, setProblem] = useState("");

  const add = async (files: File[]) => {
    setProblem("");
    setAdding(files.length);
    for (const file of files) {
      try {
        const photo = await shrink(file, 900);
        const id = await mine.addPiece(await fileFrom(photo), "New piece");
        // It hangs in the closet already; the name comes when there is a connection, or is typed
        void api<{ name: string }>("POST", "name", { photo }).then(({ name }) => mine.renamePiece(id, name), () => {});
      } catch (e) {
        setProblem((e as Error).message);
      }
      setAdding((n) => n - 1);
    }
  };
  const ask = async (piece: Item) => {
    const file = mine.pieceFile(piece.id);
    onAsk({ message: `What goes with my ${piece.name.toLowerCase()}?`, photo: file && (await photoFrom(file)) });
  };

  return (
    <div className="page">
      <h1>My closet</h1>
      <p className="lead">Photograph what you own, one piece per photo. Then ask what goes with it, or what you already have for Friday.</p>
      <PhotoButton className="button main" multiple disabled={adding > 0} privacy="These photos stay on this phone. Each is looked at once, to give it a name." onFiles={(files) => void add(files)}>{adding > 0 ? `Hanging up ${adding}` : "Add photos of your clothes"}</PhotoButton>
      {(problem || mine.problem) && <p role="alert" className="problem">{problem || mine.problem}</p>}
      <p role="status" className="unseen">{adding > 0 ? "Adding your photos" : ""}</p>
      {mine.closet.length > 0 && (
        <ul className="wall closet">
          {mine.closet.map((piece) => (
            <Card key={piece.id} item={piece}>
              {/* The key: a name that arrives later has to show up in the box */}
              <input key={piece.name} className="piece-name" aria-label="Name of this piece" defaultValue={piece.name} lang={lang(piece.name)} maxLength={80} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== piece.name) mine.renamePiece(piece.id, name); else e.target.value = piece.name; }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              <button className="button small" disabled={busy} onClick={() => void ask(piece)}>What goes with it?</button>
              <button className="link" onClick={() => mine.dropPiece(piece.id)}>Remove<span className="unseen"> {piece.name}</span></button>
            </Card>
          ))}
        </ul>
      )}
    </div>
  );
}
