import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync,spawn} from 'node:child_process';import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'bp-e2e-'));const env={...process.env,BP_DB_PATH:join(dir,'auth.sqlite'),NODE_NO_WARNINGS:'1'};
const cli=(...a)=>execFileSync('node',['server/cli.mjs',...a],{env,encoding:'utf8'});
const boot=port=>new Promise((ok,no)=>{const p=spawn('node',['server/index.mjs'],{env:{...env,PORT:String(port)}});let out='';const t=setTimeout(()=>no(new Error('server did not start')),15000);
 p.stdout.on('data',d=>{out+=d;if(out.includes('server on port')){clearTimeout(t);ok({p,out:()=>out})}});p.stderr.on('data',d=>out+=d)});
const kill=s=>new Promise(r=>{s.p.once('exit',r);s.p.kill()});
const call=async(port,m,path,b,cookie)=>{const r=await fetch(`http://127.0.0.1:${port}${path}`,{method:m,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:b?JSON.stringify(b):undefined});return{status:r.status,cookie:(r.headers.get('set-cookie')||'').split(';')[0],...await r.json()}};
test('real processes: CLI init (7 accounts, temp passwords) -> server -> forced change -> restart -> other device; CLI never re-issues passwords',async()=>{
 const out=cli('init');const tmp=Object.fromEntries([...out.matchAll(/^(OWN001|MGR001|ACC001|EMP00[1-4])\s+(OWNER|MANAGER|ACCOUNTANT|EMPLOYEE)\s+(\S{14})$/gm)].map(m=>[m[1],m[3]]));
 assert.equal(Object.keys(tmp).length,7);
 assert.match(cli('status'),/OWN001\s+OWNER\s+ACTIVE/);assert.match(cli('status'),/EMP004\s+EMPLOYEE\s+ACTIVE/);
 const pw='Zx'+crypto.randomUUID().replace(/-/g,'').slice(0,12)+'7';
 let s=await boot(18787);
 let r=await call(18787,'POST','/api/auth/login',{userId:'OWN001',password:tmp.MGR001});assert.equal(r.status,401,'another account password must not work');
 r=await call(18787,'POST','/api/auth/login',{userId:'OWN001',password:tmp.OWN001});assert.equal(r.status,200);assert.equal(r.user.mustChange,true);
 assert.equal((await call(18787,'GET','/api/admin/accounts',null,r.cookie)).code,'PASSWORD_CHANGE_REQUIRED');
 assert.equal((await call(18787,'POST','/api/auth/change-password',{current:tmp.OWN001,password:pw},r.cookie)).status,200);
 const logs1=s.out();await kill(s);
 s=await boot(18788);// brand-new process, same database file
 r=await call(18788,'POST','/api/auth/login',{userId:'OWN001',password:pw});assert.equal(r.status,200,'OWN001 on a new device after server restart');assert.equal(r.user.role,'OWNER');assert.equal(r.user.mustChange,false);
 assert.equal((await call(18788,'POST','/api/auth/login',{userId:'OWN001',password:tmp.OWN001})).status,401,'old temp password dead');
 assert.equal((await call(18788,'GET','/api/auth/me',null,r.cookie)).user.id,'OWN001');
 const again=cli('init');assert.match(again,/OWN001: already exists/);assert.ok(!/TEMPORARY PASSWORDS/.test(again));
 const logs=logs1+s.out();for(const v of [pw,...Object.values(tmp)])assert.ok(!logs.includes(v),'secret in server log');
 await kill(s);rmSync(dir,{recursive:true,force:true})});
