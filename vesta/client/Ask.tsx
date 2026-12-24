import { useEffect, useRef, useState } from "react";
import type { ChatRequest, Idea, Turn } from "../shared/types";
import { api, shrink } from "./api";
import { Icon } from "./icons";
import { EmptyRail, Rail } from "./Rail";

export interface Draft { ask: string; photo?: string; labels?: string[] }

const list = (words: string[]) => (words.length < 2 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`).toLowerCase();

export function Ask({ turns, draft, failed, onAsk }: { turns: Turn[]; draft: Draft | null; failed: { request: ChatRequest; message: string } | null; onAsk: (r: ChatRequest) => void }) {
  const latest = useRef<HTMLElement>(null);
  const started = turns.length > 0 || draft || failed;
  // A new question goes to the top of the screen; the answer grows below it
  useEffect(() => {
    // Braces on purpose: scrollIntoView returns a promise in new browsers, and React would take it for a clean-up
    latest.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [turns.length, draft?.ask]);

  return (
    <div className="ask">
      {!started && <Welcome onAsk={onAsk} />}
      {turns.map((turn, i) => (
        <article className="turn" key={i} ref={!draft && !failed && i === turns.length - 1 ? latest : undefined}>
          <h2>{turn.ask}</h2>
          <p className="reply">{turn.reply}</p>
          {turn.rails.map((rail) => <Rail key={rail.label} {...rail} />)}
        </article>
      ))}
      {draft && (
        <article className="turn" ref={latest}>
          <h2>{draft.ask}</h2>
          {draft.photo && <img className="sent-photo" src={draft.photo} alt="The photo you sent" />}
          <p className="reply" role="status">{draft.labels ? `Going through the stores for ${list(draft.labels)}.` : "Thinking about what works."}</p>
          <EmptyRail />
        </article>
      )}
      {failed && (
        <article className="turn" ref={latest}>
          <h2>{failed.request.message}</h2>
          <p role="alert" className="problem">{failed.message}</p>
          <button className="button" onClick={() => onAsk(failed.request)}>Send it again</button>
        </article>
      )}
      <Composer busy={Boolean(draft)} first={!started} onAsk={onAsk} />
    </div>
  );
}

function Welcome({ onAsk }: { onAsk: (r: ChatRequest) => void }) {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  useEffect(() => void api<Idea[]>("GET", "ideas").then(setIdeas, () => setIdeas([])), []);
  return (
    <div className="welcome">
      <h1>What are you getting dressed for?</h1>
      <p className="lead">Tell me the place, the band, the boots you can't stop thinking about. I'll go through real stores and bring back what fits.</p>
      {ideas === null && <EmptyRail />}
      {ideas?.map((idea) => (
        <div className="idea" key={idea.title}>
          <Rail label={idea.title} items={idea.items} level={2} />
          <button className="button small" onClick={() => onAsk({ message: idea.ask })}>Style this for me</button>
        </div>
      ))}
    </div>
  );
}

function Composer({ busy, first, onAsk }: { busy: boolean; first: boolean; onAsk: (r: ChatRequest) => void }) {
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string>();
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const submit = () => {
    const message = text.trim() || (photo ? "What goes with this?" : "");
    if (!message || busy) return;
    onAsk({ message, photo });
    setText("");
    setPhoto(undefined);
  };
  const attach = async (file?: File) => {
    setProblem("");
    if (!file) return;
    try {
      setPhoto(await shrink(file));
      box.current!.focus();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {photo && (
        <div className="attached">
          <img src={photo} alt="Photo to send" />
          <span>Ask what goes with it, or where to find it.</span>
          <button type="button" className="round" aria-label="Remove photo" onClick={() => setPhoto(undefined)}><Icon name="close" /></button>
        </div>
      )}
      <div className="composer-row">
        <label className="round" title="Add a photo of a garment"><Icon name="photo" /><span className="unseen">Add a photo of a garment</span><input type="file" accept="image/*" className="unseen" onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <textarea
          ref={box} rows={1} value={text} maxLength={2000} aria-label="What are you looking for?"
          placeholder={first ? "Brown Docs under $200" : "More, in black, cheaper, just the boots"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        <button className="round go" aria-label="Send" disabled={busy || (!text.trim() && !photo)}><Icon name="send" /></button>
      </div>
    </form>
  );
}
