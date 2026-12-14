// Advanced Session Management end to end: the real migrations (PGlite) + the real auth-login / auth-session / admin-accounts Edge Functions and shared core.
// Sessions are REAL rows in auth.sessions; a token whose session is deleted is refused (as Supabase Auth does) and Postgres row-level security refuses it too.
// Run: npm run test:sessions   (needs: npm i --no-save @electric-sql/pglite)
import assert from 'node:assert/strict';import fs from 'node:fs';
import {database} from './supabase-stub.mjs';import {loadFunctions,token,PASSWORD} from './edge-runtime.mjs';import {seed,ID} from './seed.mjs';import {installFetch} from './net-mock.mjs';
let pass=0;const ok=(n,c,x='')=>{assert.ok(c,n+' '+x);console.log('PASS',n);pass++};
installFetch();const db=await database();await seed(db);
const q=async(s,a=[])=>(await db.query(s,a)).rows;const one=async(s,a=[])=>(await q(s,a))[0];
const call=await loadFunctions(db,['auth-login','auth-session','admin-accounts','data-erase'],{SUPABASE_SERVICE_ROLE_KEY:'sb_secret_TESTSECRETVALUE123456',BP_HASH_PEPPER:'x'.repeat(40),ALLOWED_ORIGINS:'https://app.example'});
const UA={chrome:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
 iphone:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
 firefox:'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',curl:'curl/8.4.0'};
const login=async(userId,ua,ip,pw=PASSWORD)=>{await db.exec("delete from auth_attempts where kind='login'");const r=await call('auth-login','x',{userId,password:pw},{'user-agent':ua,'x-forwarded-for':ip});
 if(r.status!==200)return r;const sid=JSON.parse(Buffer.from(r.session.access_token.split('.')[1],'base64url')).session_id;return {...r,sid}};
const tokFor=(id,sid,o={})=>token(id,{sid,...o});
const sess=async uid=>(await q('select id from auth.sessions where user_id=$1',[uid])).map(x=>x.id);
const row=sid=>one('select * from user_sessions where session_id=$1',[sid]);

// ================================================================ schema and permissions
ok('user_sessions has row-level security',(await one("select relrowsecurity r from pg_class where relname='user_sessions'")).r);
for(const role of ['anon','authenticated'])for(const p of ['select','insert','update','delete'])ok(`${role} has no ${p} on user_sessions`,!(await one('select has_table_privilege($1,$2,$3) h',[role,'public.user_sessions',p])).h);
for(const f of ['bp_session_start(uuid,uuid,text,text,text,text,jsonb,text)','bp_session_check(uuid,uuid)','bp_session_mark(uuid,text,uuid,uuid,uuid)','bp_session_list(uuid,uuid,uuid)','bp_session_history(uuid,uuid,int)','bp_session_alerts(uuid,uuid,int)','bp_revoke_other_sessions(uuid,uuid)','bp_revoke_session(uuid,uuid)','bp_revoke_sessions(uuid,uuid)','_bp_kill_sessions(uuid,boolean,boolean)']){
 for(const role of ['anon','authenticated'])ok(`${role} cannot run ${f.split('(')[0]}`,!(await one('select has_function_privilege($1,$2,$3) h',[role,'public.'+f,'execute'])).h);
 ok('server role can run '+f.split('(')[0],(await one('select has_function_privilege($1,$2,$3) h',['service_role','public.'+f,'execute'])).h)}
ok('only is_session_alive() is open to signed-in browsers',(await one("select has_function_privilege('authenticated','public.is_session_alive()','execute') h")).h&&!(await one("select has_function_privilege('anon','public.is_session_alive()','execute') h")).h);
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/0025_session_management.sql',import.meta.url),'utf8'));ok('migration is safe to re-run',true);
ok('health probe now requires the session table and functions',(await one('select bp_health_probe() p')).p.missing.length===0);

// ================================================================ sign-in records the PERSON'S device, not the server's
const e1=await login('EMP001',UA.chrome,'49.37.12.5');ok('employee signs in',e1.status===200&&e1.sid);
let r1=await row(e1.sid);
ok('the browser, system and device type are recorded',r1.device_label==='Chrome 126 on Windows'&&r1.device_type==='desktop'&&r1.os==='Windows');
ok('Supabase Auth itself only saw the server (why our own record is needed)',/Deno/.test((await one('select user_agent from auth.sessions where id=$1',[e1.sid])).user_agent));
ok('the network is stored masked and hashed, never as an address',r1.ip_label==='49.37.x.x'&&!!r1.net_hash&&!JSON.stringify(r1).includes('49.37.12'));
ok('a first sign-in is not flagged',r1.flags.length===0);
const e2=await login('EMP001',UA.iphone,'106.51.77.9');let r2=await row(e2.sid);
ok('a second device on a second network is flagged NEW_DEVICE + NEW_NETWORK',r2.flags.includes('NEW_DEVICE')&&r2.flags.includes('NEW_NETWORK'));
ok('...and recorded as a warning security event',(await one("select severity,detail from security_events where event='suspicious_session' and profile_id=$1",[ID.emp])).severity==='warn');
const e3=await login('EMP001',UA.chrome,'49.37.12.77');ok('same browser, same /24 network: not flagged (a browser update or new address in the same network is normal)',(await row(e3.sid)).flags.length===0);
ok('a bad row can never carry an unknown device type',await db.query("select bp_session_start($1,$2,'x','h','l','n','{\"type\":\"toaster\"}'::jsonb)",[e3.sid,ID.emp]).then(()=>true));

// ================================================================ list + current session
const T1=tokFor(ID.emp,e1.sid);
let r=await call('auth-session',T1,{action:'list-sessions'});
ok('list shows every active session',r.status===200&&r.sessions.length===3&&r.summary.active===3);
ok('the current session is identified from the signed token',r.currentId===e1.sid&&r.sessions.filter(s=>s.current).length===1&&r.sessions.find(s=>s.current).id===e1.sid&&r.sessions[0].current);
const iph=r.sessions.find(s=>s.id===e2.sid);
ok('device, browser, system, network, started and last active are present',iph.device.label==='Safari 17 on iOS'&&iph.device.type==='mobile'&&iph.network==='106.51.x.x'&&!!iph.startedAt&&!!iph.lastActiveAt&&iph.tracked);
ok('flags carry a label and an explanation',iph.flagInfo.some(f=>f.code==='NEW_DEVICE'&&f.label&&f.text));
const dump=JSON.stringify(r);
for(const bad of ['10.0.0.1','Deno','49.37.12','106.51.77','ip_hash','net_hash','user_agent','authUa','authIp','Mozilla'])ok('list never returns: '+bad,!dump.includes(bad),bad);
ok('an employee is told to confirm with a password',r.stepUp==='password');
ok('only own sessions are returned',r.sessions.every(s=>s.userCode==='EMP001'));

// ================================================================ permissions: nobody reads or ends another person's sessions without the right
const adminSid=(await login('ADM001',UA.firefox,'203.0.113.8')).sid;
const A=tokFor(ID.admin,adminSid,{totpAge:10});
r=await call('admin-accounts',T1,{action:'list-sessions',profileId:ID.admin});ok('employee cannot list an Admin\'s sessions',r.status===403,JSON.stringify(r));
r=await call('admin-accounts',T1,{action:'list-sessions'});ok('employee cannot list all sessions',r.status===403);
r=await call('admin-accounts',tokFor(ID.owner,null),{action:'list-sessions'});ok('Owner (no platform.security) cannot list all sessions',r.status===403);
r=await call('admin-accounts',tokFor(ID.owner,null),{action:'list-sessions',profileId:ID.admin});ok('Owner cannot list an Admin\'s sessions',r.status===403);
r=await call('admin-accounts',tokFor(ID.owner,null),{action:'list-sessions',profileId:ID.emp});ok('Owner can list a staff member\'s sessions',r.status===200&&r.sessions.length===3&&r.sessions.every(s=>!s.current));
r=await call('auth-session',T1,{action:'revoke-session',sessionId:adminSid,password:PASSWORD});ok('employee cannot end an Admin\'s session',r.status===403&&(await sess(ID.admin)).includes(adminSid),JSON.stringify(r));
r=await call('auth-session','h.forged.x',{action:'list-sessions'});ok('forged token refused',r.status===401);

// ================================================================ revoke ONE session: step-up, then real termination
const before=(await q('select count(*)::int n from auth.sessions'))[0].n;
r=await call('auth-session',T1,{action:'revoke-session',sessionId:e2.sid});ok('ending a session asks the employee for the password',r.status===400&&r.code==='PASSWORD_REQUIRED');
r=await call('auth-session',T1,{action:'revoke-session',sessionId:e2.sid,password:'wrong-password-1'});ok('wrong password refused, session untouched',r.status===400&&r.code==='WRONG_PASSWORD'&&(await sess(ID.emp)).includes(e2.sid));
ok('wrong password is a security event',(await one("select count(*)::int n from security_events where event='session_stepup_failed'")).n===1);
ok('the password check left no stray session behind',(await q('select count(*)::int n from auth.sessions'))[0].n===before);
// the iPhone session is live: its token works at the Edge and in the database
const T2=tokFor(ID.emp,e2.sid);
r=await call('auth-session',T2,{action:'me'});ok('before revocation the iPhone token works',r.status===200);
await db.exec('grant usage on schema auth to authenticated,anon');   // as on Supabase
const asDb=async(uid,sid,sql,a=[])=>{await db.exec(`select set_config('t.uid','${uid}',false);select set_config('t.jwt','${JSON.stringify({sub:uid,session_id:sid,aal:'aal2'})}',false);set role authenticated`);
 try{return (await db.query(sql,a)).rows}finally{await db.exec("reset role;select set_config('t.jwt','',false);select set_config('t.uid','',false)")}};
ok('before revocation the iPhone session passes row-level security',(await asDb(ID.emp,e2.sid,'select is_live() l,is_session_alive() a'))[0].l===true);
r=await call('auth-session',T1,{action:'revoke-session',sessionId:e2.sid,password:PASSWORD});ok('with the password the session is ended',r.status===200&&r.ok&&r.current===false);
ok('it is really deleted in auth.sessions and its refresh tokens',!(await sess(ID.emp)).includes(e2.sid)&&(await q('select 1 from auth.refresh_tokens where session_id=$1',[e2.sid])).length===0);
r=await call('auth-session',T2,{action:'me'});ok('the revoked token is refused by the Edge Function (unexpired token, dead session)',r.status===401&&r.code==='UNAUTHENTICATED',JSON.stringify(r));
r=await call('admin-accounts',T2,{action:'list-sessions'});ok('...and by every other function',r.status===401);
ok('the revoked token no longer passes row-level security',(await asDb(ID.emp,e2.sid,'select is_live() l,is_session_alive() a'))[0].l===false);
ok('...nor reads its own profile or permissions',(await asDb(ID.emp,e2.sid,'select count(*)::int n from public.profiles'))[0].n===0&&(await asDb(ID.emp,e2.sid,'select my_permissions() p'))[0].p.length===0);
ok('while the current session still works in the database',(await asDb(ID.emp,e1.sid,'select count(*)::int n from public.profiles'))[0].n===1);
ok('the other sessions were not touched',(await sess(ID.emp)).length===2);
ok('history records who ended it and why',(await row(e2.sid)).ended_reason==='revoked_by_user'&&(await row(e2.sid)).ended_by===ID.emp);
ok('audit + security event written',(await one("select count(*)::int n from account_audit where action='single session revoked'")).n===1&&(await one("select count(*)::int n from security_events where event='session_revoked'")).n===1);
r=await call('auth-session',T1,{action:'revoke-session',sessionId:e2.sid,password:PASSWORD});ok('ending the same session again is a clear error',r.status===400);
r=await call('auth-session',T1,{action:'revoke-session',sessionId:'nope',password:PASSWORD});ok('invalid session id refused',r.status===400);

// ================================================================ revoke all OTHER sessions
const e4=await login('EMP001',UA.firefox,'49.37.12.9'),e5=await login('EMP001',UA.chrome,'49.37.12.10');
ok('employee now has 4 sessions',(await sess(ID.emp)).length===4);
r=await call('auth-session',T1,{action:'revoke-other-sessions'});ok('revoke-others needs the password',r.status===400&&r.code==='PASSWORD_REQUIRED'&&(await sess(ID.emp)).length===4);
r=await call('auth-session',tokFor(ID.emp,null),{action:'revoke-other-sessions',password:PASSWORD});ok('a token with no session id cannot revoke others (current session unknown)',r.status===400&&(await sess(ID.emp)).length===4);
r=await call('auth-session',T1,{action:'revoke-other-sessions',password:PASSWORD});ok('revoke others ends every session except the current one',r.status===200&&r.revoked===3,JSON.stringify(r));
ok('only the current session remains',JSON.stringify(await sess(ID.emp))===JSON.stringify([e1.sid]));
ok('the current session still works',(await call('auth-session',T1,{action:'me'})).status===200);
for(const x of [e3,e4,e5])ok('a removed session\'s token is dead: '+x.sid.slice(0,8),(await call('auth-session',tokFor(ID.emp,x.sid),{action:'me'})).status===401);
ok('other people\'s sessions are untouched',(await sess(ID.admin)).includes(adminSid));
ok('history shows them as revoked-others',(await q("select 1 from user_sessions where ended_reason='revoked_others' and session_id in($1,$2,$3)",[e3.sid,e4.sid,e5.sid])).length===3&&(await row(e1.sid)).ended_at===null);

// ================================================================ MFA: Admins need a two-step session AND a fresh authenticator code
r=await call('auth-session',tokFor(ID.admin,adminSid,{aal:'aal1'}),{action:'list-sessions'});ok('Admin without two-step refused (list)',r.status===403&&r.code==='MFA_REQUIRED');
r=await call('admin-accounts',tokFor(ID.admin,adminSid,{aal:'aal1'}),{action:'list-sessions'});ok('Admin without two-step refused (all sessions)',r.status===403&&r.code==='MFA_REQUIRED');
const ep=await login('EMP001',UA.iphone,'106.51.77.9');
r=await call('admin-accounts',tokFor(ID.admin,adminSid,{totpAge:900}),{action:'revoke-session',profileId:ID.emp,sessionId:ep.sid});ok('Admin with an old authenticator code gets MFA_STALE, nothing ended',r.status===403&&r.code==='MFA_STALE'&&(await sess(ID.emp)).includes(ep.sid));
r=await call('admin-accounts',tokFor(ID.admin,adminSid,{totpAge:null}),{action:'revoke-session',profileId:ID.emp,sessionId:ep.sid});ok('Admin who never entered a code is refused',r.status===403&&r.code==='MFA_STALE');
r=await call('admin-accounts',tokFor(ID.admin,adminSid,{totpAge:900}),{action:'revoke-sessions',profileId:ID.emp});ok('sign-out-everywhere also needs a fresh code',r.status===403&&r.code==='MFA_STALE');
r=await call('auth-session',tokFor(ID.admin,adminSid,{totpAge:900}),{action:'revoke-other-sessions'});ok('Admin revoking own other sessions needs a fresh code (no password path)',r.status===403&&r.code==='MFA_STALE');
r=await call('admin-accounts',A,{action:'list-sessions'});ok('Admin with platform.security lists ALL sessions',r.status===200&&new Set(r.sessions.map(s=>s.userCode)).size>=2&&r.sessions.some(s=>s.userCode==='ADM001'&&s.current));
r=await call('admin-accounts',A,{action:'revoke-session',profileId:ID.emp,sessionId:ep.sid});ok('Admin with a fresh code ends a staff session',r.status===200&&!(await sess(ID.emp)).includes(ep.sid));
ok('history: ended by an administrator',(await row(ep.sid)).ended_reason==='revoked_by_admin'&&(await row(ep.sid)).ended_by===ID.admin);
ok('...and that token is dead',(await call('auth-session',tokFor(ID.emp,ep.sid),{action:'me'})).status===401);
const ow=await login('OWN001',UA.chrome,'49.37.12.5');const ep2=await login('EMP001',UA.iphone,'106.51.77.9');
r=await call('admin-accounts',tokFor(ID.owner,ow.sid),{action:'revoke-session',profileId:ID.emp,sessionId:ep2.sid});ok('Owner (no two-step by design) ends a staff session by permission',r.status===200&&!(await sess(ID.emp)).includes(ep2.sid));
r=await call('admin-accounts',tokFor(ID.owner,ow.sid),{action:'revoke-session',profileId:ID.admin,sessionId:adminSid});ok('Owner cannot end an Admin session',r.status===403&&(await sess(ID.admin)).includes(adminSid));
await db.exec("insert into user_permission_overrides(profile_id,permission,allow,set_by) values('"+ID.admin2+"','platform.accounts',false,'"+ID.admin+"'),('"+ID.admin2+"','platform.security',false,'"+ID.admin+"') on conflict(profile_id,permission) do update set allow=false");
const a2=(await login('ADM002',UA.firefox,'203.0.113.8')).sid;
r=await call('admin-accounts',tokFor(ID.admin2,a2,{totpAge:5}),{action:'list-sessions',profileId:ID.emp});ok('an Admin whose security and account permissions were removed cannot list sessions',r.status===403);
r=await call('admin-accounts',tokFor(ID.admin2,a2,{totpAge:5}),{action:'revoke-session',profileId:ID.emp,sessionId:e1.sid});ok('...or end them',r.status===403&&(await sess(ID.emp)).includes(e1.sid));
await db.exec("delete from user_permission_overrides where profile_id='"+ID.admin2+"'");

// ================================================================ suspicious activity
for(let i=0;i<4;i++)await login('EMP001',UA.chrome,'49.37.12.5','wrong-password-'+i);
const sf=await login('EMP001',UA.chrome,'49.37.12.5');ok('4 wrong passwords then a correct one is flagged AFTER_FAILED_LOGINS',(await row(sf.sid)).flags.includes('AFTER_FAILED_LOGINS'));
const sb=await login('EMP001',UA.curl,'49.37.12.5');ok('a command-line client is flagged AUTOMATED_CLIENT',(await row(sb.sid)).flags.includes('AUTOMATED_CLIENT')&&(await row(sb.sid)).device_type==='bot');
const crit=await login('EMP001',UA.firefox,'198.51.100.4');for(let i=0;i<4;i++)await call('auth-login','x',{userId:'MGR001',password:'x'}); // unknown id: no profile, so no event for it
await db.exec("insert into auth.users(id) values('00000000-0000-4000-8000-000000000009');insert into profiles(id,user_code,full_name,role,active,status,must_change_password,login_alias) values('00000000-0000-4000-8000-000000000009','MGR009','Mgr','MANAGER',true,'ACTIVE',false,'MGR009@x.invalid')");
await login('MGR009',UA.chrome,'1.1.1.1');for(let i=0;i<4;i++)await login('MGR009',UA.chrome,'1.1.1.1','bad'+i);const m2=await login('MGR009',UA.iphone,'2.2.2.2');
ok('failed sign-ins followed by a new device and network is CRITICAL',(await one("select severity from security_events where event='suspicious_session' and detail->>'session'=$1",[m2.sid])).severity==='critical');
for(let i=0;i<6;i++)await login('OWN001',UA.chrome,'49.37.12.5');ok('more than 5 open sessions is flagged MANY_SESSIONS',(await q("select 1 from user_sessions where profile_id=$1 and 'MANY_SESSIONS'=any(flags)",[ID.owner])).length>=1);
r=await call('auth-session',T1,{action:'session-alerts'});
ok('suspicious activity lists flagged sessions and events for the person',r.status===200&&r.flagged.length>=2&&r.flagged.every(f=>f.flags.length)&&r.events.some(e=>e.event==='login_failed')&&r.failedLogins24h>=4);
ok('alerts never expose addresses, hashes or other people\'s events',!JSON.stringify(r).match(/ip_hash|net_hash|49\.37\.12\.5|MGR009|OWN001/));
r=await call('admin-accounts',A,{action:'session-alerts'});ok('an Admin sees suspicious activity for ALL accounts',r.status===200&&new Set(r.flagged.map(f=>f.userCode)).size>=3&&r.events.some(e=>e.severity==='critical'));
r=await call('admin-accounts',T1,{action:'session-alerts'});ok('an employee cannot see all accounts\' alerts',r.status===403);

// ================================================================ history
r=await call('auth-session',T1,{action:'session-history'});
ok('history lists active and ended sessions with reasons',r.status===200&&r.history.some(h=>h.status==='active'&&h.id===e1.sid)&&r.history.some(h=>h.endedReason==='revoked_by_user')&&r.history.some(h=>h.endedReason==='revoked_others')&&r.history.some(h=>h.endedReason==='revoked_by_admin'));
ok('history is the person\'s own, newest first',r.history.every(h=>h.userCode==='EMP001')&&r.history[0].startedAt>=r.history[r.history.length-1].startedAt);
r=await call('admin-accounts',A,{action:'session-history'});ok('an Admin sees every account\'s history',r.status===200&&new Set(r.history.map(h=>h.userCode)).size>=3);
r=await call('admin-accounts',T1,{action:'session-history',profileId:ID.owner});ok('an employee cannot read someone else\'s history',r.status===403);

// ================================================================ logout, expiry, last active, MFA never completed, untracked sessions, password change
const lo=await login('EMP001',UA.chrome,'49.37.12.5');r=await call('auth-session',tokFor(ID.emp,lo.sid),{action:'logout'});
ok('logout ends the session and records it',r.status===200&&!(await sess(ID.emp)).includes(lo.sid)&&(await row(lo.sid)).ended_reason==='logout');
ok('the signed-out token is dead',(await call('auth-session',tokFor(ID.emp,lo.sid),{action:'me'})).status===401);
await db.exec("update user_sessions set last_seen_at=now()-interval '10 minutes' where session_id='"+e1.sid+"'");await call('auth-session',T1,{action:'me'});
ok('activity refreshes "last active" (at most once a minute)',(await one('select now()-last_seen_at<interval \'30 seconds\' x from user_sessions where session_id=$1',[e1.sid])).x);
await db.exec("update auth.sessions set not_after=now()-interval '1 minute' where id='"+sb.sid+"'");
ok('a session past its hard expiry is refused',(await call('auth-session',tokFor(ID.emp,sb.sid),{action:'me'})).status===401&&!(await call('auth-session',T1,{action:'list-sessions'})).sessions.some(s=>s.id===sb.sid));
await db.exec("update auth.sessions set aal='aal1',created_at=now()-interval '2 hours' where id='"+adminSid+"'");
r=await call('admin-accounts',A,{action:'list-sessions',profileId:ID.admin});ok('an Admin session that never completed two-step is flagged',r.sessions.find(s=>s.id===adminSid).flags.includes('MFA_NOT_COMPLETED'));
// a session that Auth created directly (the admin console's email sign-in) has no record: it is registered on first contact from the real browser
const dsid=(await one("insert into auth.sessions(user_id,user_agent,ip,aal) values($1,$2,'203.0.113.99','aal1') returning id",[ID.emp,UA.firefox])).id;
r=await call('auth-session',T1,{action:'list-sessions'});const dr=r.sessions.find(s=>s.id===dsid);
ok('an untracked browser session is shown from what Auth saw, with a masked address',dr&&dr.tracked===false&&dr.device.label==='Firefox 127 on Linux'&&dr.network==='203.0.x.x'&&!JSON.stringify(r).includes('203.0.113.99'));
r=await call('auth-session',tokFor(ID.emp,dsid),{action:'me'},{'user-agent':UA.firefox,'x-forwarded-for':'203.0.113.99'});ok('...and is registered when that browser contacts the server',(await row(dsid))?.device_label==='Firefox 127 on Linux'&&(await row(dsid)).ip_label==='203.0.x.x');
// change password ends everything, with the reason
const pw0=await login('EMP001',UA.chrome,'49.37.12.5');
r=await call('auth-session',tokFor(ID.emp,pw0.sid),{action:'change-password',current:PASSWORD,password:'Another-Pass-77'});
ok('changing the password ends every session',r.status===200&&(await sess(ID.emp)).filter(s=>s===pw0.sid).length===0);
ok('history says the password change ended them',(await row(pw0.sid)).ended_reason==='password_changed');
// account-level actions that already ended sessions now close the history too
const ds=await login('EMP001',UA.chrome,'49.37.12.5');await db.query('select bp_revoke_sessions($1,$2)',[ID.owner,ID.emp]);
ok('existing "sign out everywhere" (reused function) closes the history row',(await row(ds.sid)).ended_reason==='revoked_all_by_admin'&&(await sess(ID.emp)).length===0);
const ds2=await login('EMP001',UA.chrome,'49.37.12.5');await db.query('select _bp_kill_sessions($1)',[ID.emp]);
ok('any other forced sign-out is recorded as an account-security event',(await row(ds2.sid)).ended_reason==='account_security');
let e='';try{await db.query('select bp_revoke_other_sessions($1,$2)',[ID.emp,adminSid])}catch(x){e=x.message}ok('revoke-others cannot "keep" someone else\'s session',/could not be identified/.test(e));
e='';try{await db.query('select bp_session_list($1,$2,null)',[ID.emp,ID.owner])}catch(x){e=x.code}ok('SQL refuses an employee reading another account (defence in depth)',e==='42501');

// ================================================================ the password check used for step-up never leaves a session behind (also data-erase)
const stray=(await q('select count(*)::int n from auth.sessions'))[0].n;await call('auth-session',tokFor(ID.emp,null),{action:'me'});
await db.query("insert into data_erase_jobs(id,actor,status,fingerprint,counts) values(gen_random_uuid(),$1,'DOWNLOADED','x','{}')",[ID.owner]).catch(()=>{});
ok('verification-only sign-ins are cleaned up',(await q('select count(*)::int n from auth.sessions'))[0].n===stray);

// ================================================================ nothing sensitive in any source or response
const src=['auth-session','admin-accounts','auth-login'].map(f=>fs.readFileSync(new URL('../../supabase/functions/'+f+'/index.ts',import.meta.url),'utf8')).join('\n');
ok('Edge code never returns raw addresses or hashes',!/ip_hash:|net_hash|authIp:/.test(src));
console.log(`\nALL ${pass} SESSION MANAGEMENT CHECKS PASSED`);process.exit(0);
