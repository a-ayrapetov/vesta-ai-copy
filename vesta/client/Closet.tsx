import { useEffect, useRef, useState } from "react";
import type { ChatRequest, Item } from "../shared/types";
import { api, fileFrom, lang, Offline, photoFrom, shrink } from "./api";
import { useMine } from "./Mine";
import { useOnline } from "./online";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { Card } from "./Rail";

const UNNAMED = "New piece";
/** The question under a piece, in the language of the phone. */
const GOES_WITH: Record<string, (name: string) => string> = {
  de: (n) => `Was passt zu diesem Stück aus meinem Schrank: ${n}?`, ru: (n) => `Что подойдёт к этой вещи из моего шкафа: ${n}?`,
  es: (n) => `¿Qué combina con esta prenda mía: ${n}?`, fr: (n) => `Qu'est-ce qui va avec cette pièce à moi : ${n} ?`,
  en: (n) => `What goes with my ${n.toLowerCase()}?`,
};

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
        await mine.addPiece(await fileFrom(photo), UNNAMED);
      } catch (e) {
        setProblem((e as Error).message);
      }
      setAdding((n) => n - 1);
    }
  };
  // A piece hangs in the closet at once; its name comes when there is a connection, also when that is days later, or is typed
  const online = useOnline();
  const naming = useRef(new Set<string>());
  useEffect(() => {
    if (!online) return;
    for (const { id, name } of mine.closet) {
      const file = name === UNNAMED && !naming.current.has(id) && mine.pieceFile(id);
      if (!file) continue;
      naming.current.add(id);
      void photoFrom(file).then((photo) => api<{ name: string }>("POST", "name", { photo })).then((found) => mine.renamePiece(id, found.name), (e) => { if (e instanceof Offline) naming.current.delete(id); });
    }
  }, [mine.closet, online]);
  const ask = async (piece: Item) => {
    const file = mine.pieceFile(piece.id);
    onAsk({ message: (GOES_WITH[navigator.language.slice(0, 2)] ?? GOES_WITH.en)(piece.name), photo: file && (await photoFrom(file)) });
  };

  return (
    <div className="page">
      <h1>My <em>closet</em></h1>
      <p className="lead">Add one piece per photo. Ask how to wear it with clothes you already own.</p>
      <PhotoButton className="button main" multiple disabled={adding > 0} privacy="Vesta sends clothing photos to AI for naming when online. Your copies stay in this browser." onFiles={(files) => void add(files)}><Icon name="camera" />{adding > 0 ? `Hanging up ${adding}` : "Add photos of your clothes"}</PhotoButton>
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
