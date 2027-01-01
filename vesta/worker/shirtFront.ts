import { z } from "zod";
import { within, type Picture } from "./pictures";

// Coordinates are thousandths of the public catalog image. The Worker always
// takes pixels from its own copy of the exact listing, never from this hint.
export const shirtOutline = z.object({
  mid:z.number().int().min(390).max(610), span:z.number().int().min(330).max(600),
  y:z.number().int().min(175).max(510), bottom:z.number().int().min(500).max(810),
  sides:z.array(z.number().int().min(0).max(1000)).length(82),
});
export type ShirtOutline = z.infer<typeof shirtOutline>;

// For a tight portrait the shirt reference need only show the upper panel.
// The side bounds separate light sleeves from a light studio background.
// Only remove a contrasting neckline connected to the top, so an enclosed
// pocket seam or dark shirt button stays in place.
export function shirtFront(picture: Picture, top: number, outline: ShirtOutline, size: number) {
  const { width:w, height:h, data } = picture;
  const { mid, span, y:shoulders, bottom, sides } = outline;
  if (shoulders-top < 90 || shoulders-top > 205 || bottom-shoulders < 225 || bottom-top < 360) return;
  for (let i=0; i<sides.length; i+=2) {
    const l=sides[i], r=sides[i+1];
    if (r-l < 70 || r-l > 960 || (i && (Math.abs(l-sides[i-2])>155 || Math.abs(r-sides[i-1])>155))) return;
    if (top+(bottom-top)*i/80 >= shoulders && (l > mid-span*.37 || r < mid+span*.37)) return;
  }
  const a=Math.floor(h*top/1000), b=Math.floor(h*bottom/1000);
  const y0=Math.round(h*shoulders/1000), center=Math.round(w*mid/1000), s=w*span/1000;
  // Read the fabric on both sides of the buttons. Leave strong shadows,
  // saturated colors and poorly separated panels in the original crop.
  const panels = [-1,1].map(sign => {
    const channels:number[][] = [[],[],[]];
    for (let y=y0+Math.floor((b-y0)*.3); y<y0+(b-y0)*.7; y+=2) {
      for (let x=Math.floor(s*.13); x<s*.31; x+=2) {
        const i=(y*w+center+sign*x)*4;
        for (let c=0;c<3;c++) channels[c].push(data[i+c]);
      }
    }
    return channels.map(values=>values.sort((u,v)=>u-v)[values.length>>1]);
  });
  const color=panels[0].map((v,i)=>(v+panels[1][i])/2);
  if (Math.min(...color)<165 || Math.max(...color)-Math.min(...color)>35 ||
      panels[0].some((v,i)=>Math.abs(v-panels[1][i])>27)) return;

  const remove=new Uint8Array(w*b), queue=new Uint32Array(w*(b-a));
  let count=0;
  function add(x:number,y:number) {
    if (x<0 || x>=w || y<a || y>=b) return;
    const j=y*w+x, i=j*4;
    if (remove[j]) return;
    const r=data[i]-color[0], g=data[i+1]-color[1], blue=data[i+2]-color[2];
    if (-(r+g+blue)/3 <= 82 && Math.max(r,g,blue)-Math.min(r,g,blue)<=38) return;
    remove[j]=1;
    queue[count++]=j;
  }
  for (let x=0;x<w;x++) add(x,a);
  for (let i=0;i<count;i++) {
    const x=queue[i]%w, y=Math.floor(queue[i]/w);
    add(x-1,y); add(x+1,y); add(x,y-1); add(x,y+1);
  }

  const out=data.slice();
  let opening=0;
  for (let y=a;y<b;y++) {
    const line=40*(y-a)/(b-a), index=Math.floor(line)*2, f=line-index/2;
    const edge=(i:number)=>Math.round(w*(sides[i]*(1-f)+sides[i+2]*f)/1000);
    const left=edge(index), right=edge(index+1);
    let kept=0;
    for (let x=0;x<w;x++) {
      const j=y*w+x;
      if (x>=left && x<right && !remove[j]) { kept++; continue; }
      if (y>=y0+(b-y0)*.57 && Math.abs(x-center)<s*.30) return;
      out.fill(184,j*4,j*4+3);
    }
    if (y<a+(y0-a)*.22) opening+=right-left-kept;
    if (y>=y0 && kept<s*.61) return;
  }
  // If the upper frame did not distinguish the seller from the shirt,
  // or a flood reached the shirt front, leave the previous crop alone.
  if (opening < (y0-a)*s*.022) return;
  // Do not leave a contrasting hand or waistband along the lower edge.
  // A single dark button is too small to justify cutting away the front.
  let end=b;
  for (let y=b-1;y>=a+.82*(b-a);y--) {
    let run=0;
    for (let x=0;x<w;x++) {
      const i=4*(y*w+x);
      const r=out[i],g=out[i+1],blue=out[i+2];
      if (Math.min(r,g,blue)<105 || Math.max(r,g,blue)-Math.min(r,g,blue)>52) run++;
      else run=0;
      if (run>s*.065) break;
    }
    if (run<=s*.065) continue;
    end=y-Math.ceil(h*.017); // Keep a margin above a tapered cuff or waistband.
    if (end-a < .84*(b-a) || end-y0 < .2*h) return;
  }
  return within({width:w,height:h,data:out},size,{left:0,right:w,top:a,bottom:end});
}
