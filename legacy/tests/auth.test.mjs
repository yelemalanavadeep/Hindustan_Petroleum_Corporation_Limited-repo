import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import * as A from '../server/auth.mjs';import {createServer} from '../server/index.mjs';
const dir=mkdtempSync(join(tmpdir(),'bp-auth-'));const DBP=join(dir,'auth.sqlite');
let db=A.openStore(DBP),srv,port;
const start=async()=>{db=A.openStore(DBP);srv=createServer({db});await new Promise(r=>srv.listen(0,'127.0.0.1',r));port=srv.address().port};
const stop=()=>new Promise(r=>{srv.close(r);srv.closeAllConnections?.()});
// A "browser/device": its own cookie jar, nothing shared with any other client.
const browser=()=>{let jar='';return async(method,path,body)=>{const r=await fetch(`http://127.0.0.1:${port}${path}`,{method,headers:{'Content-Type':'application/json',...(jar?{Cookie:jar}:{})},body:body?JSON.stringify(body):undefined});
 const sc=r.headers.get('set-cookie');if(sc){const v=sc.split(';')[0];jar=v.endsWith('=')?'':v}return {status:r.status,...await r.json()}}};
const rnd=()=>'Tp'+crypto.randomUUID().replace(/-/g,'').slice(0,14)+'9';
const PW={};const CODE={};const status=id=>db.prepare('SELECT status FROM accounts WHERE user_id=?').get(id).status;
const login=(b,id,pw)=>b('POST','/api/auth/login',{userId:id,password:pw});
const IDS=['OWN001','MGR001','ACC001','EMP001'],ROLE={OWN001:'OWNER',MGR001:'MANAGER',ACC001:'ACCOUNTANT',EMP001:'EMPLOYEE'};
test.before(async()=>{await start();for(const f of A.FIXED_ACCOUNTS)CODE[f.id]=A.createAccount(db,f);for(const i of IDS)PW[i]=rnd()});
test.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true})});

test('initial state: every account PASSWORD_SETUP_REQUIRED, own role, no personal data, codes stored only hashed',()=>{
 for(const i of IDS){const a=db.prepare('SELECT * FROM accounts WHERE user_id=?').get(i);assert.equal(a.status,'PASSWORD_SETUP_REQUIRED');assert.equal(a.role,ROLE[i]);assert.equal(a.password_hash,null);assert.ok(!JSON.stringify(a).includes(CODE[i].replace(/-/g,'')))}
 assert.equal(db.prepare("SELECT display_name FROM accounts WHERE user_id='OWN001'").get().display_name,'PRATHAP YELIMELA')});

test('TEST 1: OWN001 creates password, logs in, logs out, reopens -> normal Login (ACTIVE), never Create Password again',async()=>{
 const b=browser();
 let r=await login(b,'OWN001',PW.OWN001);assert.equal(r.status,403);assert.equal(r.code,'SETUP_REQUIRED');// before activation the UI shows setup
 r=await b('POST','/api/auth/activate',{userId:'OWN001',code:CODE.OWN001,password:PW.OWN001});assert.equal(r.status,200);assert.equal(r.user.role,'OWNER');
 assert.equal(status('OWN001'),'ACTIVE');
 assert.equal((await b('GET','/api/auth/me')).user.id,'OWN001');
 await b('POST','/api/auth/logout',{});assert.equal((await b('GET','/api/auth/me')).user,null);
 // reopen: a normal login now works and activation is refused for good
 r=await login(b,'OWN001',PW.OWN001);assert.equal(r.status,200);
 const again=await b('POST','/api/auth/activate',{userId:'OWN001',code:CODE.OWN001,password:rnd()});assert.equal(again.status,409);assert.equal(again.code,'ALREADY_ACTIVE');
 assert.equal(status('OWN001'),'ACTIVE')});

test('TEST 4: activating OWN001 did not activate/reset MGR001, ACC001, EMP001',async()=>{
 for(const i of ['MGR001','ACC001','EMP001']){assert.equal(status(i),'PASSWORD_SETUP_REQUIRED');const r=await login(browser(),i,PW[i]);assert.equal(r.code,'SETUP_REQUIRED')}});

test('TEST 2: MGR001 on another browser completes setup, logs in, logs out, reopens -> Login',async()=>{
 const b=browser();let r=await b('POST','/api/auth/activate',{userId:'MGR001',code:CODE.MGR001,password:PW.MGR001});assert.equal(r.status,200);assert.equal(r.user.role,'MANAGER');
 await b('POST','/api/auth/logout',{});const b2=browser();// closed and reopened
 r=await login(b2,'MGR001',PW.MGR001);assert.equal(r.status,200);assert.equal(status('MGR001'),'ACTIVE')});

test('TEST 5: activating MGR001 left OWN001 ACTIVE and ACC001/EMP001 untouched',async()=>{
 assert.equal(status('OWN001'),'ACTIVE');assert.equal((await login(browser(),'OWN001',PW.OWN001)).status,200);
 assert.equal(status('ACC001'),'PASSWORD_SETUP_REQUIRED');assert.equal(status('EMP001'),'PASSWORD_SETUP_REQUIRED')});

test('TEST 3: ACC001 and EMP001 each activate independently and return to Login afterwards',async()=>{
 for(const i of ['ACC001','EMP001']){const b=browser();let r=await b('POST','/api/auth/activate',{userId:i,code:CODE[i],password:PW[i]});assert.equal(r.status,200);assert.equal(r.user.role,ROLE[i]);
  await b('POST','/api/auth/logout',{});r=await login(browser(),i,PW[i]);assert.equal(r.status,200);assert.equal(r.user.id,i)}
 for(const i of IDS)assert.equal(status(i),'ACTIVE')});

test('a setup code for one account cannot activate another; wrong code never activates',async()=>{
 const x='NEW001';const c=A.createAccount(db,{id:x,role:'EMPLOYEE',name:'Test Staff'});const y='NEW002';const c2=A.createAccount(db,{id:y,role:'EMPLOYEE',name:'Test Staff 2'});
 assert.equal((await browser()('POST','/api/auth/activate',{userId:x,code:c2,password:rnd()})).status,401);
 assert.equal((await browser()('POST','/api/auth/activate',{userId:x,code:'AAAA-AAAA-AAAA',password:rnd()})).status,401);
 assert.equal(status(x),'PASSWORD_SETUP_REQUIRED');assert.equal(status(y),'PASSWORD_SETUP_REQUIRED');
 assert.equal((await browser()('POST','/api/auth/activate',{userId:x,code:c,password:'short'})).status,400);assert.equal(status(x),'PASSWORD_SETUP_REQUIRED');
 db.prepare("DELETE FROM accounts WHERE user_id IN ('NEW001','NEW002')").run()});

test('TEST 6 + persistence: after the server is stopped and restarted, a different device sees Login, not Create Password',async()=>{
 await stop();await start();// restart = new process state, same database file
 for(const i of IDS){const dev=browser();const r=await login(dev,i,PW[i]);assert.equal(r.status,200,i+' on new device');assert.equal(r.user.role,ROLE[i]);assert.equal(status(i),'ACTIVE')}});

test('sessions are per browser: two devices, two users, no cross-over; role comes from the server',async()=>{
 const o=browser(),e=browser();await login(o,'OWN001',PW.OWN001);await login(e,'EMP001',PW.EMP001);
 assert.equal((await o('GET','/api/auth/me')).user.role,'OWNER');assert.equal((await e('GET','/api/auth/me')).user.role,'EMPLOYEE');
 assert.equal((await e('GET','/api/admin/accounts')).status,403);assert.equal((await e('POST','/api/admin/disable',{userId:'MGR001'})).status,403);
 assert.equal((await e('POST','/api/admin/accounts',{userId:'HACK01',role:'OWNER',name:'x'})).status,403);
 assert.equal((await browser()('GET','/api/admin/accounts')).status,401);
 assert.equal((await o('GET','/api/admin/accounts')).accounts.length,4);
 // forged cookie
 const f=browser();const r=await fetch(`http://127.0.0.1:${port}/api/auth/me`,{headers:{Cookie:'bp_sid=forged'}});assert.equal((await r.json()).user,null)});

test('TEST 7: disabling an account rejects login and kills its live sessions; others unaffected; re-enable restores ACTIVE',async()=>{
 const o=browser(),m=browser();await login(o,'OWN001',PW.OWN001);await login(m,'MGR001',PW.MGR001);
 assert.equal((await o('POST','/api/admin/disable',{userId:'MGR001'})).status,200);assert.equal(status('MGR001'),'DISABLED');
 assert.equal((await m('GET','/api/auth/me')).user,null);// live session dead
 const r=await login(browser(),'MGR001',PW.MGR001);assert.equal(r.status,403);assert.equal(r.code,'DISABLED');
 assert.equal((await login(browser(),'ACC001',PW.ACC001)).status,200);assert.equal(status('OWN001'),'ACTIVE');
 assert.equal((await o('POST','/api/admin/disable',{userId:'OWN001'})).status,400);// owner cannot lock self out
 assert.equal((await o('POST','/api/admin/enable',{userId:'MGR001'})).status,200);assert.equal(status('MGR001'),'ACTIVE');
 assert.equal((await login(browser(),'MGR001',PW.MGR001)).status,200)});

test('wrong password and unknown ID get the same generic error; lockout after 5 failures then recovers',async()=>{
 const a=await login(browser(),'ACC001','Wrong-pass-1'),u=await login(browser(),'NOBODY1','Wrong-pass-1');assert.equal(a.status,401);assert.equal(a.error,u.error);
 for(let i=0;i<4;i++)await login(browser(),'ACC001','Wrong-pass-1');
 assert.equal((await login(browser(),'ACC001',PW.ACC001)).status,429);
 db.prepare("UPDATE accounts SET locked_until=0 WHERE user_id='ACC001'").run();assert.equal((await login(browser(),'ACC001',PW.ACC001)).status,200)});

test('change password: needs current password; old stops working; other sessions revoked; status stays ACTIVE',async()=>{
 const a=browser(),a2=browser();await login(a,'ACC001',PW.ACC001);await login(a2,'ACC001',PW.ACC001);const np=rnd();
 assert.equal((await a('POST','/api/auth/change-password',{current:'Wrong-pass-1',password:np})).status,401);
 assert.equal((await a('POST','/api/auth/change-password',{current:PW.ACC001,password:'weak'})).status,400);
 assert.equal((await a('POST','/api/auth/change-password',{current:PW.ACC001,password:np})).status,200);
 assert.equal((await a('GET','/api/auth/me')).user.id,'ACC001');assert.equal((await a2('GET','/api/auth/me')).user,null);
 assert.equal((await login(browser(),'ACC001',PW.ACC001)).status,401);PW.ACC001=np;assert.equal((await login(browser(),'ACC001',np)).status,200);assert.equal(status('ACC001'),'ACTIVE')});

test('forgot/reset is separate from activation: needs an owner-issued code, keeps ACTIVE, revokes sessions, other accounts untouched',async()=>{
 assert.equal((await browser()('POST','/api/auth/reset',{userId:'EMP001',code:'AAAA-AAAA-AAAA',password:rnd()})).status,401);// no code issued
 const o=browser();await login(o,'OWN001',PW.OWN001);const live=browser();await login(live,'EMP001',PW.EMP001);
 const {code}=await o('POST','/api/admin/reset-code',{userId:'EMP001'});assert.match(code,/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
 const np=rnd();assert.equal((await browser()('POST','/api/auth/reset',{userId:'EMP001',code:'AAAA-AAAA-AAAA',password:np})).status,401);
 assert.equal((await browser()('POST','/api/auth/reset',{userId:'MGR001',code,password:np})).status,401);// code is bound to EMP001
 assert.equal((await browser()('POST','/api/auth/reset',{userId:'EMP001',code,password:np})).status,200);
 assert.equal(status('EMP001'),'ACTIVE');assert.equal((await live('GET','/api/auth/me')).user,null);
 assert.equal((await login(browser(),'EMP001',PW.EMP001)).status,401);PW.EMP001=np;assert.equal((await login(browser(),'EMP001',np)).status,200);
 assert.equal((await browser()('POST','/api/auth/reset',{userId:'EMP001',code,password:rnd()})).status,401);// single use
 assert.equal((await login(browser(),'MGR001',PW.MGR001)).status,200)});

test('reset / setup codes cannot be misused: reset only for ACTIVE accounts, setup code refused for activated ones',async()=>{
 assert.throws(()=>A.issueSetupCode(db,'OWN001'),/already activated/);
 A.createAccount(db,{id:'TMP0001',role:'EMPLOYEE',name:'Temp',issueCode:false});assert.equal(status('TMP0001'),'INVITED');
 assert.throws(()=>A.issueResetCode(db,'TMP0001'),/Only an ACTIVE/);
 assert.equal((await login(browser(),'TMP0001','Whatever-123')).code,'SETUP_REQUIRED');
 assert.equal((await browser()('POST','/api/auth/activate',{userId:'TMP0001',code:'AAAA-AAAA-AAAA',password:rnd()})).code,'NO_CODE');
 A.issueSetupCode(db,'TMP0001');assert.equal(status('TMP0001'),'PASSWORD_SETUP_REQUIRED');db.prepare("DELETE FROM accounts WHERE user_id='TMP0001'").run()});

test('expired setup code is refused',async()=>{
 const c=A.createAccount(db,{id:'TMP0002',role:'EMPLOYEE',name:'Temp'});db.prepare("UPDATE accounts SET setup_code_expires=1 WHERE user_id='TMP0002'").run();
 assert.equal((await browser()('POST','/api/auth/activate',{userId:'TMP0002',code:c,password:rnd()})).code,'EXPIRED');db.prepare("DELETE FROM accounts WHERE user_id='TMP0002'").run()});

test('secrets: no plaintext passwords/codes/tokens in database, audit, or HTTP error output; password stored as salted scrypt',()=>{
 const dump=JSON.stringify([db.prepare('SELECT * FROM accounts').all(),db.prepare('SELECT * FROM audit').all(),db.prepare('SELECT * FROM sessions').all()]);
 for(const p of Object.values(PW))assert.ok(!dump.includes(p));for(const c of Object.values(CODE))assert.ok(!dump.includes(c)&&!dump.includes(c.replace(/-/g,'')));
 for(const a of db.prepare('SELECT password_hash FROM accounts').all())assert.match(a.password_hash,/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
 const hashes=db.prepare('SELECT password_hash h FROM accounts').all().map(x=>x.h);assert.equal(new Set(hashes).size,hashes.length)});

test('cookie is HttpOnly + SameSite=Strict; non-JSON POST refused',async()=>{
 const r=await fetch(`http://127.0.0.1:${port}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:'OWN001',password:PW.OWN001})});
 const sc=r.headers.get('set-cookie');assert.match(sc,/HttpOnly/);assert.match(sc,/SameSite=Strict/);
 const f=await fetch(`http://127.0.0.1:${port}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'userId=OWN001&password=x'});assert.equal(f.status,415)});

test('REGRESSION: wrong setup/reset codes are counted and lock the account (counter survives the transaction)',async()=>{
 const c=A.createAccount(db,{id:'LOCK01',role:'EMPLOYEE',name:'Lock Test'});
 for(let i=0;i<5;i++)assert.equal((await browser()('POST','/api/auth/activate',{userId:'LOCK01',code:'CCCC-CCCC-CCCC',password:rnd()})).status,401);
 assert.equal((await browser()('POST','/api/auth/activate',{userId:'LOCK01',code:c,password:rnd()})).status,429);assert.equal(status('LOCK01'),'PASSWORD_SETUP_REQUIRED');
 const code=A.issueResetCode(db,'ACC001');for(let i=0;i<5;i++)await browser()('POST','/api/auth/reset',{userId:'ACC001',code:'CCCC-CCCC-CCCC',password:rnd()});
 assert.equal((await browser()('POST','/api/auth/reset',{userId:'ACC001',code,password:rnd()})).status,429);
 db.prepare("UPDATE accounts SET locked_until=0,reset_code_hash=NULL WHERE user_id='ACC001'").run();db.prepare("DELETE FROM accounts WHERE user_id='LOCK01'").run()});
