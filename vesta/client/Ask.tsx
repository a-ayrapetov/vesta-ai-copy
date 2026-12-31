import { lookTotal, offerKey, offerSizes } from "../shared/offerKey";
import { visitorScope, localKey } from "./workspace";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatRequest, Idea, Item, Rail as ProductRail, Turn } from "../shared/types";
import { swimPiece } from "../shared/swim";
import { garmentOf } from "../worker/words";
import { api, IN_APP, IPHONE, lang, money, shrink } from "./api";
import { Choice, SHOP_FOR } from "./Choice";
import { useMine } from "./Mine";
import * as store from "./store";
import { Icon } from "./icons";
import { PhotoButton } from "./PhotoButton";
import { PersonButton, PersonPicker } from "./PersonPicker";
import { EmptyRail, Rail, useOpenItem, useWear } from "./Rail";
import { offerName, offerPrice } from "./Offers";
import "./PhotoDraft.css";
import { PhotoPrivacy } from "./PhotoPrivacy";

export type QuestionRequest = ChatRequest & { shopOnly?: true; photoReviewed?: true };
export interface Sent { id: string; request: QuestionRequest; state: "asking" | "waiting" | "failed"; labels?: string[]; message?: string; lostPhoto?: boolean }
/** A photo sent with a question stays on this screen only; it is not stored, so a reopened chat has none. */
export type ShownTurn = Turn & { photo?: string };

const list = (words: string[]) => (words.length < 2 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`).toLowerCase();

/** What is typed but not sent. It outlives a look at the closet; the words also outlive the phone closing the page, the photo on purpose not. */
const TYPED = localKey("vesta-typed");
type Attachment = { photo: string; photoIntent?: ChatRequest["photoIntent"]; original?: File };
type Attach = (file?: File, intent?: ChatRequest["photoIntent"]) => void;
let held: Attachment | undefined;
const typedBefore = () => { try { return sessionStorage.getItem(TYPED) ?? ""; } catch { return ""; } };
const holdTyped = (text: string) => { try { text ? sessionStorage.setItem(TYPED, text) : sessionStorage.removeItem(TYPED); } catch { /* private mode: then it is not kept */ } };

interface AskProps { turns: ShownTurn[]; questions: Sent[]; opening: boolean; busy: boolean; onAsk: (r: QuestionRequest) => void; onAgain: (id: string) => void }
export function Ask({ turns, questions, opening, busy, onAsk, onAgain }: AskProps) {
  const latest = useRef<HTMLElement>(null);
  const [text, showText] = useState(typedBefore);
  const setText = (next: string) => { showText(next); holdTyped(next); };
  const started = turns.length > 0 || questions.length > 0 || opening;
  const [photo, showPhoto] = useState(held);
  const setPhoto = (next?: Attachment) => showPhoto((held = next));
  const [attaching, setAttaching] = useState(false);
  const version = useRef(0);
  useEffect(() => () => { version.current++; }, []);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const attach: Attach = async (file, photoIntent) => {
    setProblem("");
    const current = ++version.current;
    setPhoto();
    if (!file) { setAttaching(false); return; }
    setAttaching(true);
    try {
      const resized = await shrink(file);
      if (version.current !== current) return;
      setPhoto({ photo: resized, photoIntent, original: photoIntent ? undefined : file });
    } catch (e) {
      if (version.current === current) setProblem((e as Error).message);
    } finally {
      if (version.current === current) setAttaching(false);
    }
  };
  // A new question goes to the top of the screen; the answer grows below it
  useEffect(() => {
    // Braces on purpose: scrollIntoView returns a promise in new browsers, and React would take it for a clean-up
    latest.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [turns.length + questions.length, questions.at(-1)?.id]);

  return (
    <div className="ask">
      {!started && <Welcome busy={busy} onAsk={onAsk} onPhoto={attach}
        onStart={text || photo || busy || attaching ? undefined : message => {
          setText(message);
          box.current?.focus();
        }} />}
      {opening && <article className="turn"><p className="reply" role="status">Opening your chat.</p><EmptyRail /></article>}
      {turns.map((turn, i) => (
        <article className="turn" key={i} ref={questions.length === 0 && i === turns.length - 1 ? latest : undefined}>
          <h2 lang={lang(turn.ask)}>{turn.ask}</h2>
          {/* Beside the photo: below a long answer the button was hidden behind the typing bar on a phone */}
          {turn.photo && <div className="sent"><img className="sent-photo" src={turn.photo} alt="The photo you sent" /><WearLook turn={turn} /></div>}
          <p className="reply" lang={lang(turn.reply)}>{turn.reply}</p>
          {!turn.photo && <WearLook turn={turn} />}
          {turn.rails.map((rail) => <Rail key={rail.label} {...rail} />)}
          {i === turns.length - 1 && !questions.length && !opening && !turn.photo && !turn.seen &&
            <FollowUp key={JSON.stringify([turn.ask, turn.rails.flatMap(rail => rail.items.map(offerKey))])} turn={turn} edit={text || photo || busy || attaching ? undefined : () => {
              setText(turn.ask);
              box.current?.focus();
              box.current?.scrollIntoView({ block: "nearest" });
            }} />}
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
              {!lostPhoto && <button className="button" disabled={busy} onClick={() => onAgain(id)}>{request.shopOnly ? "Search again" : state === "waiting" ? "Try now" : "Send it again"}</button>}
            </>
          )}
        </article>
      ))}
      <Composer text={text} setText={setText} busy={busy || attaching} first={!started} onAsk={onAsk} box={box} photo={photo} problem={problem} onPhoto={attach} onDrop={() => attach()} />
    </div>
  );
}

/** Only compare offers visible in this answer. There is no new search or upload. */
function FollowUp({ turn, edit }: { turn: Turn; edit?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const open = useOpenItem();
  const region = useId();
  // The same exact offer may be featured in several rows. Keep different sellers and variants.
  const offers = new Map<string, Item>();
  for (const row of turn.rails) for (const item of row.items) {
    if (!item.owned) offers.set(offerKey(item), item);
  }
  const products = [...offers.values()];
  if (!products.length) return null;
  const ranked = products.filter((item): item is Item & { priceCents: number } =>
    item.currency === "USD" && item.priceCents !== undefined && Number.isSafeInteger(item.priceCents) && item.priceCents > 0
  ).sort((a, b) => a.priceCents - b.priceCents);
  const compare = ranked.length >= 2 && ranked.length === products.length;
  const lowest = ranked[0]?.priceCents;
  const gap = compare ? ranked[ranked.length - 1].priceCents - lowest : 0;
  if (!compare && !edit) return null;
  return <div className="follow-actions">
    <div className="follow-controls">
      {compare && <button type="button" className="button small" aria-expanded={expanded}
        aria-controls={region} onClick={() => setExpanded(current => !current)}>Compare prices</button>}
      {edit && <button type="button" className="button small" onClick={edit}>Edit my search</button>}
    </div>
    {compare && expanded && <section className="price-notes" id={region} aria-label="Prices from this reply">
      <h3>{gap ? `Price gap · ${money(gap)}` : "All have the same price"}</h3>
      <p className="quiet small-print">Listed prices before tax and shipping. Tap an item for details.</p>
      <ul>{ranked.map((item, i) => <li key={i}>
        <button type="button" onClick={() => open(item)}>
          <span>{offerName(item)}<small>{[item.store, offerSizes(item, true)].filter(Boolean).join(" · ")}</small></span>
          <strong>{offerPrice(item)}</strong>
        </button>
      </li>)}</ul>
    </section>}
  </div>;
}

export function firstLook(rails: ProductRail[]) {
  const kinds = new Set<string>();
  const look = [];
  let selectedSuit = false, ordinaryClothes = false;
  for (const rail of rails) {
    const item = rail.items[0];
    if (!item) continue;
    const swim = swimPiece(item.name);
    // Do not present just the accessories as the whole look when the suit is unclear.
    if (swim === "uncertain") return [];
    // One complete suit fills both slots. Separates keep their own positions in rail order.
    if (swim === "set") {
      if (ordinaryClothes) return [];
      selectedSuit = true;
      if (kinds.has("top") || kinds.has("bottom")) continue;
      kinds.add("top");
      kinds.add("bottom");
      look.push(item);
      continue;
    }
    // A mixed heading like "Shoes and accessories" must not turn a pair of tights into shoes.
    const sold = garmentOf(item.name);
    const kind = swim ?? (sold === "unknown" ? garmentOf(rail.label) : sold);
    // A heading alone cannot tell the fitting service which kind of legwear this is.
    if (kind === "hosiery" && sold === "unknown") return [];
    if (!swim && ["top", "bottom", "dress"].includes(kind)) {
      if (selectedSuit) return [];
      ordinaryClothes = true;
    }
    const key = kind === "unknown" || kind === "accessory" ? rail.label : kind;
    if (kinds.has(key)) continue;
    kinds.add(key);
    look.push(item);
  }
  return look.slice(0, 4);
}

/** The first pick of each garment, on the shopper's own photo. Four rows of shoes are no look, and one pair of trousers is enough. */
function WearLook({ turn }: { turn: Turn }) {
  const wear = useWear();
  const group = useId();
  // Bind the choice to this result list without holding onto a photo or a chat message.
  const [choice, setChoice] = useState<{ rails: ProductRail[]; key: string }>();
  const [expanded, setExpanded] = useState<ProductRail[]>();
  // An answer about a garment of theirs: that garment would be missing in the picture
  if (turn.rails.some((rail) => rail.items.some((item) => item.owned)) || (turn.seen && !turn.you && !/^(a|the) look they want/.test(turn.seen))) return null;
  const initial = firstLook(turn.rails);
  if (initial.length < 2) return null;
  const slot = initial.findIndex(item => garmentOf(item.name) === "hosiery");
  const pairs = new Map<string, Item>();
  if (slot >= 0) {
    for (const rail of turn.rails) for (const item of rail.items) {
      if (garmentOf(item.name) === "hosiery") pairs.set(offerKey(item), item);
    }
  }
  const selected = choice?.rails === turn.rails ? pairs.get(choice.key) : undefined;
  const look = initial.map((item, index) => index === slot && selected ? selected : item);
  const selectedKey = slot >= 0 ? offerKey(look[slot]) : undefined;
  const together = lookTotal(look);
  return <div className="wear-look">
    {pairs.size > 1 && <fieldset className="pair-options">
      <legend>Choose one pair</legend>
      {Array.from(pairs, ([key, item], index) => {
        if (index >= 2 && expanded !== turn.rails) return null;
        const price = lookTotal([item]);
        return <label key={key}>
          <input type="radio" name={group} checked={selectedKey === key} onChange={() => setChoice({ rails: turn.rails, key })} />
          <span>{offerName(item)}
            <small>{[item.store, offerSizes(item, true), price === undefined ? "Check price" : money(price)].filter(Boolean).join(" · ")}</small>
          </span>
        </label>;
      })}
      {pairs.size > 2 && expanded !== turn.rails && <button type="button" className="link"
        onClick={() => setExpanded(turn.rails)}>Show all {pairs.size} pairs</button>}
    </fieldset>}
    <button className="button main" onClick={() => wear(look)}><Icon name="photo" />See this look on me</button>
    <p className="quiet small-print" aria-live="polite">{together === undefined ? "Check each price at the store." :
      `${pairs.size > 1 ? look.length + " pieces" : "The first of each"}, ${money(together)} together.`}</p>
  </div>;
}

function AppleGuide() {
  if (IN_APP || (!IPHONE && !/Macintosh/.test(navigator.userAgent))) return null;
  return (
    <details className="apple-guide quiet small-print" onToggle={({ currentTarget: guide }) => {
      if (!guide.open) return;
      const footer = document.querySelector(".composer")?.getBoundingClientRect().top ?? innerHeight;
      if (guide.getBoundingClientRect().bottom > footer) guide.scrollIntoView({ block: "start" });
      // The sticky notice can wrap to several lines on a small iPhone.
      const top = document.querySelector(".offline")?.getBoundingClientRect().bottom;
      if (top) window.scrollBy(0, Math.min(0, guide.getBoundingClientRect().top - top - 6));
    }}>
      <summary>{IPHONE ? "Save a web shortcut to Home Screen" : "Save a web shortcut to Dock"}</summary>
      {IPHONE
        ? <p>In Safari, tap <strong>Share</strong> → <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</p>
        : <p>In Safari on macOS Sonoma 14 or later, choose <strong>File</strong> → <strong>Add to Dock</strong>, then click <strong>Add</strong>.</p>}
      <p>Safari keeps its own Saved list. Bring outfits over with My fit → <strong>Move to another phone</strong>.</p>
    </details>
  );
}

const starters = [
  ["After dark", "Show me black boots for a night out under $120"],
  ["Off duty", "Find a relaxed leather jacket under $150"],
  ["Live music", "Find black jeans for a concert under $80"],
];

function Welcome({ busy, onAsk, onPhoto, onStart }: {
  busy: boolean; onAsk: (r: ChatRequest) => void; onPhoto: Attach; onStart?: (message: string) => void;
}) {
  const [ideas, setIdeas] = useState<(Idea & { sourceKey: string })[] | null>(null);
  const { ready, fit, keepAudience } = useMine();
  const who = fit?.audience ?? "feminine";
  // The looks from last time at once, today's when they arrive
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const groups = who === "any" ? ["feminine", "masculine"] : [who];
    const rows = new Map<string, (Idea & { sourceKey: string })[]>();
    setIdeas(null);
    const update = (group: string, list: Idea[]) => {
      if (!active) return;
      // A later department can insert rows ahead of a focused button. Keep
      // the key with the request and the actual offers, even for identical titles.
      const seen = new Set<string>();
      const keyed = [];
      for (const idea of list) {
        const sourceKey = JSON.stringify([group, idea.title, idea.ask, idea.items.map(offerKey)]);
        if (seen.has(sourceKey)) continue;
        seen.add(sourceKey);
        keyed.push({ ...idea, sourceKey });
      }
      rows.set(group, keyed);
      const lists = groups.map(key => rows.get(key) ?? []);
      const count = Math.max(...lists.map(list => list.length));
      // Interleave both departments, including the longer list’s remaining looks.
      const ideas: (Idea & { sourceKey: string })[] = [];
      for (let i = 0; i < count; i++) {
        for (const list of lists) if (list[i]) ideas.push(list[i]);
      }
      setIdeas(ideas);
    };
    for (const group of groups) {
      const key = `ideas:${group}`;
      void store.get<Idea[]>("notes", key).then(old => {
        if (old && !rows.has(group)) update(group, old);
      }, () => {});
      api<Idea[]>("GET", `ideas?for=${group}`).then(now => {
        if (!active) return;
        update(group, now);
        void store.put("notes", key, now).catch(() => {});
      }, () => { if (!rows.has(group)) update(group, []); });
    }
    return () => { active = false; };
  }, [ready, who]);
  return (
    <div className="welcome">
      <div className="welcome-top">
        <div className="stylist-intro">
          <div>
            <p className="eyebrow">Your AI stylist</p>
            <h1>Find <em>my look</em></h1>
            <p className="lead">Show me an outfit you love or tell me where you’re headed.</p>
          </div>
          <img src="/shop/campaign.webp" alt="" width="1254" height="1254" />
        </div>
        <div className="stylist-photos">
          <PhotoButton className="button main" onFiles={([file]) => onPhoto(file)}><Icon name="camera" />Choose a photo</PhotoButton>
          <PersonButton mode="ask" onStart={() => onPhoto()} onPick={onPhoto} />
        </div>
        {onStart && <div className="style-start">
          <h2>What’s the mood?</h2>
          <div>{starters.map(([title, message]) =>
            <button key={title} type="button" onClick={() => onStart(message)}>{title}</button>)}</div>
        </div>}
        {/* Asked here, not only in My fit: a man who never opened that page was shown women's coats */}
        <Choice legend="I shop for" value={fit?.audience} options={SHOP_FOR} onChange={(audience) => void keepAudience(audience).catch(() => {})} />
        <p className="quiet small-print">Review your photo before sending it to Vesta’s AI. <PhotoPrivacy /></p>
          {/Android/.test(navigator.userAgent) && !IN_APP && <a tabIndex={0} className="button" href="/download/Vesta.apk" download="Vesta-1.4.apk">Install the Android app</a>}
        <AppleGuide />
      </div>
      {ideas === null && <EmptyRail />}
      {ideas?.map(idea => (
        <div className="idea" key={idea.sourceKey}>
          <Rail label={idea.title} items={idea.items} level={2} />
          <button className="button small" disabled={busy} onClick={() => onAsk({ message: idea.ask })}>Style this for me</button>
        </div>
      ))}
    </div>
  );
}

interface ComposerProps {
  text: string; setText: (next: string) => void;
  busy: boolean; first: boolean; onAsk: (r: QuestionRequest) => void; box: RefObject<HTMLTextAreaElement>;
  photo?: Attachment; problem: string; onPhoto: Attach; onDrop: () => void;
}
function Composer({ text, setText, busy, first, onAsk, box, photo, problem, onPhoto, onDrop }: ComposerProps) {
  const [group, setGroup] = useState<File>();
  const [review, setReview] = useState<Attachment>();
  const look = photo?.photoIntent === "look";
  const heading = useRef<HTMLHeadingElement>(null);
  const action = photo?.original ? "Review photo" : photo ? "Send to stylist" : "Send";
  const restorePicker = useRef(false);
  const cancel = () => {
    restorePicker.current = true;
    setReview(undefined);
    setGroup(undefined);
    onDrop();
  };
  useEffect(() => {
    if (photo) restorePicker.current = false;
    if (busy || photo || group || review || (!restorePicker.current && !problem)) return;
    restorePicker.current = false;
    // Android has a button in front of its file inputs. Focus the visible control there.
    box.current?.form?.querySelector<HTMLElement>(".composer-row > button[title], .composer-row > label input")?.focus();
  }, [photo, group, review, busy, problem]);

  // Start at the picture, without bringing a phone keyboard over the review.
  useLayoutEffect(() => {
    if (!photo) return;
    heading.current?.focus({ preventScroll: true });
    box.current?.form?.scrollIntoView({ block: "start" });
  }, [photo]);

  useEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text, photo]);

  // The offline queue can accept a second tap before React clears this draft.
  // Release the latch only after a new draft or attachment has actually rendered.
  const submitted = useRef(false);
  useLayoutEffect(() => { submitted.current = false; }, [text, photo]);
  const send = (item?: Attachment, shopOnly = false) => {
    const message = text.trim() || (item?.photoIntent === "look" ? "Find this look" : item ? "What would suit me?" : "");
    if (!message || busy || submitted.current || (shopOnly && item)) return;
    submitted.current = true;
    onAsk(shopOnly ? { message, shopOnly: true } : {
      message, photo: item?.photo, photoIntent: item?.photoIntent, photoReviewed: item ? true : undefined,
    });
    setText("");
    onDrop();
  };
  const submit = (shopOnly = false) => {
    if (busy || review || group) return;
    if (photo?.original) { setReview(photo); onDrop(); return; }
    send(photo, shopOnly);
  };

  return (
    <form className={photo ? "composer photo-draft" : "composer"} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {group && <PersonPicker file={group} mode="ask" close={cancel} onPick={onPhoto} />}
      {review?.original && <PersonPicker file={review.original} mode="ask" close={cancel} onPick={onPhoto}
        onSolo={photoIntent => { send({ photo: review.photo, photoIntent }); setReview(undefined); }} />}
      <div className="composer-row">
        {photo ? <>
          <div className="draft-title">
            <h1 ref={heading} tabIndex={-1} className={look ? "inspiration" : undefined}>
              {look ? <>Find <em>similar pieces</em></> : photo.photoIntent === "me" ?
                <>Style <em>me</em></> : <>Find <em>my look</em></>}
            </h1>
            <button type="button" className="round" aria-label="Remove photo" onClick={cancel}><Icon name="close" /></button>
          </div>
          <div className="attached">
            <img src={photo.photo} alt={photo.original ? "Your photo for review" : "The person you selected"} />
            <div className="draft-tools">
              <PhotoButton className="draft-change" onFiles={([file]) => onPhoto(file)}>
                <Icon name="photo" />Change photo
              </PhotoButton>
              {photo.original && <button type="button" onClick={() => {
                setGroup(photo.original);
                onDrop();
              }}>Group photo? Pick a person</button>}
            </div>
          </div>
          <label className="draft-note" htmlFor="stylist-note">What are you looking for? <span>Optional</span></label>
        </> : <PhotoButton className="round" title="Add a photo of yourself or of a garment" onFiles={([file]) => onPhoto(file)}><Icon name="photo" /><span className="unseen">Add a photo of yourself or of a garment</span></PhotoButton>}
        <textarea
          id="stylist-note"
          ref={box} rows={1} value={text} lang={lang(text)} maxLength={2000} aria-label="What are you looking for?"
          placeholder={look ? "Just the jacket under $100" : photo ? "70s rock, jeans, nothing pink" : first ? "Ask your stylist" : "Ask a follow-up"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        {photo && <p className="draft-notice">
          <span id="draft-privacy">{photo.original ? "Your photo stays here until you confirm." : "Only this selection goes to Vesta."}</span>{" "}
          <PhotoPrivacy short />
        </p>}
        <button className="round go" aria-label={action} aria-describedby={photo ? "draft-privacy" : undefined}
          disabled={busy || (!text.trim() && !photo)}>{photo && action}<Icon name="send" /></button>
      </div>
      {!photo && !first && !text && <PersonButton mode="ask" compact onStart={onDrop} onPick={onPhoto} />}
      {!photo && <button type="button" className="store-search" disabled={busy || !text.trim()} onClick={() => submit(true)}>
        <Icon name="search" />Search stores directly without AI
      </button>}
    </form>
  );
}
