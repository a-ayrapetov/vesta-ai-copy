import { useEffect, useRef, useState, type RefObject } from "react";
import type { ChatRequest, Idea, Turn } from "../shared/types";
import { garmentOf } from "../worker/words";
import { api, IN_APP, IPHONE, lang, money, shrink } from "./api";
import { Choice, SHOP_FOR } from "./Choice";
import { useMine } from "./Mine";
import * as store from "./store";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { EmptyRail, Rail, useWear } from "./Rail";

export type QuestionRequest = ChatRequest & { shopOnly?: true };
export interface Sent { id: string; request: QuestionRequest; state: "asking" | "waiting" | "failed"; labels?: string[]; message?: string; lostPhoto?: boolean }
/** A photo sent with a question stays on this screen only; it is not stored, so a reopened chat has none. */
export type ShownTurn = Turn & { photo?: string };

const list = (words: string[]) => (words.length < 2 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`).toLowerCase();

/** What is typed but not sent. It outlives a look at the closet; the words also outlive the phone closing the page, the photo on purpose not. */
const TYPED = "vesta-typed";
let held: string | undefined;
const typedBefore = () => { try { return sessionStorage.getItem(TYPED) ?? ""; } catch { return ""; } };
const holdTyped = (text: string) => { try { text ? sessionStorage.setItem(TYPED, text) : sessionStorage.removeItem(TYPED); } catch { /* private mode: then it is not kept */ } };

interface AskProps { turns: ShownTurn[]; questions: Sent[]; opening: boolean; busy: boolean; onAsk: (r: QuestionRequest) => void; onAgain: (id: string) => void }
export function Ask({ turns, questions, opening, busy, onAsk, onAgain }: AskProps) {
  const latest = useRef<HTMLElement>(null);
  const started = turns.length > 0 || questions.length > 0 || opening;
  const [photo, showPhoto] = useState(held);
  const setPhoto = (next?: string) => showPhoto((held = next));
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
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
  // A new question goes to the top of the screen; the answer grows below it
  useEffect(() => {
    // Braces on purpose: scrollIntoView returns a promise in new browsers, and React would take it for a clean-up
    latest.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [turns.length + questions.length, questions.at(-1)?.id]);

  return (
    <div className="ask">
      {!started && <Welcome onAsk={onAsk} onPhoto={attach} />}
      {opening && <article className="turn"><p className="reply" role="status">Opening your chat.</p><EmptyRail /></article>}
      {turns.map((turn, i) => (
        <article className="turn" key={i} ref={questions.length === 0 && i === turns.length - 1 ? latest : undefined}>
          <h2 lang={lang(turn.ask)}>{turn.ask}</h2>
          {/* Beside the photo: below a long answer the button was hidden behind the typing bar on a phone */}
          {turn.photo && <div className="sent"><img className="sent-photo" src={turn.photo} alt="The photo you sent" /><WearLook turn={turn} /></div>}
          <p className="reply" lang={lang(turn.reply)}>{turn.reply}</p>
          {!turn.photo && <WearLook turn={turn} />}
          {turn.rails.map((rail) => <Rail key={rail.label} {...rail} />)}
        </article>
      ))}
      {questions.map(({ id, request, state, labels, message, lostPhoto }, i) => (
        <article className="turn" key={id} ref={i === questions.length - 1 ? latest : undefined}>
          <h2 lang={lang(request.message)}>{request.message}</h2>
          {request.photo && <div className="sent"><img className="sent-photo" src={request.photo} alt="The photo you sent" /></div>}
          {state === "asking" ? (
            <>
              <p className="reply" role="status">{request.shopOnly ? "Searching stores." : labels?.length ? `Going through the stores for ${list(labels)}.` : request.photo ? "Looking at your photo." : "Thinking about what works."}</p>
              <EmptyRail />
            </>
          ) : (
            <>
              <p role="alert" className="problem">{message}</p>
              {!lostPhoto && <button className="button" onClick={() => onAgain(id)}>{request.shopOnly ? "Search again" : state === "waiting" ? "Try now" : "Send it again"}</button>}
            </>
          )}
        </article>
      ))}
      <Composer busy={busy} first={!started} onAsk={onAsk} box={box} photo={photo} problem={problem} onPhoto={attach} onDrop={() => setPhoto(undefined)} />
    </div>
  );
}

/** The first pick of each garment, on the shopper's own photo. Four rows of shoes are no look, and one pair of trousers is enough. */
function WearLook({ turn }: { turn: Turn }) {
  const wear = useWear();
  // An answer about a garment of theirs: that garment would be missing in the picture
  if (turn.rails.some((rail) => rail.items.some((item) => item.owned)) || (turn.seen && !turn.you && !/^(a|the) look they want/.test(turn.seen))) return null;
  const kinds = new Set<string>();
  const look = turn.rails.flatMap((rail) => {
    const item = rail.items[0], kind = item && garmentOf(`${rail.label} ${item.name}`);
    const key = kind === "unknown" || kind === "accessory" ? rail.label : kind;
    return !item || kinds.has(key) ? [] : (kinds.add(key), [item]);
  }).slice(0, 4);
  if (look.length < 2) return null;
  const together = look.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  return <div className="wear-look"><button className="button main" onClick={() => wear(look)}><Icon name="photo" />See this look on me</button><p className="quiet small-print">The first of each, {money(together)} together.</p></div>;
}

function Welcome({ onAsk, onPhoto }: { onAsk: (r: ChatRequest) => void; onPhoto: (file?: File) => void }) {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const { ready, fit, keepFit } = useMine();
  const who = fit?.audience === "masculine" ? "masculine" : "feminine";
  // The looks from last time at once, today's when they arrive
  useEffect(() => {
    if (!ready) return;
    let fresh = false;
    void store.get<Idea[]>("notes", `ideas:${who}`).then((old) => old && !fresh && setIdeas(old), () => {});
    api<Idea[]>("GET", `ideas?for=${who}`).then((now) => { fresh = true; setIdeas(now); void store.put("notes", `ideas:${who}`, now).catch(() => {}); }, () => setIdeas((old) => old ?? []));
  }, [ready, who]);
  return (
    <div className="welcome">
      <div className="welcome-top">
        <h1>What are you getting dressed for?</h1>
        <p className="lead">Add a photo of yourself and tell me your style. I'll go through real stores and bring back clothes that suit you.</p>
        <PhotoButton className="button main" onFiles={([file]) => onPhoto(file)}><Icon name="photo" />Add a photo of yourself</PhotoButton>
        {/* Asked here, not only in My fit: a man who never opened that page was shown women's coats */}
        <Choice legend="I shop for" value={fit?.audience} options={SHOP_FOR} onChange={(audience) => void keepFit({ ...fit, audience }).catch(() => {})} />
        <p className="quiet small-print">Vesta is an AI stylist. It looks at your photo once and doesn't keep it. Your chats, closet and numbers stay on this phone. No photo? Just type what you want.</p>
        {/Android/.test(navigator.userAgent) && !IN_APP && <a className="button" href="/vesta.apk" download="Vesta.apk">Install the Android app</a>}
        {IPHONE && !IN_APP && <p className="quiet small-print"><strong>Make it an app on your iPhone:</strong> in Safari tap Share (it may be behind the three dots), then Add to Home Screen, then Add.</p>}
      </div>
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

interface ComposerProps {
  busy: boolean; first: boolean; onAsk: (r: QuestionRequest) => void; box: RefObject<HTMLTextAreaElement>;
  photo?: string; problem: string; onPhoto: (file?: File) => void; onDrop: () => void;
}
function Composer({ busy, first, onAsk, box, photo, problem, onPhoto, onDrop }: ComposerProps) {
  const [text, showText] = useState(typedBefore);
  const setText = (next: string) => { showText(next); holdTyped(next); };

  useEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const submit = (shopOnly = false) => {
    const message = text.trim() || (photo ? "What would suit me?" : "");
    if (!message || busy || (shopOnly && photo)) return;
    onAsk(shopOnly ? { message, shopOnly: true } : { message, photo });
    setText("");
    onDrop();
  };

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {photo && (
        <div className="attached">
          <img src={photo} alt="Photo to send" />
          <span>Now tell me your style, or where you are going.</span>
          <button type="button" className="round" aria-label="Remove photo" onClick={onDrop}><Icon name="close" /></button>
        </div>
      )}
      <div className="composer-row">
        <PhotoButton className="round" title="Add a photo of yourself or of a garment" onFiles={([file]) => onPhoto(file)}><Icon name="photo" /><span className="unseen">Add a photo of yourself or of a garment</span></PhotoButton>
        <textarea
          ref={box} rows={1} value={text} lang={lang(text)} maxLength={2000} aria-label="What are you looking for?"
          placeholder={photo ? "70s rock, jeans, nothing pink" : first ? "Brown Docs under $200" : "More, in black, cheaper"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        <button className="round go" aria-label="Send" disabled={busy || (!text.trim() && !photo)}><Icon name="send" /></button>
      </div>
      {!photo && <button type="button" className="store-search" disabled={busy || !text.trim()} onClick={() => submit(true)}>
        <Icon name="search" />Search stores directly without AI
      </button>}
    </form>
  );
}
