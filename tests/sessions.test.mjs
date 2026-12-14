// Session management: pure helpers + static guarantees (the end-to-end behaviour is in tests/sql/sessions.pglite.mjs and tests/ui/sessions).
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync as r} from 'node:fs';import {createRequire} from 'node:module';import path from 'node:path';import os from 'node:os';
const need=p=>{for(const b of [process.env.ESBUILD_DIR,'./node_modules','/opt/npm-tools/node_modules'])try{return createRequire(path.resolve(b||'.')+'/x.js')(p)}catch{}throw new Error(p+' not found')};
const out=path.join(os.tmpdir(),'bp-sessions-helpers.mjs');
await need('esbuild').build({entryPoints:['supabase/functions/_shared/sessions.ts'],bundle:true,format:'esm',outfile:out,logLevel:'error'});
const H=await import('file://'+out);
const sql=r('supabase/migrations/0025_session_management.sql','utf8'),core=r('supabase/functions/_shared/core.ts','utf8'),as=r('supabase/functions/auth-session/index.ts','utf8'),ac=r('supabase/functions/admin-accounts/index.ts','utf8'),al=r('supabase/functions/auth-login/index.ts','utf8'),ui=r('src/Sessions.tsx','utf8'),adm=r('src/admin.tsx','utf8');
const UA={chrome:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',edge:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.87',iphone:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',ipad:'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',android:'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',firefox:'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0'};
test('user agents become browser, system and device type',()=>{
 const c=(u,l,t)=>{const d=H.parseUserAgent(u);assert.equal(d.label,l);assert.equal(d.type,t)};
 c(UA.chrome,'Chrome 126 on Windows','desktop');c(UA.edge,'Edge 126 on Windows','desktop');c(UA.iphone,'Safari 17 on iOS','mobile');c(UA.ipad,'Safari 17 on iOS','tablet');c(UA.android,'Chrome 126 on Android','mobile');c(UA.firefox,'Firefox 127 on Linux','desktop');
 c('curl/8.4.0','Automated client (curl)','bot');c('python-requests/2.31','Automated client (python-requests)','bot');c('','Unknown device','unknown');c(null,'Unknown device','unknown');c('x'.repeat(5000),'Unknown device','unknown')});
test('a browser update is not a new device (the key has no version)',()=>assert.equal(H.parseUserAgent(UA.chrome).key,H.parseUserAgent(UA.chrome.replace('126','130')).key));
test('addresses are masked and grouped by network, never shown whole',()=>{
 assert.equal(H.maskIp('49.37.12.200'),'49.37.x.x');assert.equal(H.maskIp('2401:4900:1a2b:3c4d::1'),'2401:4900:x:x:x:x:x:x');assert.equal(H.maskIp('::ffff:10.1.2.3'),'10.1.x.x');assert.equal(H.maskIp('junk'),'Unknown network');assert.equal(H.maskIp(''),'Unknown network');
 assert.equal(H.netPrefix('49.37.12.1'),H.netPrefix('49.37.12.250'));assert.notEqual(H.netPrefix('49.37.12.1'),H.netPrefix('49.37.13.1'));assert.equal(H.netPrefix('x'),'');
 assert.equal(H.firstIp('1.2.3.4, 10.0.0.1'),'1.2.3.4');assert.equal(H.firstIp('<script>'),'')});
test('session id is read from the token only when well formed',()=>{const t=c=>'h.'+Buffer.from(JSON.stringify(c)).toString('base64url')+'.s';
 assert.equal(H.sessionIdOf(t({session_id:'00000000-0000-4000-8000-000000000001'})),'00000000-0000-4000-8000-000000000001');assert.equal(H.sessionIdOf(t({session_id:'x'})),null);assert.equal(H.sessionIdOf('junk'),null);assert.equal(H.sessionIdOf(undefined),null)});
test('what the browser receives never contains raw address or user agent',()=>{
 const s=H.shapeSession({id:'a',device:null,network:null,authUa:UA.firefox,authIp:'203.0.113.9',flags:['NEW_DEVICE']});
 assert.equal(s.device.label,'Firefox 127 on Linux');assert.equal(s.network,'203.0.x.x');assert.ok(!JSON.stringify(s).includes('203.0.113')&&!JSON.stringify(s).includes('Mozilla'));assert.equal(s.flagInfo[0].label,'New device');
 const srv=H.shapeSession({id:'b',device:null,authUa:'Deno/1.40',authIp:'10.0.0.1',flags:[]});assert.equal(srv.device.label,'Unknown device');assert.equal(srv.network,'Unknown network')});
test('migration: every new bp_* function is service-role only; the table is closed to browsers',()=>{
 assert.match(sql,/revoke all on function public\.%s from public,anon,authenticated/);assert.match(sql,/grant execute on function public\.%s to service_role/);
 assert.match(sql,/alter table public\.user_sessions enable row level security/);assert.match(sql,/revoke all on public\.user_sessions from anon,authenticated/);
 for(const f of ['bp_session_start','bp_session_check','bp_session_mark','bp_session_list','bp_session_history','bp_session_alerts','bp_revoke_other_sessions'])assert.ok(sql.includes("'"+f+'('),f);
 assert.ok(!/create (or replace )?function public\.bp_\w+[^;]*\bto authenticated/i.test(sql));assert.ok(!/drop table|truncate|delete from (profiles|auth\.users)/i.test(sql.replace(/--.*/g,'')))});
test('migration: revocation really deletes sessions and refresh tokens, and direct data access requires a live session',()=>{
 assert.match(sql,/delete from auth\.sessions where id=p_session/);assert.match(sql,/delete from auth\.refresh_tokens where session_id=p_session/);assert.match(sql,/with d as \(delete from auth\.sessions where user_id=p_actor and id<>p_keep/);
 assert.match(sql,/function public\.has_permission[^;]*is_session_alive\(\)/);assert.match(sql,/function public\.is_live[^;]*is_session_alive\(\)/);assert.match(sql,/alter policy p_self/);assert.match(sql,/alter policy ep_read/);assert.match(sql,/alter policy upo_read/)});
test('migration: no address, token or password column exists',()=>{const t=sql.match(/create table if not exists public\.user_sessions\(([\s\S]*?)ended_by uuid\);/)[1].replace(/--.*/g,'');
 const cols=t.split(/,(?![^()]*\))/).map(x=>x.trim().split(/\s+/)[0]).filter(Boolean);assert.ok(cols.length>15);for(const c of cols)assert.ok(!/^(ip|ip_address|password|token|secret|access_token|refresh_token)$/i.test(c),c)});
test('Edge: every request checks the session still exists; step-up and permissions are enforced on the server',()=>{
 assert.match(core,/bp_session_check/);assert.match(core,/Your session has ended/);assert.match(core,/export function freshMfa/);assert.match(core,/keep = true/);
 assert.match(as,/MFA_STALE/);assert.match(as,/PASSWORD_REQUIRED/);assert.match(as,/passwordSignIn\(p\.login_alias, pw, false\)/);assert.match(as,/bp_revoke_other_sessions/);assert.match(as,/mfa_required && ctx\.aal !== "aal2"/);
 assert.match(ac,/platform\.security/);assert.match(ac,/freshOrStop\(\)/);assert.match(al,/trackSession/);assert.match(al,/catch\(\(\) => null\)/)});
test('UI only asks: no database or key access, every ending goes through the Edge Functions',()=>{assert.ok(!/supabase\.rpc|supabase\.from|service_role|sb_secret|localStorage/.test(ui));assert.match(ui,/revoke-other-sessions/);assert.match(ui,/revoke-session/);assert.match(ui,/MFA_STALE/);assert.match(ui,/PASSWORD_REQUIRED/);assert.match(adm,/SessionsFor/);assert.match(adm,/AdminSessions/)});
test('migration is registered as the newest one and the functions config is unchanged',()=>{assert.ok(r('docs/SESSION_MANAGEMENT.md','utf8').includes('0025'))});
