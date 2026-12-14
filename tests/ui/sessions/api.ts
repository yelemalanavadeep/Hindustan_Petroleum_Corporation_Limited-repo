// Browser side of the test: Edge Function calls go to the local server that runs the REAL auth-session / admin-accounts functions.
// Only the browser's Supabase client is a stand-in: entering the authenticator code asks the test server to mark the code as freshly entered.
export class ApiError extends Error{code?:string;status?:number;constructor(m:string,code?:string,status?:number){super(m);this.code=code;this.status=status}}
export async function fn<T=any>(name:string,body:any={}):Promise<T>{
 const r=await fetch('/fn/'+name,{method:'POST',body:JSON.stringify(body)});const j=await r.json();
 if(!r.ok)throw new ApiError(j.error,j.code,r.status);return j}
export const supabase:any={auth:{refreshSession:async()=>({}),
 mfa:{listFactors:async()=>({data:{totp:[{id:'f1',status:'verified'}]},error:null}),
  challengeAndVerify:async({code}:any)=>{const r=await fetch('/__totp',{method:'POST',body:JSON.stringify({code})});return r.ok?{error:null}:{error:{message:'bad'}}}}}};
