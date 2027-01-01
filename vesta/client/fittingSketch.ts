import { garmentOf } from "../worker/words";
import type { Item } from "../shared/types";
import { photoAt } from "./api";
import { canSketch, layers, proportions, shoulderPanel, sleeveEdge, tracked } from "./fittingShape";

export type Shape = ReturnType<typeof proportions>;
type Canvas = CanvasRenderingContext2D;
type Piece = { item: Item; kind: ReturnType<typeof garmentOf>; swatch: HTMLCanvasElement; side?: HTMLCanvasElement };

// Sample fabric, never paste a retailer's model onto the shopper. Pose detection on
// the product runs locally. Keep video and product canvases
// separate so a store image can never be included in a snapshot.
async function swatch(item: Item, signal: AbortSignal): Promise<Piece | undefined> {
  const kind = garmentOf(item.name);
  if (!canSketch(item.name)) return;
  const source = photoAt(item.image, 512);
  const image = new Image();
  image.referrerPolicy = "no-referrer";
  image.crossOrigin = "anonymous";
  image.src = source;
  let readable = true;
  try { await image.decode(); } catch {
    if (signal.aborted) return;
    // Some stores only permit display. Do not attempt pixel access.
    readable = false;
    image.removeAttribute("crossorigin");
    image.src = source;
    await image.decode();
  }
  if (signal.aborted) return;
  const grid = document.createElement("canvas");
  const scale = 512 / Math.max(image.naturalWidth, image.naturalHeight);
  const w = grid.width = Math.max(8, Math.round(image.naturalWidth * scale / 8) * 8);
  const h = grid.height = Math.max(8, Math.round(image.naturalHeight * scale / 8) * 8);
  grid.getContext("2d")!.drawImage(image, 0, 0, w, h);
  let x = w / 2, y = h * .48, width = w * .3, height = h * .32;
  // A crop from the waist down often has no usable pose. The middle of a
  // pair of trousers can be the gap between the legs. Sample the thigh above
  // the gap instead. A visible model's measured position still takes priority.
  if (kind === "bottom" && /\b(?:jeans|trousers|pants|leggings|joggers?|chinos?)\b/i.test(item.name) &&
      !/\b(?:shorts?|skirts?|skorts?|capris?)\b/i.test(item.name)) {
    x = w * .365;
    y = h * .335;
    width = w * .09;
    height = h * .15;
  }
  if (readable && kind !== "shoes") {
    const { readPoses } = await import("./bodyPhoto");
    const pose = await readPoses(grid, r => tracked(r.landmarks, w, h), signal).catch(() => undefined);
    if (pose) {
      const lower = kind === "bottom" || kind === "hosiery";
      width = pose.span * (lower ? .25 : .77);
      height = pose.length * (lower ? .29 : .53);
      x = pose.x + (lower ? pose.span * .21 : 0);
      y = pose.y + pose.length * (lower ? 1.14 : .38);
      if (kind === "outerwear") {
        // A coat can be open over a contrasting shirt. Read the shoulder panel.
        x = pose.x - pose.span * .36;
        y = pose.y + pose.length * .22;
        width = pose.span * .17;
        height = pose.length * .27;
      }
    }
  }
  if (signal.aborted) return;
  const patch = document.createElement("canvas");
  patch.width = 144;
  patch.height = 180;
  patch.getContext("2d")!.drawImage(grid, Math.max(0, Math.min(w - width, x - width / 2)),
    Math.max(0, Math.min(h - height, y - height / 2)), width, height, 0, 0, 144, 180);
  return { item, swatch: patch, kind };
}

export async function fabrics(items: Item[], signal: AbortSignal) {
  const pieces: Piece[] = [];
  // One pose scan at a time on phones. Don't pretend to show hidden layers.
  for (const item of items) {
    if (signal.aborted) break;
    const piece = await swatch(item, signal).catch(() => undefined);
    if (piece && !pieces.some(p => p.kind === piece.kind)) pieces.push(piece);
  }
  return pieces.sort((a,b) => layers.indexOf(a.kind) - layers.indexOf(b.kind));
}

function panel(ctx: Canvas, path: string, x: number, y: number, w: number, h: number, texture?: Piece, base = "#72615c") {
  const shape = new Path2D(path);
  ctx.save();
  ctx.clip(shape);
  ctx.fillStyle = texture ? "#f5f1ec" : base;
  ctx.fill(shape);
  if (texture) ctx.drawImage(texture.swatch, x, y, w, h);
  const shade = ctx.createLinearGradient(x, 0, x + w, 0);
  for (const [at, tint] of [[0,"#24171e55"],[.16,"#24171e0a"],[.33,"#fff8f132"],[.58,"#fff8f108"],[.8,"#2a1b240d"],[1,"#24171e66"]] as const)
    shade.addColorStop(at, tint);
  ctx.fillStyle = shade;
  ctx.fill(shape);
  ctx.restore();
  ctx.strokeStyle = "#35212a45";
  ctx.lineWidth = 2;
  ctx.stroke(shape);
}

type Pose = NonNullable<ReturnType<typeof tracked>>;
type Joint = { x: number; y: number };

// Draw camera sleeves along actual joints. Never extrapolate a hidden limb.
function sleeve(ctx: Canvas, piece: Piece, from: Joint, to: Joint, width: number, short = false) {
  const length = Math.hypot(to.x - from.x, to.y - from.y) * (short ? .58 : 1);
  if (length < width * .15) return;
  ctx.save();
  ctx.resetTransform();
  ctx.translate(from.x, from.y);
  ctx.rotate(Math.atan2(to.y - from.y, to.x - from.x) - Math.PI / 2);
  ctx.scale(width/60, width/60);
  const h = length * 60 / width;
  panel(ctx, "M-30 0 Q0 -32 30 0 L25 "+h+" Q0 "+(h+6)+" -25 "+h+" Z", -30,-17,60,h+21,piece);
  ctx.restore();
}

function upper(ctx: Canvas, shape: Shape, piece?: Piece, pose?: Pose) {
  // The silhouette clips this wider yoke. Do not draw stand-alone arms when
  // elbow and wrist positions are out of frame. Leave the face and neck clear.
  if (pose?.cropped && piece && shoulderPanel(piece.item.name)) {
    const jacket = piece.kind === "outerwear";
    const collared = jacket || /\b(?:oxford|button|polo|blouse|shirt)\b/i.test(piece.item.name) &&
      !/\b(?:tee|t[- ]?shirt)\b/i.test(piece.item.name);
    const opening = collared ? "M-40 118 Q-29 146 0 165 Q29 146 40 118" : "M-40 118 C-40 177 40 177 40 118";
    // Use a side swatch for a button front. Sampling the centre would turn
    // one button or a placket into a stripe as wide as the torso.
    let fabric = piece;
    if (collared && !piece.side) {
      const cloth = document.createElement("canvas");
      // Stay inside the shirt front, away from the neckline, cuffs and
      // background at the edges. A jacket already samples a shoulder panel.
      const [x,y,w,h] = jacket ? [6,8,48,160] : [24,46,30,86];
      cloth.width = w;
      cloth.height = h;
      cloth.getContext("2d")!.drawImage(piece.swatch, x, y, w, h, 0, 0, w, h);
      piece.side = cloth;
    }
    if (piece.side) fabric = { ...piece, swatch: piece.side };
    const left = sleeveEdge(pose, piece.item.name, -1)!;
    const right = sleeveEdge(pose, piece.item.name, 1)!;
    const width = Math.max(180, left.outer, right.outer);
    const outline = opening +
      ` Q139 115 165 162 Q${right.outer} 204 ${right.outer} ${right.bottom-8}` +
      ` Q${right.outer-36} ${right.bottom+7} 113 ${right.bottom} L104 480 H-104 L-113 ${left.bottom}` +
      ` Q${36-left.outer} ${left.bottom+7} ${-left.outer} ${left.bottom-8} Q${-left.outer} 204 -165 162 Q-139 115 -40 118 Z`;
    panel(ctx, outline, -width,110,width*2,380,fabric);
    if (collared) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#301b2840";
      ctx.stroke(new Path2D("M-5 165V480 M5 165V480"));
      for (let i=188;i<480;i+=44) {
        ctx.beginPath(); ctx.arc(0,i,2.8,0,2*Math.PI);
        ctx.fillStyle = "#fff8ea99";
        ctx.fill(); ctx.stroke();
      }
      for (const side of [-1,1]) {
        ctx.save();
        ctx.scale(side,1);
        panel(ctx,"M40 118 Q29 146 0 165 L42 189 L60 128 Z",0,118,60,72,fabric);
        if (jacket) ctx.stroke(new Path2D("M60 128 L72 185 L55 182 L64 201 L0 277"));
        ctx.restore();
      }
    }
    return;
  }
  const c = shape.chest / 2 + 9, waist = shape.waist / 2 + 12, hips = shape.hips / 2 + 13;
  const shoulder = c * .86 + 22;
  const dress = piece?.kind === "dress";
  const hem = dress ? (/\bmini\b/i.test(piece.item.name) ? 620 : /\bmaxi\b/i.test(piece.item.name) ? 942 : 797) : 480;
  const edge = dress ? hips * 1.43 : hips;
  const w = Math.max(shoulder, edge, waist, c);
  const short = !piece || /\b(tee|t[- ]?shirt|short sleeve)\b/i.test(piece.item.name);
  const end = short ? 295 : 495;
  const cuff = shoulder + (short ? 57 : 100);
  if (shoulderPanel(piece?.item.name ?? "")) {
    if (pose && piece) {
      for (const arm of pose.arms) sleeve(ctx,piece,arm.shoulder,arm.elbow,pose.span*.33,short);
    } else for (const dir of [1,-1]) {
      ctx.save();
      ctx.scale(dir,1);
      panel(ctx, 'M'+(shoulder-16)+' 177 Q'+(shoulder+26)+' 175 '+(shoulder+37)+' 238 L'+cuff+' '+end+
        ' l-48 12 L'+(c-29)+' 240 Z', c-30,170,cuff-c+34,end-154,piece);
      ctx.restore();
    }
  }
  const side = 'Q'+(c+6)+' 265 '+waist+' 370 Q'+hips+' 452 '+edge+' '+hem;
  const path = 'M-36 157 Q0 213 36 157 L'+shoulder+' 178 '+side+' Q0 '+(hem+22)+' '+(-edge)+' '+hem+
    ' Q'+(-hips)+' 452 '+(-waist)+' 370 Q'+(-c-6)+' 265 '+(-shoulder)+' 178 Z';
  panel(ctx, path,-w,154,2*w,hem-134,piece);
  if (piece && pose && !short && shoulderPanel(piece.item.name)) {
    for (const arm of pose.arms) if (arm.wrist) sleeve(ctx,piece,arm.elbow,arm.wrist,pose.span*.265);
  }
  if (piece?.kind === "outerwear") {
    ctx.strokeStyle = "#20121688";
    ctx.stroke(new Path2D("M0 190V486 M-36 157 L-62 215 L-44 217 L-59 228 L0 315 L59 228 L44 217 L62 215 L36 157"));
  } else if (piece && /\b(shirt|blouse)\b/i.test(piece.item.name) && !short) {
    ctx.strokeStyle = "#301b2844";
    ctx.stroke(new Path2D("M0 190V486 M-36 157 L-55 209 L0 190 L55 209 L36 157"));
    for (let i=221;i<480;i+=44) {
      ctx.beginPath(); ctx.arc(4,i,3.5,0,2*Math.PI); ctx.stroke();
    }
  }
}

function lower(ctx: Canvas, shape: Shape, piece?: Piece) {
  const h = shape.hips / 2 + 9, w = shape.waist / 2 + 7;
  const hem = /\b(shorts|mini)\b/i.test(piece?.item.name ?? "") ? 613 : 935;
  const skirt = /\b(skirt|skort)\b/i.test(piece?.item.name ?? "");
  const legs = skirt ? 'L'+(h+48)+' 757 Q0 790 '+(-h-48)+' 757' :
    'L'+(h-12)+' '+hem+' h-'+(h-36)+' L0 534 L-24 '+hem+' H'+(12-h);
  const path = 'M'+(-w)+' 374 Q0 394 '+w+' 374 Q'+(h+13)+' 460 '+h+' 502 '+legs+
    ' L'+(-h)+' 502 Q'+(-h-13)+' 460 '+(-w)+' 374 Z';
  const edge = Math.max(h + (skirt ? 52 : 12), w);
  panel(ctx,path,-edge,370,edge*2,skirt ? 423 : hem-366,piece,"#4c4648");
}

function shoes(ctx: Canvas, shape: Shape, piece?: Piece) {
  for (const dir of [-1,1]) {
    ctx.save();
    ctx.scale(dir, 1);
    ctx.translate(shape.hips / 4 - 4,0);
    panel(ctx,"M-18 944 L20 944 Q23 961 49 976 Q61 995 9 993 L-19 990Z",-20,942,78,53,piece,"#38282b");
    ctx.restore();
  }
}

export function dress(ctx: Canvas, shape: Shape, pieces: Piece[], pose?: Pose) {
  for (const p of pieces) {
    if (p.kind === "shoes") shoes(ctx,shape,p);
    else if (p.kind === "bottom" || p.kind === "hosiery") lower(ctx,shape,p);
    else upper(ctx,shape,p,pose);
  }
}

export function avatar(ctx: Canvas, shape: Shape, pieces: Piece[]) {
  ctx.save();
  ctx.clearRect(0,0,600,1080);
  ctx.translate(300,35);
  ctx.fillStyle = "#49332b22";
  ctx.beginPath(); ctx.ellipse(0,994,156,14,0,0,2*Math.PI); ctx.fill();
  const wood = "#ceac91";
  panel(ctx,"M-27 99 L-31 153 L-69 177 L0 227 L69 177 L31 153 L27 99Z",-70,99,140,128,undefined,wood);
  panel(ctx,"M-53 66 Q-57 0 0 0 Q57 0 53 66 C45 151 -45 151 -53 66Z",-56,0,112,136,undefined,wood);
  panel(ctx,"M-52 86 C-91 -23 78 -34 54 85 Q29 73 8 37 Q-16 63 -52 86Z",-65,-9,130,97,undefined,"#4a3030");
  for (const d of [-1,1]) {
    ctx.save();
    ctx.scale(d,1);
    const shoulder = (shape.chest / 2 + 9) * .86 + 22;
    ctx.translate(shoulder,0);
    panel(ctx,"M-13 203 Q20 179 34 258 L86 490 Q108 578 67 551 L47 481 L-14 260Z",-17,185,119,387,undefined,wood);
    ctx.translate(shape.hips / 4 - shoulder,0);
    panel(ctx,"M-45 501 L45 501 L22 939 L16 968 H-17Z",-45,501,90,467,undefined,wood);
    ctx.restore();
  }
  shoes(ctx,shape);
  if (!pieces.some(p => p.kind === "bottom" || p.kind === "dress")) lower(ctx,shape);
  if (!pieces.some(p => ["top","dress","outerwear"].includes(p.kind))) upper(ctx,shape);
  dress(ctx,shape,pieces);
  ctx.restore();
}
