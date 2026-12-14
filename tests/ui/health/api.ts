// Browser side of the test: Edge Function calls go to the local server running the REAL system-health function. Only the browser-side
// Supabase client (auth.getUser, data API) is a stand-in, switchable from the test through window.__bro / window.__fnDown.
export class ApiError extends Error{code?:string;constructor(m:string,code?:string){super(m);this.code=code}}
export async function fn<T=any>(name:string,body:any={}):Promise<T>{
 if((window as any).__fnDown)throw new ApiError('Cannot reach the server. Check your connection and try again.','NETWORK');
 const r=await fetch('/fn/'+name,{method:'POST',body:JSON.stringify(body)});const j=await r.json();
 if(!r.ok)throw new ApiError(j.error,j.code);return j}
const bro=()=>(window as any).__bro||{auth:'ok',api:'ok'};
export const supabase:any={
 auth:{getUser:async()=>{await new Promise(r=>setTimeout(r,15));const s=bro().auth;return s==='ok'?{data:{user:{id:'x'}},error:null}:s==='expired'?{data:{user:null},error:{status:401,message:'expired'}}:{data:{user:null},error:{status:0,name:'AuthRetryableFetchError',message:'fetch failed'}}},
  mfa:{listFactors:async()=>({data:{totp:[]},error:null}),challengeAndVerify:async()=>({error:null})}},
 from:()=>({select:()=>({limit:async()=>{await new Promise(r=>setTimeout(r,10));return bro().api==='ok'?{data:[],error:null,status:200}:{data:null,error:{message:'x'},status:0}}})})};
