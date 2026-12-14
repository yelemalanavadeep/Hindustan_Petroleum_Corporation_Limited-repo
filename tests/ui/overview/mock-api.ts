// In-page stand-in for ../../../src/api. Behaviour is driven by window.__cfg so tests can change data, errors and latency.
const w=window as any;
const cfg=()=>w.__cfg;const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
w.__calls={rpc:0,from:0};w.__cbs=[] as any[];w.__removed=0;
export const configured=true;
function builder(table:string){
 const f:any={eq:[],in:[],gte:[],ord:null,lim:1e9};
 const b:any={select(){return b},eq(c:string,v:any){f.eq.push([c,v]);return b},in(c:string,v:any[]){f.in.push([c,v]);return b},gte(c:string,v:any){f.gte.push([c,v]);return b},
  order(c:string,o:any){f.ord=[c,o?.ascending!==false];return b},limit(n:number){f.lim=n;return b},
  then(res:any,rej:any){return (async()=>{w.__calls.from++;await sleep(cfg().delay||0);const e=cfg().tableError?.[table];if(e)return{data:null,error:{message:e}};
   let r=[...(cfg().tables[table]||[])];f.eq.forEach(([c,v]:any)=>r=r.filter(x=>x[c]===v));f.in.forEach(([c,v]:any)=>r=r.filter(x=>v.includes(x[c])));f.gte.forEach(([c,v]:any)=>r=r.filter(x=>new Date(x[c])>=new Date(v)));
   if(f.ord)r.sort((a,b)=>(a[f.ord[0]]>b[f.ord[0]]?1:-1)*(f.ord[1]?1:-1));return{data:r.slice(0,f.lim),error:null}})().then(res,rej)}};return b}
export const supabase={
 from:builder,
 async rpc(name:string,args?:any){w.__calls.rpc++;await sleep(cfg().delay||0);const e=cfg().rpcError?.[name];if(e)return{data:null,error:typeof e==='string'?{message:e}:e};return{data:cfg().rpc[name],error:null}},
 channel(n:string){const ch:any={on(_t:string,f:any,cb:any){w.__cbs.push({table:f.table,cb});return ch},subscribe(cb:any){setTimeout(()=>cb(cfg().channelStatus||'SUBSCRIBED'),20);return ch}};return ch},
 removeChannel(){w.__removed++},
 auth:{async getSession(){return{data:{session:{expires_at:cfg().sessionExpires??Math.floor(Date.now()/1000)+3600}}}}}};
