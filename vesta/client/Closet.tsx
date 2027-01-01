import { useState } from "react";
import type { ChatRequest, Item } from "../shared/types";
import { fileFrom, lang, photoFrom, shrink, suggestClosetName } from "./api";
import { useMine } from "./Mine";
import { useOnline } from "./online";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { Card } from "./Rail";

import { UNNAMED } from "./store";

/** The question under a piece, in the language of the phone. */
const GOES_WITH: Record<string, (name: string) => string> = {
  de: (n) => `Was passt zu diesem Stück aus meinem Schrank: ${n}?`, ru: (n) => `Что подойдёт к этой вещи из моего шкафа: ${n}?`,
  es: (n) => `¿Qué combina con esta prenda mía: ${n}?`, fr: (n) => `Qu'est-ce qui va avec cette pièce à moi : ${n} ?`,
  en: (n) => `What goes with my ${n.toLowerCase()}?`,
};

function PieceControls({ piece, busy, ask }: { piece: Item; busy: boolean; ask: (piece: Item) => Promise<void> }) {
  const mine = useMine();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState(false);
  const online = useOnline();
  const [naming, setNaming] = useState(false);
  const [issue, setIssue] = useState("");
  const suggest = async () => {
    const file = mine.pieceFile(piece.id);
    if (!file || !navigator.onLine || naming || saving || removing || piece.name !== UNNAMED) return;
    setNaming(true);
    setIssue("");
    try {
      const suggestion = await suggestClosetName(piece.id, await photoFrom(file), true);
      if (suggestion) await mine.renamePiece(piece.id, suggestion.name, UNNAMED);
    } catch {
      setIssue("I couldn’t suggest a name. Type one or try again.");
    } finally {
      setNaming(false);
    }
  };
  const commit = async () => {
    const name = draft?.trim();
    if (saving || removing) return;
    setDraft(undefined);
    if (!name || name === piece.name) return;
    setSaving(true);
    setSaved(await mine.renamePiece(piece.id, name));
    setSaving(false);
  };
  return <>
    <small role="status">{saving ? "Saving name…" : saved ? mine.temporary ? "Name kept in this tab" : "Name saved" : "Piece name"}</small>
    <input className="piece-name" aria-label="Name of this piece" value={draft ?? piece.name} lang={lang(piece.name)} maxLength={80}
      readOnly={saving || removing} aria-busy={saving}
      onChange={e => { setIssue(""); setSaved(false); setDraft(e.target.value); }}
      onBlur={() => void commit()}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} />
    {/* Keep the tap target stationary when renaming hides the suggestion. */}
    <button className="button small" disabled={busy || removing} onClick={() => void ask(piece)}>What goes with it?</button>
    {piece.name === UNNAMED && <>
      <button className="button small" disabled={!online || naming || saving || removing}
        onClick={() => void suggest()}>{naming ? "Naming…" : "Suggest name with AI"}</button>
      {issue && <small role="alert">{issue}</small>}
    </>}
    <button className="link" disabled={removing} onClick={() => {
      setRemoving(true);
      void mine.dropPiece(piece.id).finally(() => setRemoving(false));
    }}>{removing ? "Removing…" : "Remove"}<span className="unseen"> {piece.name}</span></button>
  </>;
}

export function Closet({ onAsk, busy }: { onAsk: (r: ChatRequest, pieceId: string) => void; busy: boolean }) {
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
  const ask = async (piece: Item) => {
    const file = mine.pieceFile(piece.id);
    if (!file) { setProblem("This piece was removed."); return; }
    onAsk({ message: (GOES_WITH[navigator.language.slice(0, 2)] ?? GOES_WITH.en)(piece.name), photo: await photoFrom(file) }, piece.id);
  };

  const privacy = "Photos stay in this browser when added. “Suggest name with AI” and “What goes with it?” each send that photo to Cloudflare AI. You keep a local copy. Vesta doesn’t store these photos on our servers.";
  return (
    <div className="page">
      <h1>My <em>closet</em></h1>
      <p className="lead">Add one piece per photo and type its name.</p>
      <p className="quiet small-print">{privacy} Offline questions can send when you reconnect.</p>
      <PhotoButton className="button main" multiple disabled={adding > 0} privacy={privacy} onFiles={(files) => void add(files)}><Icon name="camera" />{adding > 0 ? `Hanging up ${adding}` : "Add photos of your clothes"}</PhotoButton>
      {(problem || mine.problem) && <p role="alert" className="problem">{problem || mine.problem}</p>}
      <p role="status" className="unseen">{adding > 0 ? "Adding your photos" : ""}</p>
      {mine.closet.length > 0 && (
        <ul className="wall closet">
          {mine.closet.map((piece) => (
            <Card key={piece.id} item={piece}>
              <PieceControls piece={piece} busy={busy} ask={ask} />
            </Card>
          ))}
        </ul>
      )}
    </div>
  );
}
