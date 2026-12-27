// The built screens (npm run build) with a stand-in API, so the clumsy user costs nothing: node test/phone/fake.mjs
import {fileURLToPath} from "node:url";
import { createServer } from "node:http"; import { readFileSync, existsSync, statSync } from "node:fs";
const D=fileURLToPath(new URL("../../dist",import.meta.url)); const T={js:"text/javascript",css:"text/css",html:"text/html",svg:"image/svg+xml",png:"image/png",woff2:"font/woff2",webmanifest:"application/manifest+json",wasm:"application/wasm"};
const P="/icon-512.png"; // The stand-in store never needs a live merchant or a network connection.
const it=(n)=>({id:`shop-${n}`,gid:`gid://shopify/p/${n}`,name:`Item ${n}`,image:P,images:[P],url:"https://example.com/x",store:"Store",priceCents:1999,sizes:["10","11"],about:"Nice."});
let n=0, kept=false, down=false; const log=[];
const old={chats:[{id:"c1",title:"old chat from the server",updatedAt:1}],turns:[{ask:"old chat from the server",reply:"Old reply.",rails:[{label:"Boots",items:[it("old1"),it("old2")]}]}],saved:[it("sv1")],closet:[{id:"own-abc",name:"Blue shirt",image:"/api/photos/abc",images:["/api/photos/abc"],sizes:[],about:"",owned:true}],fit:{audience:"masculine",heightCm:178,measurements:{bust:105,waist:92,hips:101},fitPreference:"regular",shape:null,shapeFound:"rectangle",shapeLabel:"Rectangle",advice:[]}};
createServer((q,s)=>{ const u=new URL(q.url,"http://x"); const J=(o,c=200)=>{s.writeHead(c,{"content-type":"application/json"});s.end(JSON.stringify(o));}; let b=""; q.on("data",(d)=>b+=d); q.on("end",()=>{
 if(u.pathname==="/_log") return J(log); if(u.pathname==="/_down"){down=u.search==="?1";return J(down);}
 if(down) return q.socket.destroy();
 if(u.pathname.startsWith("/api/")){ const r=`${q.method} ${u.pathname.slice(5)}`; log.push(r+(b?" "+b.replace(/data:image[^"]+/g,"<photo>").slice(0,700):""));
  if(r==="GET health") return J({status:"ok"}); if(r==="GET chats") return J(kept?old.chats:[]); if(r==="GET chats/c1") return J(old.turns); if(r==="GET saved") return J(kept?old.saved:[]); if(r==="GET closet") return J(kept?old.closet:[]); if(r==="GET fit") return J(kept?old.fit:null);
  if(r==="GET photos/abc"){s.writeHead(200,{"content-type":"image/png"});return s.end(readFileSync(D+"/icon-192.png"));} if(r==="DELETE me"){kept=false;return J({ok:true});}
  if(r==="GET ideas") return J([{title:"Dinner",ask:"dinner",items:[it("i1"),it("i2"),it("i3")]}]); if(r==="POST picks") return J([{label:"Shirt",items:[it("p1")]}]); if(r==="POST similar") return J([it("s1")]); if(r==="POST name") return setTimeout(()=>J({name:"Grey jacket"}),700);
  if(r==="POST tryon"){s.writeHead(200,{"content-type":"image/png"});return s.end(readFileSync(D+"/icon-512.png"));}
  if(r==="POST search"){
    const {message}=JSON.parse(b);
    s.writeHead(200,{"content-type":"application/x-ndjson"});
    return s.end(JSON.stringify({step:"done",chatId:"",by:"store",ask:message,reply:"Store results.",rails:[{label:"Store picks",items:[it("search")]}]})+"\n");
  }
  if(r==="POST chat"){ const m=JSON.parse(b); n++; s.writeHead(200,{"content-type":"application/x-ndjson"}); s.write(JSON.stringify({step:"looking",labels:["Boots"]})+"\n"); if(/err500/.test(m.message)){return s.end(JSON.stringify({step:"error",message:"Something broke. Try again."})+"\n");} if(/cutoff/.test(m.message)) return q.socket.destroy(); if(/garbage/.test(m.message)) return s.end("<html>oops</html>\n"); const wait=/slow/.test(m.message)?3500:400; if(/nothing/.test(m.message)) return setTimeout(()=>s.end(JSON.stringify({step:"done",chatId:"",by:"ai",ask:m.message,reply:"Nothing found.",rails:[]})+"\n"),300); return setTimeout(()=>s.end(JSON.stringify({step:"done",chatId:"",by:"ai",ask:m.message,reply:`Reply ${n}.`,rails:/four shoes/.test(m.message)?["Loafers","Sneakers","Ankle boots","Heels"].map((l)=>({label:l,items:[it(l+n)]})):[{label:"Boots",items:[it(`a${n}`),it(`b${n}`)]},{label:"Hat",items:[it(`h${n}`)]}],...(m.photo?{you:true,seen:"Dark hair."}:{})})+"\n"),wait);}
  return J({message:"no"},404);}
 let f=D+u.pathname; if(!existsSync(f)||statSync(f).isDirectory()) f=D+"/index.html"; s.writeHead(200,{"content-type":T[f.split(".").pop()]||"application/octet-stream"}); s.end(readFileSync(f)); });
}).listen(8898,()=>console.log("up"));
