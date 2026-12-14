// Supabase browser client (publishable key only) and the Edge Function caller. No secret key can exist here.
import {createClient} from '@supabase/supabase-js';
const url=(import.meta.env.VITE_SUPABASE_URL||'') as string;
// current convention: publishable key (sb_publishable_...). The legacy anon key name is still accepted.
const key=(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY||import.meta.env.VITE_SUPABASE_ANON_KEY||'') as string;
export const configured=!!url&&!!key&&!url.includes('YOUR-PROJECT');
export const supabase=createClient(url||'http://not-configured.invalid',key||'not-configured',{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:(typeof location!=='undefined'&&/\/admin(\.html)?$/.test(location.pathname)?'bp-admin-auth':'bp-auth')},realtime:{params:{eventsPerSecond:10}}});
export class ApiError extends Error{code?:string;status?:number;constructor(m:string,code?:string,status?:number){super(m);this.code=code;this.status=status}}
const onExpired=new Set<()=>void>();
export const whenExpired=(f:()=>void)=>{onExpired.add(f);return()=>{onExpired.delete(f)}};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
/** Calls an Edge Function. Only the person's own session token (or the publishable key for public calls) is sent. */
export async function fn<T=any>(name:string,body:Record<string,any>={},o:{retry?:boolean;timeout?:number}={}):Promise<T>{
 if(!configured)throw new ApiError('The app is not connected to Supabase yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.','NOT_CONFIGURED');
 const {data}=await supabase.auth.getSession();const token=data.session?.access_token;
 const attempt=async():Promise<T>=>{let r:Response;
  const ac=new AbortController(),to=setTimeout(()=>ac.abort(),o.timeout||30000);   // never hang forever on a stalled connection
  try{r=await fetch(`${url}/functions/v1/${name}`,{method:'POST',signal:ac.signal,headers:{'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+(token||key)},body:JSON.stringify(body)})}
  catch{throw new ApiError('Cannot reach the server. Check your connection and try again.','NETWORK')}finally{clearTimeout(to)}
  let j:any={};try{j=await r.json()}catch{}
  if(!r.ok){if(r.status===401&&token&&(j.code==='UNAUTHENTICATED'||j.code==='ACCOUNT_INACTIVE'))onExpired.forEach(f=>f());throw new ApiError(j.error||'Request failed.',j.code,r.status)}
  return j as T};
 try{return await attempt()}catch(e:any){if(o.retry&&e.code==='NETWORK'){await sleep(900);return attempt()}throw e}}
