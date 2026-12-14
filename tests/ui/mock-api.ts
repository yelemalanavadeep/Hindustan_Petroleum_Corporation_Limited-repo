// Test double for src/api.ts: talks to the in-memory mock backend in run.mjs (no Supabase, no secrets).
export const configured=true;
export class ApiError extends Error{code?:string;status?:number;constructor(m:string,code?:string,status?:number){super(m);this.code=code;this.status=status}}
export const whenExpired=()=>()=>{};
export async function fn<T=any>(name:string,body:Record<string,any>={}):Promise<T>{
 const r=await fetch('/__fn/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new ApiError(j.error||'Request failed.',j.code,r.status);return j}
// only the one table the public site reads: site_published (anonymous read)
export const supabase:any={from:(_t:string)=>({select:()=>({eq:()=>({maybeSingle:async()=>{const r=await fetch('/__published');return r.ok?{data:await r.json(),error:null}:{data:null,error:{message:'x'}}}})})}),auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}};
