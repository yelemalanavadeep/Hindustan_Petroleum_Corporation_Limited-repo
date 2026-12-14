import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {execFile} from 'node:child_process';
const calls=[];let existing=new Set();
const srv=http.createServer((q,s)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{
 if(q.url==='/auth/v1/admin/users'){const j=JSON.parse(b);calls.push({auth:j,hdr:q.headers.authorization});
  if(existing.has(j.email)){s.writeHead(422,{'content-type':'application/json'});return s.end('{"msg":"exists"}')}
  s.writeHead(200,{'content-type':'application/json'});return s.end(JSON.stringify({id:'uid-'+j.email}))}
 if(q.url==='/rest/v1/profiles'){calls.push({profile:JSON.parse(b)});s.writeHead(201);return s.end()}
 s.writeHead(404);s.end()})});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;
const run=(args=[],env={})=>new Promise(res=>execFile('node',['scripts/provision-test-accounts.mjs',...args],{timeout:20000,env:{PATH:process.env.PATH,SUPABASE_URL:'http://127.0.0.1:'+port,SUPABASE_SERVICE_ROLE_KEY:'svc-test',...env}},(e,so,se)=>res({code:e?e.code??1:0,so,se})));
test('dry run changes nothing',async()=>{calls.length=0;const r=await run(['--dry-run']);assert.equal(r.code,0);assert.equal(calls.length,0);assert.ok(!/[A-Za-z0-9!@#$%^&*_-]{20}/.test(r.so.replace(/\[dry-run\].*/g,'')))});
test('creates four accounts with random distinct strong passwords, flagged must-change, no personal data',async()=>{
 calls.length=0;const r=await run();assert.equal(r.code,0,r.se);
 const a=calls.filter(c=>c.auth),p=calls.filter(c=>c.profile);assert.equal(a.length,4);assert.equal(p.length,4);
 assert.deepEqual(p.map(c=>c.profile.user_code),['OWN001','MGR001','ACC001','EMP001']);
 assert.deepEqual(p.map(c=>c.profile.role),['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE']);
 assert.equal(p[0].profile.full_name,'PRATHAP YELIMELA');assert.ok(p.every(c=>c.profile.must_change_password===true));
 const pws=a.map(c=>c.auth.password);assert.equal(new Set(pws).size,4);assert.ok(pws.every(x=>x.length===20&&/[0-9]/.test(x)&&/[A-Za-z]/.test(x)));
 assert.ok(a.every(c=>c.auth.email.endsWith('.invalid')&&c.hdr==='Bearer svc-test'));
 for(const x of pws)assert.ok(r.so.includes(x));assert.ok(!r.so.includes('svc-test')&&!r.se.includes('svc-test'))});
test('existing account is reported, not overwritten; exit code non-zero',async()=>{
 calls.length=0;existing=new Set(['mgr001@login.bharath-petroleum.invalid']);const r=await run();existing=new Set();
 assert.equal(r.code,1);assert.match(r.se,/MGR001: not created/);assert.equal(calls.filter(c=>c.profile).length,3)});
test('weak supplied password rejected; missing key refused',async()=>{
 calls.length=0;const r=await run([],{PW_OWN001:'short'});assert.match(r.se,/OWN001: supplied password is too weak/);assert.equal(calls.filter(c=>c.auth&&c.auth.email.startsWith('own001')).length,0);
 const n=await run([],{SUPABASE_SERVICE_ROLE_KEY:''});assert.equal(n.code,1)});
test.after(()=>srv.close());
