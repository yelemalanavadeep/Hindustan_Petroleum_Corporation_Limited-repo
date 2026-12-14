// Browser side of the test: Edge Function calls go to the local server running the REAL functions. Only Auth (session + authenticator) is simulated.
export class ApiError extends Error{code?:string;constructor(m:string,code?:string){super(m);this.code=code}}
let fresh=false;
export async function fn<T=any>(name:string,body:any={}):Promise<T>{
 const r=await fetch('/fn/'+name,{method:'POST',headers:{'x-fresh':fresh?'1':'0'},body:JSON.stringify(body)});const j=await r.json();
 if(!r.ok)throw new ApiError(j.error,j.code);return j}
export const supabase:any={auth:{mfa:{listFactors:async()=>({data:{totp:[{id:'f1',status:'verified'}]},error:null}),
 challengeAndVerify:async({code}:any)=>{fresh=code==='123456';return {error:fresh?null:{message:'bad code'}}}}}};
