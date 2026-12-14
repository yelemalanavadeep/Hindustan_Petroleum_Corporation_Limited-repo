// scripts/supabase-admin.mjs against a mock Supabase (Auth Admin API + RPC). Verifies request shapes, rollback, secrecy.
import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {execFileSync,spawnSync} from 'node:child_process';
const log=[];let failProfile=null,n=0;
const srv=http.createServer((q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{const body=b?JSON.parse(b):{};log.push({m:q.method,u:q.url,h:q.headers,body});const send=(s,o)=>{r.writeHead(s,{'Content-Type':'application/json'});r.end(JSON.stringify(o))};
 if(q.url==='/auth/v1/admin/users'&&q.method==='POST')return send(200,{id:'00000000-0000-0000-0000-'+String(++n).padStart(12,'0')});
 if(q.url.startsWith('/auth/v1/admin/users/'))return send(200,{});
 if(q.url.endsWith('/bp_provision_profile')){if(body.p_code&&body.p_code===failProfile)return send(400,{message:'User ID already exists or was used before'});return send(200,body.p_code||'EMP005')}
 if(q.url.endsWith('/bp_find_profile'))return send(200,body.p_code==='NOPE'?null:'11111111-1111-1111-1111-111111111111');
 if(q.url.endsWith('/bp_mark_password_reset'))return send(200,'ACTIVE');send(404,{})})});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;
test.after(()=>srv.close());
const env={...process.env,SUPABASE_URL:`http://127.0.0.1:${port}`,SUPABASE_SERVICE_ROLE_KEY:'service-key-for-test-only-xyz'};
const run=(...a)=>new Promise(res=>{import('node:child_process').then(({execFile})=>execFile('node',['scripts/supabase-admin.mjs',...a],{env},(e,so,se)=>res({code:e?e.code:0,out:so,err:se})))});
test('provision-initial creates 7 accounts with unique 14-char passwords; passwords never sent to the profile RPC or SQL',async()=>{
 const r=await run('provision-initial');assert.equal(r.code,0,r.err);const rows=[...r.out.matchAll(/^(OWN001|MGR001|ACC001|EMP00[1-4])\s+(\w+)\s+(\S{14})$/gm)];assert.equal(rows.length,7);assert.equal(new Set(rows.map(x=>x[3])).size,7);
 const creates=log.filter(l=>l.u==='/auth/v1/admin/users'&&l.m==='POST');assert.equal(creates.length,7);for(const c of creates){assert.match(c.body.email,/^[0-9a-f]{32}@login\.bharath-petroleum\.invalid$/);assert.equal(c.body.email_confirm,true);assert.equal(c.h.authorization,'Bearer service-key-for-test-only-xyz')}
 const rp=log.filter(l=>l.u.endsWith('/bp_provision_profile'));assert.equal(rp.length,7);assert.deepEqual(rp.map(x=>x.body.p_code),['OWN001','MGR001','ACC001','EMP001','EMP002','EMP003','EMP004']);
 assert.deepEqual(rp.map(x=>x.body.p_role),['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','EMPLOYEE','EMPLOYEE','EMPLOYEE']);
 for(const x of rp)for(const pw of rows.map(y=>y[3]))assert.ok(!JSON.stringify(x.body).includes(pw));assert.ok(!r.out.includes('service-key')&&!r.err.includes('service-key'))});
test('add-employee lets the database pick the next ID (no p_code) and prints the new password once',async()=>{
 log.length=0;const r=await run('add-employee','New Person');assert.equal(r.code,0,r.err);assert.match(r.out,/^EMP005\s+EMPLOYEE\s+\S{14}$/m);assert.equal(log.find(l=>l.u.endsWith('/bp_provision_profile')).body.p_code,null)});
test('if the profile cannot be created the Auth user is rolled back (no orphan login)',async()=>{
 log.length=0;failProfile='MGR001';const r=await run('add-staff','MGR001','MANAGER','Dup');assert.equal(r.code,1);assert.match(r.err,/rolled back/);assert.ok(log.some(l=>l.m==='DELETE'&&l.u.startsWith('/auth/v1/admin/users/')));assert.ok(!/MGR001\s+MANAGER\s+\S{14}/.test(r.out));failProfile=null});
test('reset-password: marks reset first (ends sessions, forces change), then sets the new password; unknown ID fails',async()=>{
 log.length=0;const r=await run('reset-password','EMP002');assert.equal(r.code,0,r.err);const seq=log.map(l=>l.u.split('/').pop());assert.deepEqual(seq.slice(0,3),['bp_find_profile','bp_mark_password_reset','11111111-1111-1111-1111-111111111111']);
 assert.equal(log[2].m,'PUT');assert.equal(log[2].body.ban_duration,'none');assert.equal(log[2].body.password.length,14);assert.equal((await run('reset-password','NOPE')).code,1)});
test('refuses without credentials, with a non-https URL, and --dry-run changes nothing',async()=>{
 const bad=spawnSync('node',['scripts/supabase-admin.mjs','provision-initial'],{env:{...process.env,SUPABASE_URL:'',SUPABASE_SERVICE_ROLE_KEY:''},encoding:'utf8'});assert.equal(bad.status,1);
 const http_=spawnSync('node',['scripts/supabase-admin.mjs','provision-initial'],{env:{...process.env,SUPABASE_URL:'http://example.com',SUPABASE_SERVICE_ROLE_KEY:'k'},encoding:'utf8'});assert.equal(http_.status,1);
 log.length=0;const d=await run('provision-initial','--dry-run');assert.equal(d.code,0);assert.equal(log.length,0);assert.match(d.out,/dry-run/)});
