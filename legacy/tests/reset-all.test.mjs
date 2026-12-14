import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readdirSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {execFileSync} from 'node:child_process';
import * as A from '../server/auth.mjs';import {createServer} from '../server/index.mjs';
const dir=mkdtempSync(join(tmpdir(),'bp-reset-'));const DBP=join(dir,'auth.sqlite');
let db=A.openStore(DBP),srv,port;
const start=async()=>{db=A.openStore(DBP);srv=createServer({db});await new Promise(r=>srv.listen(0,'127.0.0.1',r));port=srv.address().port};
const stop=()=>new Promise(r=>{srv.close(r);srv.closeAllConnections?.()});
const browser=()=>{let jar='';return async(m,p,b)=>{const r=await fetch(`http://127.0.0.1:${port}${p}`,{method:m,headers:{'Content-Type':'application/json',...(jar?{Cookie:jar}:{})},body:b?JSON.stringify(b):undefined});
 const sc=r.headers.get('set-cookie');if(sc){const v=sc.split(';')[0];jar=v.endsWith('=')?'':v}return{status:r.status,hadCookie:!!sc&&!sc.split(';')[0].endsWith('='),...await r.json()}}};
const rnd=()=>'Tp'+crypto.randomUUID().replace(/-/g,'').slice(0,14)+'9';
const login=(b,id,pw)=>b('POST','/api/auth/login',{userId:id,password:pw});
const activate=(b,id,code,pw)=>b('POST','/api/auth/activate',{userId:id,code,password:pw});
const status=id=>db.prepare('SELECT status FROM accounts WHERE user_id=?').get(id).status;
const identity=()=>JSON.stringify(db.prepare('SELECT user_id,role,display_name,created_at,activated_at FROM accounts ORDER BY user_id').all());
const ACCTS=[{id:'OWN001',role:'OWNER',name:'PRATHAP YELIMELA'},{id:'MGR001',role:'MANAGER',name:'Manager'},{id:'ACC001',role:'ACCOUNTANT',name:'Accountant'},{id:'EMP001',role:'EMPLOYEE',name:'Employee'},{id:'EMP002',role:'EMPLOYEE',name:'Second Worker'},{id:'EMP003',role:'EMPLOYEE',name:'Disabled Worker'}];
const OLD={},NEW={};let before,codes,live;
test.before(async()=>{await start();
 for(const a of ACCTS){const c=A.createAccount(db,a);OLD[a.id]=rnd();const r=await activate(browser(),a.id,c,OLD[a.id]);assert.equal(r.status,200)}
 A.setDisabled(db,{id:'OWN001'},'EMP003',true);
 live={own:browser(),emp:browser()};await login(live.own,'OWN001',OLD.OWN001);await login(live.emp,'EMP001',OLD.EMP001);
 before=identity();for(const a of ACCTS)NEW[a.id]=rnd()});
test.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true})});

test('before the reset every account logs in with its old password',async()=>{for(const a of ACCTS.slice(0,5))assert.equal((await login(browser(),a.id,OLD[a.id])).status,200)});

test('bulk reset keeps every account row and all identity data; clears only credentials',()=>{
 const n=db.prepare('SELECT COUNT(*) c FROM accounts').get().c;const r=A.resetAllPasswords(db,{actor:'SYSTEM'});codes=Object.fromEntries(r.codes);
 assert.equal(db.prepare('SELECT COUNT(*) c FROM accounts').get().c,n);assert.equal(identity(),before);// ids, roles, names, created/activated dates identical
 assert.equal(r.codes.length,5);assert.deepEqual(r.disabled,['EMP003']);
 for(const a of ACCTS){const row=db.prepare('SELECT * FROM accounts WHERE user_id=?').get(a.id);assert.equal(row.password_hash,null);assert.equal(row.reset_code_hash,null)}
 for(const a of ACCTS.slice(0,5))assert.equal(status(a.id),'PASSWORD_SETUP_REQUIRED');assert.equal(status('EMP003'),'DISABLED');
 assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c,0)});

test('old passwords are rejected and cannot create a session; live sessions were ended',async()=>{
 for(const a of ACCTS.slice(0,5)){const r=await login(browser(),a.id,OLD[a.id]);assert.equal(r.status,403);assert.equal(r.code,'SETUP_REQUIRED');assert.equal(r.hadCookie,false)}
 assert.equal((await live.own('GET','/api/auth/me')).user,null);assert.equal((await live.emp('GET','/api/auth/me')).user,null)});

test('knowing only a User ID is not enough: wrong/guessed/other-account codes fail, status unchanged',async()=>{
 for(const bad of ['AAAA-AAAA-AAAA','',codes.MGR001]){const r=await activate(browser(),'EMP001',bad,NEW.EMP001);assert.equal(r.status,401)}
 assert.equal(status('EMP001'),'PASSWORD_SETUP_REQUIRED');
 assert.equal((await activate(browser(),'EMP003','AAAA-AAAA-AAAA',rnd())).code,'DISABLED');// disabled account cannot be activated at all
 assert.equal((await login(browser(),'EMP003',OLD.EMP003)).status,401)});// no password exists any more

test('abuse protection: repeated wrong setup codes lock the account, correct code is then refused until the lock lapses',async()=>{
 for(let i=0;i<5;i++)await activate(browser(),'EMP002','BBBB-BBBB-BBBB',rnd());
 assert.equal((await activate(browser(),'EMP002',codes.EMP002,NEW.EMP002)).status,429);assert.equal(status('EMP002'),'PASSWORD_SETUP_REQUIRED');
 db.prepare("UPDATE accounts SET locked_until=0 WHERE user_id='EMP002'").run()});

test('weak or mismatched-style passwords are refused and do not consume the code',async()=>{
 for(const w of ['short1','allletterspassword','1234567890123'])assert.equal((await activate(browser(),'MGR001',codes.MGR001,w)).status,400);
 assert.equal(status('MGR001'),'PASSWORD_SETUP_REQUIRED')});

test('every existing account recreates its own password: Owner, Manager, Accountant, Employee (+ extra employee)',async()=>{
 for(const a of ACCTS.slice(0,5)){const b=browser();const r=await activate(b,a.id,codes[a.id],NEW[a.id]);assert.equal(r.status,200,a.id);assert.equal(r.user.id,a.id);assert.equal(r.user.role,a.role);assert.equal(r.user.name,a.name);assert.equal(status(a.id),'ACTIVE')}
 assert.equal(identity(),before)});

test('correct ID + new password works; old password and a wrong password are rejected; one-time code cannot be reused',async()=>{
 for(const a of ACCTS.slice(0,5)){assert.equal((await login(browser(),a.id,NEW[a.id])).status,200);
  assert.equal((await login(browser(),a.id,OLD[a.id])).status,401);assert.equal((await login(browser(),a.id,'Wrong-pass-123')).status,401);
  const re=await activate(browser(),a.id,codes[a.id],rnd());assert.equal(re.status,409);assert.equal(re.code,'ALREADY_ACTIVE')}});

test('each password is tied to its own ID: no account accepts another account\'s password',async()=>{
 for(const a of ACCTS.slice(0,5)){db.prepare('UPDATE accounts SET failed_attempts=0,locked_until=0').run();for(const o of ACCTS.slice(0,5))if(a.id!==o.id)assert.equal((await login(browser(),a.id,NEW[o.id])).status,401,a.id+' accepted '+o.id)}});

test('logout -> login again; refresh (me); another device; browser closed and reopened; server restarted',async()=>{
 const b=browser();await login(b,'EMP001',NEW.EMP001);assert.equal((await b('GET','/api/auth/me')).user.id,'EMP001');await b('POST','/api/auth/logout',{});assert.equal((await b('GET','/api/auth/me')).user,null);
 assert.equal((await login(b,'EMP001',NEW.EMP001)).status,200);
 db.prepare('UPDATE accounts SET failed_attempts=0,locked_until=0').run();await stop();await start();// restart
 for(const a of ACCTS.slice(0,5)){const dev=browser();const r=await login(dev,a.id,NEW[a.id]);assert.equal(r.status,200);assert.equal(r.user.role,a.role)}
 for(const a of ACCTS.slice(0,5))assert.equal(status(a.id),'ACTIVE')});

test('independent changes: EMP001 changes its password -> EMP002 and every other account unaffected; Owner change likewise',async()=>{
 db.prepare('UPDATE accounts SET failed_attempts=0,locked_until=0').run();
 const e=browser();await login(e,'EMP001',NEW.EMP001);const np=rnd();assert.equal((await e('POST','/api/auth/change-password',{current:NEW.EMP001,password:np})).status,200);
 assert.equal((await login(browser(),'EMP001',NEW.EMP001)).status,401);assert.equal((await login(browser(),'EMP001',np)).status,200);NEW.EMP001=np;
 for(const id of ['OWN001','MGR001','ACC001','EMP002'])assert.equal((await login(browser(),id,NEW[id])).status,200,id+' disturbed');
 const o=browser();await login(o,'OWN001',NEW.OWN001);const on=rnd();assert.equal((await o('POST','/api/auth/change-password',{current:NEW.OWN001,password:on})).status,200);NEW.OWN001=on;
 for(const id of ['MGR001','ACC001','EMP001','EMP002'])assert.equal((await login(browser(),id,NEW[id])).status,200,id+' disturbed by owner change');
 assert.equal((await login(browser(),'OWN001',on)).status,200)});

test('role-based permissions unchanged after reset: employee still blocked from owner endpoints',async()=>{
 const e=browser();await login(e,'EMP001',NEW.EMP001);assert.equal((await e('GET','/api/admin/accounts')).status,403);assert.equal((await e('POST','/api/admin/import',{accounts:[]})).status,403);
 const m=browser();await login(m,'MGR001',NEW.MGR001);assert.equal((await m('POST','/api/admin/reset-code',{userId:'EMP001'})).status,403)});

test('--only resets just the named accounts; others keep working',async()=>{
 const r=A.resetAllPasswords(db,{ids:['ACC001']});assert.deepEqual(r.codes.map(x=>x[0]),['ACC001']);
 assert.equal((await login(browser(),'ACC001',NEW.ACC001)).code,'SETUP_REQUIRED');
 for(const id of ['OWN001','MGR001','EMP001','EMP002'])assert.equal((await login(browser(),id,NEW[id])).status,200,id);
 assert.throws(()=>A.resetAllPasswords(db,{ids:['NOPE99']}),/Unknown account/);
 NEW.ACC001=rnd();assert.equal((await activate(browser(),'ACC001',r.codes[0][1],NEW.ACC001)).status,200)});

test('disabled account stays disabled through reset; after enable the owner must issue a fresh code (no stale password)',async()=>{
 const o=browser();await login(o,'OWN001',NEW.OWN001);assert.equal((await o('POST','/api/admin/enable',{userId:'EMP003'})).status,200);assert.equal(status('EMP003'),'INVITED');
 const {code}=await o('POST','/api/admin/setup-code',{userId:'EMP003'});assert.equal((await activate(browser(),'EMP003',code,rnd())).status,200)});

test('import of roster-only people: creates missing accounts, never touches existing ones, never creates an owner via API',async()=>{
 const idBefore=identity();const o=browser();await login(o,'OWN001',NEW.OWN001);
 const r=await o('POST','/api/admin/import',{accounts:[{id:'EMP001',name:'Employee',role:'EMPLOYEE'},{id:'EMP004',name:'Late Joiner',role:'EMPLOYEE'},{id:'OWN002',name:'x',role:'OWNER'},{id:'bad id',name:'x',role:'EMPLOYEE'}]});
 assert.equal(r.status,200);assert.deepEqual(r.created.map(c=>c.id),['EMP004']);assert.deepEqual(r.skipped,['EMP001']);assert.equal(r.invalid.length,2);
 assert.equal(status('EMP004'),'PASSWORD_SETUP_REQUIRED');assert.equal((await login(browser(),'EMP001',NEW.EMP001)).status,200);
 const rows=JSON.parse(idBefore).concat([]);assert.ok(JSON.parse(identity()).filter(x=>rows.some(y=>y.user_id===x.user_id)).every(x=>JSON.stringify(x)===JSON.stringify(rows.find(y=>y.user_id===x.user_id))))});

test('no secrets in database, audit or sessions after all of this',()=>{
 const dump=JSON.stringify([db.prepare('SELECT * FROM accounts').all(),db.prepare('SELECT * FROM audit').all(),db.prepare('SELECT * FROM sessions').all()]);
 for(const p of [...Object.values(OLD),...Object.values(NEW)])assert.ok(!dump.includes(p));for(const c of Object.values(codes))assert.ok(!dump.includes(c)&&!dump.includes(c.replace(/-/g,'')))});

test('CLI: refuses without --yes; with --yes takes a backup, keeps identities, prints codes once, hides nothing else',async()=>{
 await stop();const env={...process.env,BP_DB_PATH:DBP,NODE_NO_WARNINGS:'1'};const cli=(...a)=>execFileSync('node',['server/cli.mjs',...a],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.throws(()=>cli('reset-all'),e=>/--yes/.test(e.stderr)&&e.status===2);
 const idBefore=identity();db.close?.();
 const out=cli('reset-all','--yes');
 assert.match(out,/Backup written/);assert.ok(readdirSync(dir).some(f=>f.includes('.backup-')));assert.match(out,/ONE-TIME CODES/);
 const found=[...out.matchAll(/^([A-Z]{3}\d{3})\s+([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})$/gm)];assert.ok(found.length>=5);
 db=A.openStore(DBP);assert.equal(identity(),idBefore);
 for(const [,id] of found)assert.equal(status(id),'PASSWORD_SETUP_REQUIRED');
 await start()});
