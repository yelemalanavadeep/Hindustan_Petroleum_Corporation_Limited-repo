// System Health Monitor end to end: real migrations (PGlite) + the real system-health Edge Function and shared core.
// Only Supabase's own network services (REST gateway, Auth health, function gateway) are stood in, by a fetch mock that can be told to fail.
// Run: npm run test:health   (needs: npm i --no-save @electric-sql/pglite)
import assert from 'node:assert/strict';import fs from 'node:fs';
import {database} from './supabase-stub.mjs';import {loadFunctions,token} from './edge-runtime.mjs';import {seed,ID} from './seed.mjs';import {net,reset,installFetch} from './net-mock.mjs';
let pass=0;const ok=(n,c,x='')=>{assert.ok(c,n+' '+x);console.log('PASS',n);pass++};
const SECRET='sb_secret_TESTSECRETVALUE123456',PEPPER='x'.repeat(40),URL_='testproj.supabase.co';
const GOOD={SUPABASE_SERVICE_ROLE_KEY:SECRET,BP_HASH_PEPPER:PEPPER,ALLOWED_ORIGINS:'https://app.example'};
const db=await database();await seed(db);
const q=async(s,a=[])=>(await db.query(s,a)).rows;const one=async(s,a=[])=>(await q(s,a))[0];
const names=fs.readdirSync(new URL('../../supabase/functions/',import.meta.url)).filter(f=>f!=='_shared').sort();

// ---------------------------------------------------------------- network stand-in (tests/sql/net-mock.mjs)
installFetch();

// ---------------------------------------------------------------- database layer
let r=await q("select relname,relrowsecurity from pg_class where relname in('system_health_checks','system_errors')");
ok('new tables have row-level security',r.length===2&&r.every(x=>x.relrowsecurity));
for(const t of ['system_health_checks','system_errors'])for(const role of ['anon','authenticated'])for(const p of ['select','insert','update','delete'])
 ok(`${role} has no ${p} on ${t}`,!(await one('select has_table_privilege($1,$2,$3) h',[role,'public.'+t,p])).h);
for(const f of ['bp_error_log(text,text,int)','bp_health_probe()','bp_health_record(uuid,text,int,jsonb)','bp_health_summary(uuid)']){
 ok('browser roles cannot run '+f,!(await one('select has_function_privilege($1,$2,$3) h',['anon','public.'+f,'execute'])).h&&!(await one('select has_function_privilege($1,$2,$3) h',['authenticated','public.'+f,'execute'])).h);
 ok('server role can run '+f,(await one('select has_function_privilege($1,$2,$3) h',['service_role','public.'+f,'execute'])).h)}
await db.exec(fs.readFileSync(new URL('../../supabase/migrations/0024_system_health.sql',import.meta.url),'utf8'));ok('migration is safe to re-run',true);

await db.query("select bp_error_log('data-backup','INTERNAL',500)");ok('a server failure is recorded',(await one('select count(*)::int n from system_errors')).n===1);
await db.query("select bp_error_log('Bad Name!','INTERNAL',500)");await db.query("select bp_error_log('data-backup','internal',500)");await db.query("select bp_error_log('data-backup','INTERNAL',404)");await db.query("select bp_error_log(null,null,null)");
ok('invalid or non-5xx records are ignored without an error',(await one('select count(*)::int n from system_errors')).n===1);
await db.exec("insert into system_errors(source,code,http_status,created_at) values('old-fn','INTERNAL',500,now()-interval '31 days')");await db.query("select bp_error_log('data-backup','CONFIG',500)");
ok('records older than 30 days are removed',(await one("select count(*)::int n from system_errors where source='old-fn'")).n===0);
await db.exec("delete from system_errors");for(let i=0;i<130;i++)await db.query("select bp_error_log('flood-fn','INTERNAL',500)");
ok('an error flood is capped',(await one("select count(*)::int n from system_errors")).n===100);await db.exec("delete from system_errors");

const probe=(await one('select bp_health_probe() p')).p;ok('probe finds every required table and function',probe.missing.length===0,JSON.stringify(probe.missing));
console.log('INFO tables without row-level security:',JSON.stringify(probe.noRls));

for(const [who,label] of [[ID.emp,'employee'],[ID.owner,'owner']]){
 for(const sql of ["select bp_health_summary($1)","select bp_health_record($1,'OK',10,'[]'::jsonb)"]){let e='';try{await db.query(sql,[who])}catch(x){e=x.code}ok(`${label} refused: ${sql.slice(7,24)}`,e==='42501',e)}}
for(const [st,ms,ch] of [['BAD',1,'[]'],['OK',-1,'[]'],['OK',1,'{}'],[null,1,'[]']]){let e='';try{await db.query('select bp_health_record($1,$2,$3,$4::jsonb)',[ID.admin,st,ms,ch])}catch(x){e=x.message}ok('invalid health result refused: '+st+'/'+ms+'/'+ch,/Invalid health result/.test(e),e)}
let s=(await one('select bp_health_summary($1) s',[ID.admin])).s;ok('summary on an empty history has no last check',s.lastCheck===null&&s.lastHealthy===null&&s.history.length===0&&s.errors.last24h===0);
ok('summary reports storage figures',s.storage.databaseBytes>0&&s.storage.backupCopies===0);
await db.query("select bp_health_record($1,'OK',120,'[{\"key\":\"a\"}]'::jsonb)",[ID.admin]);await db.query("select bp_health_record($1,'DEGRADED',130,'[]'::jsonb)",[ID.admin]);
s=(await one('select bp_health_summary($1) s',[ID.admin])).s;ok('last check is the newest run, last successful is the newest OK run',s.lastCheck.status==='DEGRADED'&&s.lastHealthy.ms===120&&s.lastCheck.by==='ADM001');
for(let i=0;i<505;i++)await db.query("insert into system_health_checks(run_by,status,duration_ms,checks) values($1,'OK',1,'[]')",[ID.admin]);await db.query("select bp_health_record($1,'OK',1,'[]'::jsonb)",[ID.admin]);
ok('history keeps only the newest 500 runs',(await one('select count(*)::int n from system_health_checks')).n===500);await db.exec('delete from system_health_checks');

// ---------------------------------------------------------------- Edge Function
reset();let call=await loadFunctions(db,['system-health','data-backup'],GOOD);
const H=(tok,body)=>call('system-health',tok,body),A=token(ID.admin);
for(const action of ['run','summary']){
 r=await H(token(ID.emp,{aal:'aal1'}),{action});ok('employee refused: '+action,r.status===403);
 r=await H(token(ID.owner),{action});ok('owner (no platform permission) refused: '+action,r.status===403&&r.code==='FORBIDDEN');
 r=await H(token(ID.admin,{aal:'aal1'}),{action});ok('admin without two-step verification refused: '+action,r.status===403&&r.code==='MFA_REQUIRED');
 r=await H('h.x.forged',{action});ok('forged token refused: '+action,r.status===401)}
ok('a refused attempt is written to the security log',(await one("select count(*)::int n from security_events where event='system_health_denied'")).n>=2);
ok('nothing was stored by refused calls',(await one('select count(*)::int n from system_health_checks')).n===0);
r=await H(A,{action:'nope'});ok('unknown action refused',r.status===400&&r.code==='BAD_ACTION');
r=await H(A,{});ok('missing action refused',r.status===400);

// all healthy
reset();r=await H(A,{action:'run'});const base=r;
ok('healthy run answers',r.status===200&&['OK','DEGRADED'].includes(r.overall),JSON.stringify(r.checks?.filter(c=>c.status!=='ok')));
const by=k=>r.checks.find(c=>c.key===k);
ok('run covers every group',['supabase','database','auth','functions'].every(g=>r.checks.some(c=>c.group===g)));
ok('every deployed Edge Function is checked',names.every(n=>by(n)),names.filter(n=>!by(n)).join());
ok('connection, database, auth are ok',['config','gateway','db-read','db-api','db-schema','db-write','auth-health','auth-admin'].every(k=>by(k)?.status==='ok'),JSON.stringify(r.checks.filter(c=>c.status!=='ok')));
ok('database row-level security check reports real data',['ok','warn'].includes(by('db-rls').status));
ok('functions answered a preflight, not a real call',net.calls.filter(c=>c.p.startsWith('/functions/')).every(c=>c.m==='OPTIONS')&&net.calls.filter(c=>c.p.startsWith('/functions/')).length===names.length-1);
ok('this function is reported without calling itself',by('system-health').note.includes('answering')&&!net.calls.some(c=>c.p==='/functions/v1/system-health'));
ok('latencies are measured',by('db-read').ms>=0&&by('auth-health').ms>=0);
ok('run was saved',r.saved===true&&(await one('select count(*)::int n from system_health_checks')).n===1);
ok('summary is returned with the run',r.summary.lastCheck.status===r.overall&&r.summary.history.length===1);
if(r.overall==='OK')ok('last successful check is this run',r.summary.lastHealthy?.id===r.summary.lastCheck.id);
const stored=(await one('select checks,status from system_health_checks')).checks;ok('stored run matches what was shown (apart from the write test)',stored.length===r.checks.length-1&&stored.every(c=>r.checks.find(x=>x.key===c.key&&x.status===c.status)));

// nothing sensitive leaves the server
const dump=JSON.stringify(base);
for(const bad of [SECRET,PEPPER,URL_,'https://','sb_secret','sb_publishable','eyJ','Bearer','anon','x-forwarded','apikey','stack','Error:'])ok('response never contains: '+bad,!dump.toLowerCase().includes(bad.toLowerCase()),bad);
ok('probes send only the publishable key',net.calls.every(c=>c.key==='anon'&&c.host===URL_));
ok('stored history contains no secrets either',!JSON.stringify(stored).includes(SECRET)&&!JSON.stringify(stored).includes(URL_));

// failures are reported truthfully
reset();net.fn['import-data']=404;r=await H(A,{action:'run'});
ok('missing non-critical function => DEGRADED',r.overall==='DEGRADED'&&r.checks.find(c=>c.key==='import-data').status==='down'&&/Not deployed/.test(r.checks.find(c=>c.key==='import-data').note));
ok('...and says how to fix it',/supabase functions deploy import-data --no-verify-jwt/.test(r.checks.find(c=>c.key==='import-data').note));
reset();net.fn['bootstrap-admin']=404;r=await H(A,{action:'run'});ok('optional one-time function not deployed is fine',r.checks.find(c=>c.key==='bootstrap-admin').status==='ok');
reset();net.fn['auth-login']=500;r=await H(A,{action:'run'});ok('critical function failing => DOWN',r.overall==='DOWN'&&/HTTP 500/.test(r.checks.find(c=>c.key==='auth-login').note));
reset();net.fn['daily-summary']=401;r=await H(A,{action:'run'});ok('gateway rejecting a function => warning with fix',r.checks.find(c=>c.key==='daily-summary').status==='warn'&&/--no-verify-jwt/.test(r.checks.find(c=>c.key==='daily-summary').note));
reset();net.fn['audit-log']='throw';r=await H(A,{action:'run'});ok('unreachable function => down',r.checks.find(c=>c.key==='audit-log').status==='down'&&/Could not be reached/.test(r.checks.find(c=>c.key==='audit-log').note));
reset();net.auth=503;r=await H(A,{action:'run'});ok('authentication service error => DOWN',r.overall==='DOWN'&&r.checks.find(c=>c.key==='auth-health').status==='down');
reset();net.authThrow=true;r=await H(A,{action:'run'});ok('authentication service unreachable => DOWN',r.overall==='DOWN'&&/could not be reached/i.test(r.checks.find(c=>c.key==='auth-health').note));
reset();globalThis.__authAdminDown=true;r=await H(A,{action:'run'});ok('rejected server key => DOWN',r.overall==='DOWN'&&r.checks.find(c=>c.key==='auth-admin').status==='down');
reset();net.rest=502;r=await H(A,{action:'run'});ok('Supabase project error => DOWN',r.overall==='DOWN'&&r.checks.find(c=>c.key==='gateway').status==='down');
reset();net.rest=401;r=await H(A,{action:'run'});ok('an HTTP 401 from the gateway still proves it is reachable',r.checks.find(c=>c.key==='gateway').status==='ok');

// database failures
const sb=globalThis.__sb,orig=sb.rpc;
reset();sb.rpc=async(n,a)=>n==='bp_health_probe'?{data:null,error:{code:'XX000',message:'secret internal detail'}}:orig(n,a);
r=await H(A,{action:'run'});ok('database query failure => DOWN, no internals leaked',r.overall==='DOWN'&&r.checks.find(c=>c.key==='db-read').status==='down'&&!JSON.stringify(r).includes('secret internal detail'));
ok('dependent checks say they could not run',r.checks.find(c=>c.key==='db-schema').status==='down');
sb.rpc=async(n,a)=>n==='bp_health_probe'?{data:null,error:{code:'PGRST202',message:'x'}}:orig(n,a);
r=await H(A,{action:'run'});ok('migration not applied is named',/0024/.test(r.checks.find(c=>c.key==='db-read').note));
sb.rpc=async(n,a)=>n==='bp_health_record'?{data:null,error:{code:'XX000',message:'x'}}:orig(n,a);
r=await H(A,{action:'run'});ok('failed save => not stored, reported as a failed database write',r.saved===false&&r.overall==='DOWN'&&r.checks.find(c=>c.key==='db-write').status==='down');
sb.rpc=orig;
// a slow answer is flagged (real wait: the threshold is 3 seconds)
reset();const plain=globalThis.fetch;globalThis.fetch=async(u,i)=>{if(new URL(u).pathname==='/functions/v1/fuel-rates')await new Promise(r=>setTimeout(r,3100));return plain(u,i)};
r=await H(A,{action:'run'});globalThis.fetch=plain;const sl=r.checks.find(c=>c.key==='fuel-rates');
ok('a slow function is a warning, not an outage',sl.status==='warn'&&sl.ms>=3000&&/slow/.test(sl.note)&&r.checks.filter(c=>c.status!=='ok').length===1&&r.overall==='DEGRADED',JSON.stringify(r.checks.filter(c=>c.status!=='ok')));

// a probe that never answers is cut off
reset();net.fn['site-content']='hang';const t0=Date.now();r=await H(A,{action:'run'});const took=Date.now()-t0;
ok('a function that never answers is reported down after the timeout',r.checks.find(c=>c.key==='site-content').status==='down'&&/within 6 seconds/.test(r.checks.find(c=>c.key==='site-content').note)&&took<9000,took+' ms');

// ---------------------------------------------------------------- failures are recorded by every function
reset();await db.exec('delete from system_errors');
sb.rpc=async(n,a)=>n==='bp_rate_check'?{data:null,error:{code:'XX000',message:'boom'}}:orig(n,a);
r=await call('data-backup',A,{action:'create'});ok('a database failure answers 500 INTERNAL',r.status===500&&r.code==='INTERNAL');
let e=await q('select source,code,http_status from system_errors');ok('...and is recorded with function name, code and status only',e.length===1&&e[0].source==='data-backup'&&e[0].code==='INTERNAL'&&e[0].http_status===500,JSON.stringify(e));
sb.rpc=async(n,a)=>{if(n==='bp_can_erase')throw new TypeError('kaboom');return orig(n,a)};
r=await call('data-backup',A,{action:'status'});ok('an unexpected crash answers 500 INTERNAL',r.status===500&&r.code==='INTERNAL'&&!JSON.stringify(r).includes('kaboom'));
ok('...and is recorded too',(await one('select count(*)::int n from system_errors')).n===2);
sb.rpc=orig;r=await call('data-backup',token(ID.emp,{aal:'aal1'}),{action:'status'});r=await call('data-backup',token(ID.admin2),{action:'create'});
ok('client errors (4xx) are not recorded as failures',r.status===403&&(await one('select count(*)::int n from system_errors')).n===2);
sb.rpc=async(n,a)=>n==='bp_error_log'?{data:null,error:{code:'PGRST202',message:'missing'}}:n==='bp_rate_check'?{data:null,error:{code:'XX000',message:'x'}}:orig(n,a);
const t1=Date.now();r=await call('data-backup',A,{action:'create'});ok('if recording is unavailable the request still answers normally and fast',r.status===500&&r.code==='INTERNAL'&&Date.now()-t1<1500);
sb.rpc=async(n,a)=>n==='bp_error_log'?new Promise(()=>{}):n==='bp_rate_check'?{data:null,error:{code:'XX000',message:'x'}}:orig(n,a);
const t2=Date.now();r=await call('data-backup',A,{action:'create'});ok('a stuck recording call cannot hold the response',r.status===500&&Date.now()-t2<3000,(Date.now()-t2)+' ms');
sb.rpc=orig;
reset();r=await H(A,{action:'summary'});
ok('summary lists recorded failures for the screen',r.status===200&&r.summary.errors.last24h===2&&r.summary.errors.bySource[0].source==='data-backup'&&r.summary.errors.recent.length===2&&Object.keys(r.summary.errors.recent[0]).sort().join()==='at,code,id,source,status');
ok('summary lists security alerts by event name only',Array.isArray(r.summary.security.recent)&&r.summary.security.recent.every(x=>Object.keys(x).sort().join()==='at,event,id,severity')&&r.summary.security.alerts7d>=2);
ok('summary reads without running checks',(await one("select count(*)::int n from system_health_checks")).n>=1);

// ---------------------------------------------------------------- server configuration problems
for(const [env,key,state,expect] of [
 [{...GOOD,ALLOWED_ORIGINS:''},'config','warn','Allowed origins: not set'],
 [{...GOOD,BP_HASH_PEPPER:'short'},'config','warn','Hash pepper: not valid'],
 [{...GOOD,SUPABASE_SERVICE_ROLE_KEY:'sb_publishable_oops'},'config','down','Secret key: not valid']]){
 reset();call=await loadFunctions(db,['system-health'],env);r=await call('system-health',A,{action:'run'});const c=r.checks.find(x=>x.key===key);
 ok(`configuration "${expect}" => ${state}`,c.status===state&&c.note.includes(expect),c.note);
 ok('configuration notes never contain values',!JSON.stringify(r).includes('sb_publishable_oops')&&!JSON.stringify(r).includes('short'))}

// ---------------------------------------------------------------- rate limit and static rules
reset();call=await loadFunctions(db,['system-health'],GOOD);let last;for(let i=0;i<45;i++){last=await call('system-health',token(ID.admin2),{action:'summary'});if(last.status===429)break}
ok('refresh is rate limited per account',last.status===429&&last.code==='RATE_LIMITED');
const toml=fs.readFileSync(new URL('../../supabase/config.toml',import.meta.url),'utf8');
ok('every Edge Function is registered with verify_jwt=false',names.every(n=>new RegExp(`\\[functions\\.${n}\\]\\s*\\nverify_jwt = false`).test(toml)),names.filter(n=>!toml.includes(`[functions.${n}]`)).join());
const hs=fs.readFileSync(new URL('../../supabase/functions/_shared/health.ts',import.meta.url),'utf8');
const fl=[...hs.matchAll(/\{ name: "([a-z-]+)", label/g)].map(m=>m[1]).sort();ok('the monitored function list equals the functions folder',JSON.stringify(fl)===JSON.stringify(names),fl.join()+' vs '+names.join());
for(const f of ['_shared/health.ts','system-health/index.ts'])ok(f+' never reads environment secrets directly',!/Deno\.env|SERVICE_ROLE|sb_secret|BP_SECRET/.test(fs.readFileSync(new URL('../../supabase/functions/'+f,import.meta.url),'utf8')));
console.log(`\nALL ${pass} SYSTEM HEALTH CHECKS PASSED`);process.exit(0);
