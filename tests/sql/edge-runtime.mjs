// Runs the REAL Edge Functions (index.ts + _shared) in Node. Only two things are stood in: the Deno globals and the
// Supabase client, which here talks to the PGlite database (rpc -> real SQL functions). Passwords/sessions are simulated.
import {createRequire} from 'node:module';import path from 'node:path';import fs from 'node:fs';import os from 'node:os';import {pathToFileURL} from 'node:url';
const need=p=>{for(const b of [process.env.ESBUILD_DIR,'./node_modules','/opt/npm-tools/node_modules'])try{return createRequire(path.resolve(b||'.')+'/x.js')(p)}catch{}throw new Error(p+' not found')};
const root=path.resolve(import.meta.dirname,'../..');
export const PASSWORD='Correct-Horse-9';
export function client(db){
 const rpc=async(name,args={})=>{const k=Object.keys(args);
  try{const call=`public.${name}(${k.map((a,i)=>a+' => $'+(i+1)).join(',')})`;const r=await db.query(`select ${name==='bp_profile_by_code'?`to_jsonb(${call})`:call} as r`,k.map(a=>args[a]!==null&&typeof args[a]==='object'?JSON.stringify(args[a]):args[a]));
   return {data:r.rows[0].r===undefined?null:JSON.parse(JSON.stringify(r.rows[0].r)),error:null}}
  catch(e){return {data:null,error:{code:e.code==='42883'?'PGRST202':e.code,message:e.message}}}};
 const from=table=>{let cols='*';const w=[];const q={select(c){cols=c;return q},eq(k,v){w.push([k,v]);return q},
   async single(){const r=await db.query(`select ${cols} from public.${table} where ${w.map((x,i)=>x[0]+'=$'+(i+1)).join(' and ')}`,w.map(x=>x[1]));return {data:r.rows[0]??null,error:null}},maybeSingle(){return q.single()},
   async limit(n){try{const r=await db.query(`select ${cols} from public.${table} limit ${+n}`);return {data:r.rows,error:null,status:200}}catch(e){return {data:null,error:{code:e.code,message:e.message},status:400}}}};return q};
 return {rpc,from,auth:{
  // Like Supabase Auth: a token that carries a session_id is refused once that session no longer exists in auth.sessions.
  getUser:async t=>{try{const c=JSON.parse(Buffer.from(t.split('.')[1],'base64url'));if(!t.endsWith('.signed'))return {data:null,error:{message:'bad signature'}};
   if(c.session_id){const r=await db.query('select 1 from auth.sessions where id=$1 and user_id=$2 and (not_after is null or not_after>now())',[c.session_id,c.sub]);if(!r.rows.length)return {data:null,error:{message:'Session from session_id claim in JWT does not exist',status:403}}}
   return {data:{user:{id:c.sub}},error:null}}catch{return {data:null,error:{message:'bad token'}}}},
  // A correct password for a known login alias creates a real session (its user agent and address are the SERVER's, as with Supabase Auth called from an Edge Function).
  signInWithPassword:async({email,password})=>{if(password!==PASSWORD)return {data:{session:null},error:{message:'no'}};
   const u=(await db.query('select id,mfa_required from public.profiles where login_alias=$1',[email])).rows[0];if(!u)return {data:{session:{}},error:null};
   const sid=(await db.query("insert into auth.sessions(user_id,user_agent,ip,aal) values($1,'Deno/1.40.0 (variant; stub)','10.0.0.1','aal1') returning id",[u.id])).rows[0].id;
   await db.query('insert into auth.refresh_tokens(user_id,session_id,revoked) values($1,$2,false)',[u.id,sid]);
   return {data:{session:{access_token:token(u.id,{aal:'aal1',sid,totpAge:null}),refresh_token:'rt-'+sid,expires_at:Math.floor(Date.now()/1000)+3600}},error:null}},
  admin:{updateUserById:async()=>({error:null}),listUsers:async()=>globalThis.__authAdminDown?{data:null,error:{message:'invalid key'}}:{data:{users:[]},error:null},
   signOut:async(jwt,scope='global')=>{const c=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));if(!c.session_id)return {error:null};
    if(scope==='local'){await db.query('delete from auth.refresh_tokens where session_id=$1',[c.session_id]);await db.query('delete from auth.sessions where id=$1',[c.session_id])}
    else if(scope==='others'){await db.query('delete from auth.refresh_tokens where user_id=$1 and session_id<>$2',[c.sub,c.session_id]);await db.query('delete from auth.sessions where user_id=$1 and id<>$2',[c.sub,c.session_id])}
    else{await db.query('delete from auth.refresh_tokens where user_id=$1',[c.sub]);await db.query('delete from auth.sessions where user_id=$1',[c.sub])}
    return {error:null}}}}}}
/** token as Supabase Auth would issue it; totpAge = seconds since the authenticator code was entered (null = never) */
export const token=(sub,{aal='aal2',totpAge=0,sid}={})=>'h.'+Buffer.from(JSON.stringify({sub,aal,...(sid?{session_id:sid}:{}),amr:totpAge===null?[{method:'password',timestamp:Date.now()/1000}]:[{method:'totp',timestamp:Math.floor(Date.now()/1000)-totpAge}]})).toString('base64url')+'.signed';
export const ENV={SUPABASE_URL:'https://testproj.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'secret',BP_HASH_PEPPER:'p'};
export async function loadFunctions(db,names,env={}){
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'bp-edge-'));const fns={};globalThis.__sb=client(db);
 for(const n of names){let handler;
  globalThis.Deno={env:{get:k=>({...ENV,...env})[k]},serve:h=>{handler=h}};
  await need('esbuild').build({entryPoints:[root+'/supabase/functions/'+n+'/index.ts'],bundle:true,format:'esm',outfile:out+'/'+n+'.mjs',logLevel:'error',
   plugins:[{name:'sb',setup(b){b.onResolve({filter:/^npm:@supabase/},()=>({path:'sb',namespace:'sb'}));b.onLoad({filter:/.*/,namespace:'sb'},()=>({contents:'export const createClient=()=>globalThis.__sb;'}))}}]});
  await import(pathToFileURL(out+'/'+n+'.mjs').href);fns[n]=handler}
 return async(name,tok,body,headers={})=>{const r=await fns[name](new Request('http://x/'+name,{method:'POST',headers:{authorization:'Bearer '+tok,...headers},body:JSON.stringify(body)}));return {status:r.status,...await r.json()}};
}
