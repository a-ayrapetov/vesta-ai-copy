import { draw, type Picture, type Box } from "./pictures";

// A jacket is a foreground layer. Only edit the connected, visible original
// shirt. A uniform scene, a tiny patch or an ambiguous edge gets no mask.
export function shirtLayer(original: Picture, generated: Picture, head: Box, chin: number, frame?: Box) {
  const {width:w,height:h,data} = original;
  const span = (head.right-head.left)/1.6;
  const center = Math.round((head.right+head.left)/2);
  const x1 = Math.max(1,Math.floor(center-.86*span)), x2 = Math.min(w-2,Math.ceil(center+.86*span));
  const y1 = Math.max(1,Math.floor(chin)), y2 = Math.min(h-2,Math.ceil(chin+2.95*span));
  const seedY = Math.round(chin+.77*span);
  if (span<32 || w*h>2_500_000 || seedY>=y2 || center<=x1 || center>=x2) return;
  const sample = (x:number,y:number) => 4*(x+y*w);
  const rgb = [0,1,2].map(c=>{
    const values:number[]=[];
    for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) values.push(data[sample(center+i,seedY+j)+c]);
    return values.sort((a,b)=>a-b)[12];
  });
  // Chroma direction survives folds and shadows better than raw brightness.
  // A neutral seed gives too little separation from a dark outer layer.
  const u=rgb[0]-rgb[1], v=rgb[1]-rgb[2], length=Math.hypot(u,v);
  if (length<14 || (u>0 && v>0 && u>v*.55)) return;
  const light=rgb[0]+rgb[1]+rgb[2];
  const mask = new Uint8Array(w*h);
  const queue = new Int32Array(w*h);
  let end=0;
  const push = (index:number) => {
    if (mask[index]) return;
    const x=index%w,y=Math.floor(index/w);
    if (x<x1 || x>x2 || y<y1 || y>y2) return;
    mask[index]=1;
    const at=index*4, r=data[at], g=data[at+1], b=data[at+2];
    const a=r-g, d=g-b;
    const projection=(a*u+d*v)/(length*length);
    if (projection<.23 || projection>1.8 || Math.abs(a*v-d*u)>6.8*length ||
        r+g+b<.19*light || r+g+b>1.7*light) return;
    mask[index]=2;
    queue[end++]=index;
  };
  push(center+seedY*w);
  if (!end) return;
  // An object may split the shirt. Only resume at the same fabric on
  // the centerline, without painting the object that separates the folds.
  for(let y=seedY+1;y<=y2;y++) push(center+y*w);
  let left=w,right=0,top=h,bottom=0,edges=0;
  for(let i=0;i<end;i++) {
    const k=queue[i], x=k%w, y=Math.floor(k/w);
    if(x===x1 || x===x2) edges++;
    left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
    push(k-1); push(k+1); push(k-w); push(k+w);
  }
  if(end<span*span*.43 || right-left<span*.43 || bottom-top<span*.82 || edges>span*.45) return;
  const box = frame ?? {left:0,top:0,right:w,bottom:h};
  if (box.left>left || box.top>top || box.right<=right || box.bottom<=bottom) return;
  const edited = draw(generated,{left:0,top:0,right:generated.width,bottom:generated.height},
    box.right-box.left,box.bottom-box.top);
  const out = data.slice();
  const feather = Math.min(7, Math.max(2, Math.round(span*.04)));
  // Sum local coverage over a square rather than sampling just four
  // directions. Limit the extra buffer to the torso.
  const stride=right-left+2;
  const sum=new Int32Array(stride*(bottom-top+2));
  for(let y=top;y<=bottom;y++){
    let row=0;
    for(let x=left;x<=right;x++){
      if(mask[w*y+x]===2) row++;
      const pos=stride*(y-top+1)+x-left+1;
      sum[pos]=sum[pos-stride]+row;
    }
  }
  for(let i=0;i<end;i++) {
    const k=queue[i], at=4*k;
    const src = 4 * ((Math.floor(k/w)-box.top)*edited.width + k%w-box.left);
    // Taper inside the fabric. A soft border preserves shadows against
    // folds and zippers without ever blending into a protected pixel.
    const x=k%w, y=Math.floor(k/w);
    const l=Math.max(0,x-left-feather), r=Math.min(stride-1,x-left+feather+1);
    const t=stride*Math.max(0,y-top-feather), b=stride*Math.min(bottom-top+1,y-top+feather+1);
    const fraction=(sum[b+r]-sum[b+l]-sum[t+r]+sum[t+l])/((2*feather+1)**2);
    const alpha=fraction*fraction;
    for(let c=0;c<3;c++) out[at+c]=Math.round(data[at+c]*(1-alpha)+edited.data[src+c]*alpha);
  }
  return {width:w,height:h,data:out};
}
