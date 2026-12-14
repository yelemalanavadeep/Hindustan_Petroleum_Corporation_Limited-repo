// END-TO-END tests against a REAL Supabase STAGING project (never production). Skipped unless these are set:
//   BP_TEST_URL=https://xxxx.supabase.co  BP_TEST_PUBLISHABLE=sb_publishable_...  BP_TEST_SECRET=sb_secret_...  (secret stays on your machine)
// Prereqs: migrations 0001-0007 applied, functions deployed, ALLOWED_ORIGINS set. It creates its own users (prefix T<random>) and a test fuel rate.
import test from 'node:test';import assert from 'node:assert/strict';import {createHmac,randomUUID,randomBytes} from 'node:crypto';
const URL_=process.env.BP_TEST_URL,PUB=process.env.BP_TEST_PUBLISHABLE,SEC=process.env.BP_TEST_SECRET;
const run=URL_&&PUB&&SEC?test:test.skip;
const H=(k,t)=>({apikey:k,Authorization:'Bearer '+(t||k),'Content-Type':'application/json'});
const fn=async(name,body,tok)=>{const r=await fetch(`${URL_}/functions/v1/${name}`,{method:'POST',headers:H(PUB,tok),body:JSON.stringify(body)});let j={};try{j=await r.json()}catch{}return{status:r.status,...j}};
const rest=async(method,path,tok,body,key=PUB)=>{const r=await fetch(`${URL_}/rest/v1/${path}`,{method,headers:{...H(key,tok),Prefer:'return=representation'},body:body?JSON.stringify(body):undefined});let j=null;try{j=await r.json()}catch{}return{status:r.status,data:j}};
const svc=(m,p,b)=>rest(m,p,SEC,b,SEC);
const pw=()=>'Tp'+randomBytes(8).toString('hex')+'9';const RUN='T'+randomBytes(3).toString('hex').toUpperCase();
const id=s=>RUN+s;
// RFC 6238 TOTP (base32 secret)
const b32=s=>{const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const c of s.replace(/=+$/,''))bits+=A.indexOf(c).toString(2).padStart(5,'0');return Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)))};
const totp=sec=>{const c=Buffer.alloc(8);c.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac('sha1',b32(sec)).update(c).digest();const o=h[19]&15;return String(((h.readUInt32BE(o)&0x7fffffff)%1e6)).padStart(6,'0')};
const S={};
async function mkAdmin(){const alias=randomUUID()+'@login.bharath-petroleum.invalid',p=pw();
 const u=await (await fetch(`${URL_}/auth/v1/admin/users`,{method:'POST',headers:H(SEC),body:JSON.stringify({email:alias,password:p,email_confirm:true})})).json();
 await svc('POST','profiles',{id:u.id,user_code:id('ADM'),full_name:'Test Admin',role:'ADMIN',active:true,status:'ACTIVE',login_alias:alias,mfa_required:true,password_set_at:new Date().toISOString()});return{uid:u.id,user:id('ADM'),pw:p}}
const login=(user,p)=>fn('auth-login',{userId:user,password:p});
async function mkUser(role,uidCode){const r=await fn('admin-accounts',{action:'create',name:'Test '+role,role,userId:uidCode},S.adminTok);assert.equal(r.status,200,JSON.stringify(r));const p=pw();
 const c=await fn('auth-credential',{action:'complete',userId:uidCode,code:r.setup.code,password:p});assert.equal(c.status,200,JSON.stringify(c));return{uid:r.id,user:uidCode,pw:p}}
const tokOf=async u=>{const r=await login(u.user,u.pw);assert.equal(r.status,200,JSON.stringify(r));return r.session.access_token};

run('ADMIN: wrong password rejected; MFA required; wrong MFA code rejected; correct MFA opens admin API',async()=>{
 S.admin=await mkAdmin();const bad=await login(S.admin.user,'Wrong-pass-1234');assert.equal(bad.status,401);
 const ok=await login(S.admin.user,S.admin.pw);assert.equal(ok.status,200);S.tok1=ok.session.access_token;
 assert.equal((await fn('admin-accounts',{action:'next-id'},S.tok1)).status,403,'aal1 token must not reach admin API');
 const e=await (await fetch(`${URL_}/auth/v1/factors`,{method:'POST',headers:H(PUB,S.tok1),body:JSON.stringify({factor_type:'totp',friendly_name:'t'+RUN})})).json();
 const ch=await (await fetch(`${URL_}/auth/v1/factors/${e.id}/challenge`,{method:'POST',headers:H(PUB,S.tok1),body:'{}'})).json();
 const wrong=await fetch(`${URL_}/auth/v1/factors/${e.id}/verify`,{method:'POST',headers:H(PUB,S.tok1),body:JSON.stringify({challenge_id:ch.id,code:'000000'})});assert.ok(wrong.status>=400,'wrong MFA code must fail');
 const ch2=await (await fetch(`${URL_}/auth/v1/factors/${e.id}/challenge`,{method:'POST',headers:H(PUB,S.tok1),body:'{}'})).json();
 const good=await (await fetch(`${URL_}/auth/v1/factors/${e.id}/verify`,{method:'POST',headers:H(PUB,S.tok1),body:JSON.stringify({challenge_id:ch2.id,code:totp(e.totp.secret)})})).json();
 S.adminTok=good.access_token;assert.ok(S.adminTok);assert.equal((await fn('admin-accounts',{action:'next-id'},S.adminTok)).status,200)});
run('Admin creates OWNER/MANAGER/ACCOUNTANT/EMPLOYEE; unique ID; setup flow; each role logs in with its own role',async()=>{
 S.own=await mkUser('OWNER',id('OWN'));S.mgr=await mkUser('MANAGER',id('MGR'));S.acc=await mkUser('ACCOUNTANT',id('ACC'));S.e1=await mkUser('EMPLOYEE',id('E1'));S.e2=await mkUser('EMPLOYEE',id('E2'));
 const dup=await fn('admin-accounts',{action:'create',name:'x',role:'EMPLOYEE',userId:id('E1').toLowerCase()},S.adminTok);assert.equal(dup.status,400);
 for(const [k,role] of [['own','OWNER'],['mgr','MANAGER'],['acc','ACCOUNTANT'],['e1','EMPLOYEE'],['e2','EMPLOYEE']]){S[k+'Tok']=await tokOf(S[k]);const me=await fn('auth-session',{action:'me'},S[k+'Tok']);assert.equal(me.user.role,role);
  if(role!=='OWNER')assert.ok(!me.permissions.includes('rate.change'));}
 const o=await fn('auth-session',{action:'me'},S.ownTok);assert.ok(o.permissions.includes('rate.change'));assert.ok(!o.permissions.some(p=>p.startsWith('platform.')),'Owner must not hold platform admin permissions')});
run('setup code: single use; invalid code rejected; unknown/incorrect login messages identical (no enumeration)',async()=>{
 const r=await fn('admin-accounts',{action:'create',name:'x',role:'EMPLOYEE',userId:id('E3')},S.adminTok);const p=pw();
 assert.equal((await fn('auth-credential',{action:'complete',userId:id('E3'),code:'AAAA-AAAA-AAAA-AAAA-AAAA',password:p})).status,400);
 assert.equal((await fn('auth-credential',{action:'complete',userId:id('E3'),code:r.setup.code,password:p})).status,200);
 assert.equal((await fn('auth-credential',{action:'complete',userId:id('E3'),code:r.setup.code,password:pw()})).status,400,'reused code');
 const a=await login(id('NOPE'),'Whatever-12345'),b=await login(S.e1.user,'Whatever-12345');assert.equal(a.error,b.error);assert.equal(a.status,b.status)});
run('RATES: owner only; new sale uses latest rate; old sale keeps rate; idempotent; 10 parallel same key = 1 row',async()=>{
 assert.equal((await fn('fuel-rates',{action:'set',fuel:'Petrol',rate:100},S.mgrTok)).status,403);assert.equal((await fn('fuel-rates',{action:'set',fuel:'Petrol',rate:100},S.e1Tok)).status,403);
 const cur=(await rest('GET','fuel_rates?fuel_code=eq.Petrol&select=rate&order=id.desc&limit=1',S.ownTok)).data?.[0]?.rate;const r1=+(100+Math.random()*50).toFixed(2);
 assert.equal((await fn('fuel-rates',{action:'set',fuel:'Petrol',rate:r1===+cur?r1+1:r1},S.ownTok)).status,200);
 const key=randomUUID(),body={key,fuel:'Petrol',mode:'amount',value:500,payment:'Cash',nozzle:'P01',vehicle:'Car',reg:"A'; DROP TABLE transactions;--",notes:'x'};
 const rs=await Promise.all(Array.from({length:10},()=>fn('transactions',body,S.e1Tok)));assert.ok(rs.every(r=>r.status===200&&r.id===rs[0].id),'same sale id for every retry');
 const rows=await rest('GET',`transactions?idempotency_key=eq.${key}&select=rate,amount`,S.e1Tok);assert.equal(rows.data.length,1);S.rate1=rows.data[0].rate;
 assert.equal((await fn('fuel-rates',{action:'set',fuel:'Petrol',rate:+S.rate1+7},S.ownTok)).status,200);
 const t2=await fn('transactions',{...body,key:randomUUID(),reg:'B'},S.e1Tok);assert.equal(+t2.tx.rate,+S.rate1+7);
 const old=await rest('GET',`transactions?idempotency_key=eq.${key}&select=rate`,S.ownTok);assert.equal(+old.data[0].rate,+S.rate1,'historical rate unchanged');
 assert.equal((await fn('transactions',{...body,key:randomUUID(),rate:1,value:10},S.e1Tok)).tx.rate!==1,true,'browser rate ignored');
 assert.equal((await fn('transactions',{...body,key:randomUUID(),value:-5},S.e1Tok)).status,400)});
run('ISOLATION and spoofing: employee cannot read others, write tables, call bp_* RPCs, or use admin APIs',async()=>{
 const mine=await rest('GET','transactions?select=employee_id',S.e2Tok);assert.equal(mine.data.length,0,'e2 sees none of e1');
 const all=await rest('GET','transactions?select=employee_id',S.mgrTok);assert.ok(all.data.length>0);
 assert.ok([401,403].includes((await rest('POST','transactions',S.e1Tok,{employee_id:S.e2.uid,fuel_code:'Petrol',rate:1,entered_mode:'amount',entered_value:1,litres:1,amount:1,calc_version:'x',payment_method:'Cash',idempotency_key:randomUUID()})).status));
 assert.ok([401,403,404].includes((await rest('POST','rpc/bp_create_transaction',S.e1Tok,{p_actor:S.e2.uid})).status));
 assert.ok([401,403,404].includes((await rest('POST','rpc/bp_set_fuel_rate',S.e1Tok,{p_actor:S.own.uid,p_fuel:'Petrol',p_rate:1})).status));
 for(const f of ['admin-accounts','admin-permissions','admin-recovery','admin-mfa','import-data']){const r=await fn(f,{action:'list'},S.e1Tok);assert.ok([401,403].includes(r.status),f+' '+r.status)}
 assert.equal((await fn('admin-accounts',{action:'next-id'}, 'garbage.token.value')).status,401);assert.equal((await fn('admin-accounts',{action:'next-id'})).status,401);
 assert.equal((await fn('admin-permissions',{action:'set-overrides',profileId:S.e1.uid,changes:{'rate.change':true}},S.e1Tok)).status,403,'no self-promotion');
 assert.equal((await fn('admin-permissions',{action:'set-overrides',profileId:S.e1.uid,changes:{'rate.change':true}},S.adminTok)).status,400,'locked permission cannot be granted');
 assert.equal((await fn('admin-accounts',{action:'create',name:'x',role:'ADMIN',userId:id('EVIL')},S.ownTok)).status,403,'Owner cannot create admins');
 assert.equal((await fn('auth-session',{action:'me',role:'ADMIN'},S.e1Tok)).user.role,'EMPLOYEE','role spoof ignored');
 assert.equal((await rest('GET','profiles?select=login_alias',S.ownTok)).status>=400,true,'login_alias is not selectable');
 assert.equal((await rest('GET','security_events?select=*',S.ownTok)).data?.length??0,0)});
run('AUDIT immutability and permission-gated reads',async()=>{
 assert.ok([401,403].includes((await rest('DELETE','audit_log?id=gt.0',S.ownTok)).status));assert.ok([401,403].includes((await rest('PATCH','audit_log?id=gt.0',S.ownTok,{action:'x'})).status));
 const d=await svc('DELETE','audit_log?id=gt.0');assert.ok(d.status>=400,'even service_role cannot delete (trigger)');
 assert.equal((await rest('GET','audit_log?select=user_code',S.e1Tok)).data.every(a=>a.user_code===S.e1.user),true)});
run('BUSINESS ops sync: attendance, delivery, dip, expense, correction, shift visible to authorized roles only',async()=>{
 assert.equal((await fn('business-ops',{action:'clock',kind:'in'},S.e1Tok)).status,200);assert.equal((await fn('business-ops',{action:'clock',kind:'in'},S.e1Tok)).status,400,'double clock-in');
 assert.equal((await rest('GET','attendance?select=id',S.mgrTok)).data.length>=1,true);assert.equal((await rest('GET','attendance?select=id',S.e2Tok)).data.length,0);
 assert.equal((await fn('business-ops',{action:'add-delivery',fuel:'Petrol',supplier:'S',qty:1000,price:1},S.mgrTok)).status,200);assert.equal((await fn('business-ops',{action:'add-delivery',fuel:'Petrol',supplier:'S',qty:1000,price:1},S.e1Tok)).status,403);
 assert.equal((await fn('business-ops',{action:'add-dip',fuel:'Petrol',actual:900},S.mgrTok)).status,200);
 assert.equal((await fn('business-ops',{action:'save-expense',title:'T',category:'Cleaning',amount:10,date:'2026-01-01'},S.accTok)).status,200);assert.equal((await fn('business-ops',{action:'save-expense',title:'T',category:'Cleaning',amount:10,date:'2026-01-01'},S.e1Tok)).status,403);
 assert.equal((await rest('GET','expenses?select=id',S.e1Tok)).data.length,0);
 const tx=(await rest('GET','transactions?select=txn_no&limit=1',S.e1Tok)).data[0].txn_no;
 assert.equal((await fn('business-ops',{action:'request-correction',txnNo:tx,reason:'r',requested:'q'},S.e2Tok)).status,400,'cannot correct another employee\'s sale');
 assert.equal((await fn('business-ops',{action:'request-correction',txnNo:tx,reason:'r',requested:'q'},S.e1Tok)).status,200);
 assert.equal((await fn('business-ops',{action:'submit-shift',cash:1,upi:0,card:0},S.e1Tok)).status,200);assert.equal((await fn('business-ops',{action:'submit-shift',cash:1,upi:0,card:0},S.e1Tok)).status,400)});
run('RECOVERY: request, admin approve, wrong/expired/reused token, new password, old session revoked, audit; unauthorized approve rejected',async()=>{
 const a=await fn('auth-credential',{action:'recovery-request',userId:S.e2.user}),b=await fn('auth-credential',{action:'recovery-request',userId:id('GHOST')});assert.deepEqual(a,b,'identical response');
 assert.equal((await fn('admin-recovery',{action:'list'},S.mgrTok)).status,403);
 const l=await fn('admin-recovery',{action:'list'},S.adminTok);const rq=l.requests.find(r=>r.user_code_entered===S.e2.user&&r.status==='PENDING');assert.ok(rq);assert.ok(!l.requests.some(r=>r.user_code_entered===id('GHOST')));
 assert.equal((await fn('admin-recovery',{action:'approve',requestId:rq.id},S.e2Tok)).status,403);
 const ap=await fn('admin-recovery',{action:'approve',requestId:rq.id},S.adminTok);assert.equal(ap.status,200);const np=pw();
 assert.equal((await fn('auth-credential',{action:'complete',userId:S.e2.user,code:'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ',password:np})).status,400);
 assert.equal((await fn('auth-credential',{action:'complete',userId:S.e2.user,code:ap.code,password:np})).status,200);
 assert.equal((await fn('auth-credential',{action:'complete',userId:S.e2.user,code:ap.code,password:pw()})).status,400,'reused');
 assert.equal((await fn('auth-session',{action:'me'},S.e2Tok)).status,401,'previous session revoked');
 assert.equal((await login(S.e2.user,S.e2.pw)).status,401);assert.equal((await login(S.e2.user,np)).status,200);S.e2.pw=np;
 const r2=await fn('auth-credential',{action:'recovery-request',userId:S.e1.user});const l2=await fn('admin-recovery',{action:'list'},S.adminTok);const rq2=l2.requests.find(r=>r.user_code_entered===S.e1.user&&r.status==='PENDING');
 const ap2=await fn('admin-recovery',{action:'approve',requestId:rq2.id},S.adminTok);await svc('PATCH',`credential_tokens?profile_id=eq.${S.e1.uid}`,{expires_at:new Date(Date.now()-1000).toISOString()});
 assert.equal((await fn('auth-credential',{action:'complete',userId:S.e1.user,code:ap2.code,password:pw()})).status,400,'expired token');
 const ev=await fn('admin-accounts',{action:'next-id'},S.adminTok);assert.equal(ev.status,200);
 const sec=await rest('GET',`security_events?select=event&user_code=eq.${S.e2.user}&event=eq.password_recovered`,S.adminTok);assert.ok(sec.data.length>=1,'audited')});
run('DEACTIVATION: existing session dies at API and database level; reactivation; session revoke',async()=>{
 const t=await tokOf(S.acc);assert.equal((await fn('admin-accounts',{action:'set-status',profileId:S.acc.uid,status:'DISABLED'},S.ownTok)).status,200);
 assert.equal((await fn('business-ops',{action:'save-expense',title:'T',category:'C',amount:1,date:'2026-01-01'},t)).status,401);
 const d=await rest('GET','expenses?select=id',t);assert.ok(d.status>=400||d.data.length===0,'RLS blocks unexpired token of disabled user');assert.equal((await login(S.acc.user,S.acc.pw)).status,401);
 assert.equal((await fn('admin-accounts',{action:'set-status',profileId:S.acc.uid,status:'ACTIVE'},S.ownTok)).status,200);assert.equal((await login(S.acc.user,S.acc.pw)).status,200);
 assert.equal((await fn('admin-accounts',{action:'set-status',profileId:S.own.uid,status:'DISABLED'},S.ownTok)).status>=400,true,'cannot disable self / last owner');
 assert.equal((await fn('admin-accounts',{action:'revoke-sessions',profileId:S.mgr.uid},S.ownTok)).status,200);assert.equal((await fn('auth-session',{action:'me'},S.mgrTok)).status,401)});
run('RATE LIMIT, CORS, injection',async()=>{
 const u=id('RL');let last;for(let i=0;i<12;i++)last=await login(u,'bad-password-1');assert.equal(last.status,429);
 const inj=await login("' OR '1'='1' --",'x');assert.equal(inj.status,401);
 const o=await fetch(`${URL_}/functions/v1/auth-login`,{method:'OPTIONS',headers:{Origin:'https://evil.example','Access-Control-Request-Method':'POST'}});assert.equal(o.headers.get('access-control-allow-origin'),null)});
run('passwords are never stored readable',async()=>{const p=await svc('GET','profiles?select=*&limit=50');assert.ok(!JSON.stringify(p.data).match(/password|hash/i)||!JSON.stringify(p.data).includes(S.own.pw));
 const t=await svc('GET','credential_tokens?select=token_hash&limit=5');assert.ok(t.data.every(r=>/^[0-9a-f]{64}$/.test(r.token_hash)),'tokens only as sha256')});
run('REALTIME actually delivers a changed row to a second authorized session',async()=>{
 let mod;try{mod=await import('@supabase/supabase-js')}catch{return}const mk=t=>{const c=mod.createClient(URL_,PUB,{auth:{persistSession:false}});c.realtime.setAuth(t);return c};
 const c=mk(S.mgrTok);const got=new Promise((res,rej)=>{const to=setTimeout(()=>rej(new Error('no realtime event in 15s')),15000);
  c.channel('t'+RUN).on('postgres_changes',{event:'INSERT',schema:'public',table:'fuel_rates'},p=>{clearTimeout(to);res(p.new)}).subscribe(s=>{if(s==='SUBSCRIBED')fn('fuel-rates',{action:'set',fuel:'Diesel',rate:+(80+Math.random()*9).toFixed(2)},S.ownTok)})});
 const row=await got;assert.equal(row.fuel_code,'Diesel');await c.removeAllChannels()});
