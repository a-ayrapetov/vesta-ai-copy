import { useEffect, useRef, useState } from "react";
import type { Item } from "../shared/types";
import { useMine } from "./Mine";
import { photoAt } from "./api";
import { avatar, dress, fabrics } from "./fittingSketch";
import { proportions, cameraPose, upperOnly, fabricLight } from "./fittingShape";
import "./LocalFitting.css";

type Pieces = Awaited<ReturnType<typeof fabrics>>;
type Snapshot = (file: File) => void;

function Live({ pieces, snapshot }: { pieces: Pieces; snapshot: Snapshot }) {
  const shirt = upperOnly(pieces.map(p => p.kind));
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(false);
  const [sketch, setSketch] = useState(false);
  const drawSketch = useRef(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active) return;
    const camera = video.current!, layer = overlay.current!;
    const job = new AbortController();
    const signal = job.signal;
    let stream: MediaStream | undefined, timer = 0;
    const stop = () => {
      job.abort();
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      camera.srcObject = null;
      layer.getContext("2d")?.clearRect(0, 0, layer.width, layer.height);
    };
    const close = () => {
      stop();
      setActive(false);
      setReady(false);
    };
    const hidden = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", close);
    async function start() {
      setError("");
      setMessage("Allow camera access for a private preview.");
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      if (signal.aborted) return stop();
      stream.getVideoTracks()[0].addEventListener("ended", close, { signal });
      camera.srcObject = stream;
      await camera.play();
      if (signal.aborted) return;
      setReady(true);
      const kinds = pieces.map(p => p.kind);
      const guide = shirt ? "Face the camera alone. Show both shoulders and your chest." : "Face the camera alone. Show your shoulders and hips.";
      setMessage(guide);
      if (!pieces.length) return;
      const frame = document.createElement("canvas");
      const silhouette = document.createElement("canvas");
      const mask = silhouette.getContext("2d")!;
      const shade = document.createElement("canvas");
      const light = shade.getContext("2d",{willReadFrequently:true})!;
      let alpha: ImageData | undefined;
      const pixels = frame.getContext("2d")!, ctx = layer.getContext("2d")!;
      while (!signal.aborted) {
        if (!drawSketch.current) {
          await new Promise<void>(resolve => { timer = window.setTimeout(resolve, 125); });
          continue;
        }
        const { readPoses } = await import("./bodyPhoto");
        if (signal.aborted) return;
        const w = camera.videoWidth, h = camera.videoHeight;
        if (w && h && camera.readyState >= 2) {
          if (layer.width !== w || layer.height !== h) {
            layer.width = w;
            layer.height = h;
            frame.width = Math.max(8, Math.round(56 * w / Math.max(w,h)) * 8);
            frame.height = Math.max(8, Math.round(56 * h / Math.max(w,h)) * 8);
          }
          pixels.drawImage(camera, 0, 0, frame.width, frame.height);
          const pose = await readPoses(frame, result => {
            const placement = cameraPose(result.landmarks, w, h, kinds);
            if (!placement?.cropped) return placement;
            // Clip a close-up to the person before releasing the detector's mask.
            const outline = result.segmentationMasks?.[0];
            if (!outline) return;
            if (!alpha || alpha.width !== outline.width || alpha.height !== outline.height) {
              silhouette.width = outline.width;
              silhouette.height = outline.height;
              alpha = mask.createImageData(outline.width, outline.height);
            }
            const values = outline.getAsFloat32Array();
            if (values.length * 4 !== alpha.data.length) return;
            for (let i=0; i<values.length; i++) alpha.data[4*i+3] = (values[i] - .48) * 850;
            mask.putImageData(alpha,0,0);
            return placement;
          }, signal);
          if (signal.aborted) return;
          ctx.clearRect(0,0,w,h);
          if (pose) {
            ctx.save();
            ctx.translate(pose.x,pose.y);
            ctx.rotate(pose.angle);
            ctx.scale(pose.span / 203, pose.length / 315);
            ctx.translate(0,-175);
            dress(ctx, proportions(170, 95, 80, 99), pieces, pose);
            ctx.restore();
            if (pose.cropped) {
              ctx.save();
              ctx.globalCompositeOperation = "destination-in";
              ctx.drawImage(silhouette,0,0,w,h);
              // Use the same frame as the pose, downsampled to at most
              // 112 pixels on the long side. Only shade the drawn shirt.
              const sw = frame.width/4, sh = frame.height/4;
              if (shade.width!==sw || shade.height!==sh) {
                shade.width=sw;
                shade.height=sh;
              }
              light.drawImage(frame,0,0,sw,sh);
              const lighting = light.getImageData(0,0,sw,sh);
              fabricLight(lighting.data,sw,sh);
              light.putImageData(lighting,0,0);
              ctx.globalCompositeOperation = "source-atop";
              ctx.drawImage(shade,0,0,w,h);
              ctx.restore();
            }
          }
          setMessage(!pose ? guide : pose.cropped ? "Upper-body sketch · Video stays on this device." : "Live sketch · Video stays on this device.");
        }
        // No queued frames on slow devices.
        await new Promise<void>(resolve => { timer = window.setTimeout(resolve, 85); });
      }
    }
    void start().catch(() => {
      if (signal.aborted) return;
      close();
      setError("Live preview couldn’t start. Check camera access, open Vesta in Safari or Chrome, or take a photo to review.");
    });
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", close);
      stop();
    };
  }, [active, pieces, shirt]);

  const capture = () => {
    const camera = video.current!;
    if (!ready || !camera.videoWidth || camera.readyState < 2) return;
    const canvas = document.createElement("canvas");
    canvas.width = camera.videoWidth;
    canvas.height = camera.videoHeight;
    canvas.getContext("2d")!.drawImage(camera, 0, 0);
    setActive(false);
    setReady(false);
    canvas.toBlob(blob => {
      if (!camera.isConnected) return;
      if (blob) snapshot(new File([blob], "snapshot.jpg", { type: blob.type }));
      else setError("Couldn’t take a snapshot. Try again.");
    }, "image/jpeg", .93);
  };
  return <>
    <div className="mirror" hidden={!active}>
      <video ref={video} muted autoPlay playsInline aria-label="Your live camera" />
      <canvas ref={overlay} hidden={!sketch} aria-hidden="true" />
    </div>
    {active ? <>
      <p role="status">{ready && !sketch ? "Center yourself in the frame. Video stays on this device." : message}</p>
      <div className="actions">
        <button className="button main" type="button" disabled={!ready} onClick={capture}>Review a snapshot for AI</button>
        {pieces.length > 0 && <button className="button" type="button" aria-pressed={sketch} onClick={() => {
          drawSketch.current = !sketch;
          setSketch(!sketch);
        }}>{sketch ? "Hide color sketch" : "Show color sketch"}</button>}
        <button className="button" type="button" onClick={() => { setActive(false); setReady(false); }}>Stop camera</button>
      </div>
      {sketch && <p className="quiet small-print">Color guide only. The sketch won’t appear in your photo.</p>}
      <p className="quiet">Only a snapshot you confirm goes to Cloudflare AI. We don’t save it on our servers.</p>
    </> : <>
      <p>Take a photo for AI try-on. Face the camera alone. {shirt ? "Show both shoulders and your chest." : "Stand back so your shoulders and hips are in view."} For adults 18 and over.</p>
      <p className="quiet">Video stays on this device. Only a photo you confirm goes to Cloudflare AI. We don’t save it on our servers.</p>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="button main" onClick={() => { drawSketch.current = false; setSketch(false); setActive(true); }}>Start live preview</button>
      {error && <label className="button">Take a photo to review
        <input type="file" accept="image/*" capture="user" className="unseen" onChange={e => {
          const file = e.target.files?.[0];
          if (file) snapshot(file);
        }} />
      </label>}
    </>}
  </>;
}

function Figure({ pieces }: { pieces: Pieces }) {
  const { fit } = useMine();
  const canvas = useRef<HTMLCanvasElement>(null);
  const m = fit?.measurements;
  const saved = [fit?.heightCm, m?.bust, m?.waist, m?.hips];
  const [changes, setChanges] = useState<Record<number,string>>({});
  const defaults = [170, 94, 78, 99];
  const values = saved.map((n,i) => changes[i] ?? String(n ?? defaults[i]));
  const sample = saved.some((n,i) => n == null && changes[i] == null);
  const [height,bust,waist,hips] = values.map(Number);
  const valid = height >= 120 && height <= 230 && [bust,waist,hips].every(n => n >= 30 && n <= 250);
  useEffect(() => {
    if (valid) avatar(canvas.current!.getContext("2d")!, proportions(height,bust,waist,hips), pieces);
  }, [valid, height, bust, waist, hips, pieces]);
  return <>
    <div className="sketch">
      <canvas width="600" height="1080" ref={canvas} role="img" aria-label="Illustrated outfit in the proportions shown below" />
    </div>
    <p>{sample ? "Missing My Fit measurements use sample values." : Object.keys(changes).length ? "Your adjusted proportions" : "Using your My Fit measurements."} No body photo needed.</p>
    <div className="dimensions">
      {["Height","Chest","Waist","Hips"].map((title,i) => <label key={title}>{title}
        <input type="number" inputMode="decimal" min={i ? 30 : 120} max={i ? 250 : 230} step="any" value={values[i]}
          aria-label={title + " in centimetres"} onChange={event => setChanges({ ...changes, [i]:event.target.value })} />
      </label>)}
    </div>
    {!valid && <p role="alert">Use 120 to 230 cm for height and 30 to 250 cm for each circumference.</p>}
    <p className="quiet small-print">Centimetres · Adjustments here are temporary. Save lasting changes in My Fit.</p>
  </>;
}

export function LocalFitting({ mode, items, back, snapshot }: {
  mode: "avatar" | "camera"; items: Item[]; back: () => void; snapshot: Snapshot;
}) {
  const [pieces, setPieces] = useState<Pieces>();
  // The parent may finish checking local storage while the camera is open.
  // The item selection cannot be edited until the shopper goes back.
  const selection = useRef(items);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = root.current?.closest("dialog");
    if (sheet) sheet.scrollTop = 0;
    const job = new AbortController();
    void fabrics(selection.current, job.signal).then(found => { if (!job.signal.aborted) setPieces(found); });
    return () => job.abort();
  }, []);
  const visible = pieces?.map(p => p.item) ?? [];
  return <div className="tryon local-fitting" ref={root}>
    <h2 id="sheet-name">{mode === "avatar" ? "My avatar" : "My camera"}</h2>
    {!pieces ? <p role="status">Reading the store photo on this device…</p> : <>
      {pieces.length || mode === "camera" ? <>
        {mode === "avatar" ? <Figure pieces={pieces} /> : <Live pieces={pieces} snapshot={snapshot} />}
        {mode === "avatar" && <p className="quiet small-print">Approximate shapes and colours sampled from the photos. Prints, size and drape may differ.</p>}
      </> : <p role="status">This piece doesn’t have a local sketch. Review a solo photo for AI try-on instead.</p>}
      <ul className="sketch-items">{selection.current.map((item,i) => <li key={i}>
        <img src={photoAt(item.image, 120)} alt="" />
        <span>{item.name}{!visible.includes(item) && " · Photo only"}</span>
      </li>)}</ul>
    </>}
    <button type="button" className="link" onClick={back}>Back to try-on</button>
  </div>;
}
