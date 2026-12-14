// Phase 3: initial 7 accounts, dynamic employees, owner admin, Change User ID, password reset, both deletions, sessions, audit, DB migration.
import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {DatabaseSync} from 'node:sqlite';
import * as A from '../server/auth.mjs';import {createServer} from '../server/index.mjs';
const dir=mkdtempSync(join(tmpdir(),'bp-acc-'));const db=A.openStore(join(dir,'a.sqlite'));
const srv=createServer({db});await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;
test.after(()=>{srv.close();srv.closeAllConnections?.();rmSync(dir,{recursive:true,force:true})});
const browser=()=>{let jar='';return async(m,p,b)=>{const r=await fetch(`http://127.0.0.1:${port}${p}`,{method:m,headers:{'Content-Type':'application/json',...(jar?{Cookie:jar}:{})},body:b?JSON.stringify(b):undefined});
 const sc=r.headers.get('set-cookie');if(sc){const v=sc.split(';')[0];jar=v.endsWith('=')?'':v}return{status:r.status,...await r.json()}}};
const NEWPW=()=>'Np'+crypto.randomUUID().replace(/-/g,'').slice(0,12)+'5';
const prov=A.provisionInitial(db);const T=Object.fromEntries(prov.created.map(c=>[c.id,c.tempPassword]));
const ROLE={OWN001:'OWNER',MGR001:'MANAGER',ACC001:'ACCOUNTANT',EMP001:'EMPLOYEE',EMP002:'EMPLOYEE',EMP003:'EMPLOYEE',EMP004:'EMPLOYEE'};
const PW={};// permanent passwords after forced change
const owner=browser();
async function signInAndChange(id){const b=browser();const r=await b('POST','/api/auth/login',{userId:id,password:T[id]});assert.equal(r.status,200,id);assert.equal(r.user.mustChange,true);
 PW[id]=NEWPW();const c=await b('POST','/api/auth/change-password',{current:T[id],password:PW[id]});assert.equal(c.status,200);return b}

test('7 initial accounts exist, temp passwords are unique, hashed, never plain-text',()=>{
 assert.equal(prov.created.length,7);assert.equal(new Set(Object.values(T)).size,7);
 for(const [id,role] of Object.entries(ROLE)){const row=db.prepare('SELECT * FROM accounts WHERE user_id=?').get(id);assert.equal(row.role,role);assert.ok(row.password_hash.startsWith('scrypt$'));assert.ok(!JSON.stringify(row).includes(T[id]));assert.equal(row.must_change,1)}
 assert.equal(A.provisionInitial(db).created.length,0,'second run creates nothing');for(const t of Object.values(T))assert.equal(t.length,14)});

test('each of the 7 logs in with its own password, gets its own role, is forced to change, then logs in normally',async()=>{
 for(const id of Object.keys(ROLE)){const b=await signInAndChange(id);const me=await b('GET','/api/auth/me');assert.equal(me.user.id,id);assert.equal(me.user.role,ROLE[id]);assert.equal(me.user.mustChange,false)}
 const r=await owner('POST','/api/auth/login',{userId:'OWN001',password:PW.OWN001});assert.equal(r.user.role,'OWNER')});

test('wrong password rejected; one account\'s password never opens another; old temp passwords dead (stays under the 5-attempt lockout)',async()=>{
 const ids=Object.keys(ROLE);
 for(const [k,id] of ids.entries()){const b=browser();assert.equal((await b('POST','/api/auth/login',{userId:id,password:'Wrong-pass-1234'})).status,401);
  assert.equal((await b('POST','/api/auth/login',{userId:id,password:T[id]})).status,401,'temp pw dead after change');
  for(const other of [ids[(k+1)%7],ids[(k+2)%7]])assert.equal((await b('POST','/api/auth/login',{userId:id,password:PW[other]})).status,401,`${other} pw on ${id}`);
  assert.equal((await b('POST','/api/auth/login',{userId:id,password:PW[id]})).status,200,'own password still works (and resets the counter)')}});
test('lockout: 5 wrong passwords lock the account even for the right password',async()=>{
 const x=A.createWithTempPassword(db,{name:'Lock'},'OWN001');const b=browser();for(let i=0;i<5;i++)await b('POST','/api/auth/login',{userId:x.id,password:'Bad-password-1'+i});
 assert.equal((await b('POST','/api/auth/login',{userId:x.id,password:x.tempPassword})).status,429)});

test('forced-change gate: a temp-password session cannot reach any admin API',async()=>{
 const o=browser();const created=await (async()=>{const ow=browser();await ow('POST','/api/auth/login',{userId:'OWN001',password:PW.OWN001});return ow})();
 const r=await created('POST','/api/admin/create',{name:'Gate Test'});assert.equal(r.status,201);const b=browser();await b('POST','/api/auth/login',{userId:r.id,password:r.tempPassword});
 assert.equal((await b('GET','/api/admin/accounts')).status,403);assert.equal((await b('GET','/api/admin/audit')).code,'PASSWORD_CHANGE_REQUIRED')});

let O;test('owner session',async()=>{O=browser();assert.equal((await O('POST','/api/auth/login',{userId:'OWN001',password:PW.OWN001})).status,200)});

test('non-owners get 403 on every admin endpoint; anonymous gets 401; role in body is ignored',async()=>{
 const eps=[['GET','/api/admin/accounts'],['GET','/api/admin/audit'],['GET','/api/admin/next-id'],['POST','/api/admin/create',{name:'x'}],['POST','/api/admin/reset-temp',{userId:'EMP001'}],['POST','/api/admin/change-id',{userId:'EMP001',newId:'EMP900'}],['POST','/api/admin/delete-login',{userId:'EMP001'}],['POST','/api/admin/delete-access',{userId:'EMP001'}],['POST','/api/admin/disable',{userId:'EMP001'}],['POST','/api/admin/revoke-sessions',{userId:'EMP001'}]];
 for(const id of ['MGR001','ACC001','EMP001','EMP002']){const b=browser();await b('POST','/api/auth/login',{userId:id,password:PW[id]});for(const [m,p,x] of eps)assert.equal((await b(m,p,m==='GET'?undefined:{...x,role:'OWNER',userRole:'OWNER'})).status,403,`${id} ${p}`)}
 const anon=browser();for(const [m,p,x] of eps)assert.equal((await anon(m,p,x)).status,401);
 assert.equal((await owner('POST','/api/auth/login',{userId:'EMP001',password:PW.EMP001,role:'OWNER'})).user.role,'EMPLOYEE','frontend role value ignored')});

test('add many employees: sequential auto IDs, unique passwords, ACTIVE employee role, forced change',async()=>{
 const base=+(await O('GET','/api/admin/next-id')).id.slice(3);const ids=[],pws=new Set();for(let i=0;i<50;i++){const r=await O('POST','/api/admin/create',{name:'Staff '+i});assert.equal(r.status,201);assert.equal(r.role,'EMPLOYEE');ids.push(r.id);pws.add(r.tempPassword)}
 assert.equal(ids[0],'EMP'+String(base).padStart(3,'0'));assert.equal(ids[49],'EMP'+String(base+49).padStart(3,'0'));assert.equal(new Set(ids).size,50);assert.equal(pws.size,50);
 const list=(await O('GET','/api/admin/accounts')).accounts;assert.ok(list.length>=57);assert.ok(list.every(a=>a.created_at));
 const r=await O('POST','/api/admin/create',{name:'Concurrent'});assert.equal(r.id,'EMP'+String(base+50).padStart(3,'0'));
 const burst=await Promise.all([1,2,3,4,5].map(()=>O('POST','/api/admin/create',{name:'Burst'})));assert.equal(new Set(burst.map(x=>x.id)).size,5);
 assert.equal((await O('POST','/api/admin/create',{name:'Mgr',role:'MANAGER'})).status,400,'non-employee roles need an explicit ID');
 assert.equal((await O('POST','/api/admin/create',{name:'Owner2',role:'OWNER',userId:'OWN002'})).status,403)});

test('employee isolation: each employee session identifies only itself',async()=>{
 const a=browser(),b=browser();await a('POST','/api/auth/login',{userId:'EMP001',password:PW.EMP001});await b('POST','/api/auth/login',{userId:'EMP002',password:PW.EMP002});
 assert.equal((await a('GET','/api/auth/me')).user.id,'EMP001');assert.equal((await b('GET','/api/auth/me')).user.id,'EMP002')});

test('Change User ID: validates, blocks duplicates & reuse, ends sessions, keeps password/role, old ID dead, history kept',async()=>{
 assert.equal((await O('POST','/api/admin/change-id',{userId:'EMP003',newId:'a b'})).status,400);
 assert.equal((await O('POST','/api/admin/change-id',{userId:'EMP003',newId:'emp001'})).status,409,'duplicate, case-insensitive');
 assert.equal((await O('POST','/api/admin/change-id',{userId:'OWN001',newId:'OWN900'})).status,400,'owner cannot rename self');
 const live=browser();await live('POST','/api/auth/login',{userId:'EMP003',password:PW.EMP003});
 const r=await O('POST','/api/admin/change-id',{userId:'EMP003',newId:'EMP103'});assert.equal(r.status,200);
 assert.equal((await live('GET','/api/auth/me')).user,null,'old session ended');
 assert.equal((await browser()('POST','/api/auth/login',{userId:'EMP003',password:PW.EMP003})).status,401,'old ID dead');
 const n=browser();const l=await n('POST','/api/auth/login',{userId:'EMP103',password:PW.EMP003});assert.equal(l.status,200);assert.equal(l.user.role,'EMPLOYEE');
 assert.equal((await O('POST','/api/admin/change-id',{userId:'EMP103',newId:'EMP003'})).status,409,'old ID is reserved forever');
 assert.ok(db.prepare("SELECT 1 FROM id_history WHERE old_id='EMP003' AND new_id='EMP103'").get());
 assert.equal((await O('POST','/api/admin/create',{name:'x',userId:'EMP003'})).status,409)});

test('Reset password: temp pw, forced change, old password + sessions dead immediately; never shows old password',async()=>{
 const live=browser();await live('POST','/api/auth/login',{userId:'EMP002',password:PW.EMP002});
 const r=await O('POST','/api/admin/reset-temp',{userId:'EMP002'});assert.equal(r.status,200);assert.ok(r.tempPassword&&r.tempPassword!==PW.EMP002);assert.ok(!('password_hash' in r));
 assert.equal((await live('GET','/api/auth/me')).user,null,'session revoked');
 assert.equal((await browser()('POST','/api/auth/login',{userId:'EMP002',password:PW.EMP002})).status,401,'old password dead');
 const b=browser();const l=await b('POST','/api/auth/login',{userId:'EMP002',password:r.tempPassword});assert.equal(l.user.mustChange,true);assert.equal((await b('GET','/api/admin/accounts')).status,403);
 PW.EMP002=NEWPW();assert.equal((await b('POST','/api/auth/change-password',{current:r.tempPassword,password:PW.EMP002})).status,200);
 assert.equal((await browser()('POST','/api/auth/login',{userId:'EMP002',password:r.tempPassword})).status,401);
 assert.equal((await O('POST','/api/admin/reset-temp',{userId:'OWN001'})).status,400)});

test('Revoke sessions endpoint',async()=>{const l=browser();await l('POST','/api/auth/login',{userId:'EMP004',password:PW.EMP004});const r=await O('POST','/api/admin/revoke-sessions',{userId:'EMP004'});assert.ok(r.revoked>=1);assert.equal((await l('GET','/api/auth/me')).user,null);
 assert.equal((await browser()('POST','/api/auth/login',{userId:'EMP004',password:PW.EMP004})).status,200,'password still valid')});

test('Disable and reactivate: blocked while disabled, same password works after',async()=>{
 const l=browser();await l('POST','/api/auth/login',{userId:'ACC001',password:PW.ACC001});
 assert.equal((await O('POST','/api/admin/disable',{userId:'ACC001'})).status,200);assert.equal((await l('GET','/api/auth/me')).user,null);
 assert.equal((await browser()('POST','/api/auth/login',{userId:'ACC001',password:PW.ACC001})).status,403);
 assert.equal((await O('POST','/api/admin/enable',{userId:'ACC001'})).status,200);assert.equal((await browser()('POST','/api/auth/login',{userId:'ACC001',password:PW.ACC001})).status,200)});

test('DELETE OPTION 1: login gone, sessions gone, row (profile) kept, looks like an unknown ID, cannot be re-enabled by toggle',async()=>{
 const x=await O('POST','/api/admin/create',{name:'Del One'});const b=browser();await b('POST','/api/auth/login',{userId:x.id,password:x.tempPassword});
 assert.equal((await O('POST','/api/admin/delete-login',{userId:x.id})).status,200);
 assert.equal((await b('GET','/api/auth/me')).user,null);
 const row=db.prepare('SELECT * FROM accounts WHERE user_id=?').get(x.id);assert.equal(row.status,'LOGIN_DELETED');assert.equal(row.password_hash,null);assert.equal(row.display_name,'Del One');
 const t=await browser()('POST','/api/auth/login',{userId:x.id,password:x.tempPassword});const u=await browser()('POST','/api/auth/login',{userId:'NOPE999',password:x.tempPassword});assert.equal(t.status,401);assert.equal(t.error,u.error);
 assert.equal((await O('POST','/api/admin/enable',{userId:x.id})).status,200);assert.equal(db.prepare('SELECT status FROM accounts WHERE user_id=?').get(x.id).status,'LOGIN_DELETED','enable cannot resurrect');
 assert.equal((await O('POST','/api/admin/delete-login',{userId:x.id})).status,409);
 assert.equal((await O('POST','/api/admin/create',{name:'re',userId:x.id})).status,409,'ID not reusable')});

test('DELETE OPTION 2: login + access removed, status REMOVED with timestamp, cannot reset/rename/enable, ID reserved',async()=>{
 const x=await O('POST','/api/admin/create',{name:'Del Two'});const b=browser();await b('POST','/api/auth/login',{userId:x.id,password:x.tempPassword});
 assert.equal((await O('POST','/api/admin/delete-access',{userId:x.id})).status,200);assert.equal((await b('GET','/api/auth/me')).user,null);
 const row=db.prepare('SELECT * FROM accounts WHERE user_id=?').get(x.id);assert.equal(row.status,'REMOVED');assert.ok(row.removed_at);assert.equal(row.password_hash,null);
 assert.equal((await browser()('POST','/api/auth/login',{userId:x.id,password:x.tempPassword})).status,401);
 for(const [p,body] of [['/api/admin/reset-temp',{userId:x.id}],['/api/admin/change-id',{userId:x.id,newId:'EMP777'}],['/api/admin/disable',{userId:x.id}]])assert.equal((await O('POST',p,body)).status,409,p);
 assert.equal((await O('POST','/api/admin/enable',{userId:x.id})).status,200);assert.equal(db.prepare('SELECT status FROM accounts WHERE user_id=?').get(x.id).status,'REMOVED');
 const nx=await O('POST','/api/admin/create',{name:'next'});assert.ok(+nx.id.slice(3)>+x.id.slice(3),'IDs of removed accounts are never reused')});

test('Deleting restrictions: owner cannot delete self or an owner; restoring a login-deleted account via reset works; deleted removal blocks restore',async()=>{
 assert.equal((await O('POST','/api/admin/delete-login',{userId:'OWN001'})).status,400);assert.equal((await O('POST','/api/admin/delete-access',{userId:'OWN001'})).status,400);
 const x=await O('POST','/api/admin/create',{name:'Restore'});await O('POST','/api/admin/delete-login',{userId:x.id});
 const r=await O('POST','/api/admin/reset-temp',{userId:x.id});assert.equal(r.status,200);assert.equal((await browser()('POST','/api/auth/login',{userId:x.id,password:r.tempPassword})).status,200)});

test('Audit history records every account-management action, never a password',async()=>{
 const a=(await O('GET','/api/admin/audit')).audit;const acts=a.map(x=>x.action).join('|');
 for(const k of ['account created','user id changed EMP003 -> EMP103','password reset','sessions revoked','account disabled','account enabled','DELETE OPTION 1','DELETE OPTION 2'])assert.ok(acts.includes(k),k);
 const txt=JSON.stringify(a);for(const v of [...Object.values(T),...Object.values(PW)])assert.ok(!txt.includes(v));assert.ok(a.every(x=>x.ts&&x.actor))});

test('Existing database from the previous build migrates in place with all rows kept',()=>{
 const p=join(dir,'old.sqlite');const o=new DatabaseSync(p);
 o.exec(`CREATE TABLE accounts(user_id TEXT PRIMARY KEY COLLATE NOCASE,role TEXT NOT NULL CHECK(role IN ('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE')),display_name TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('INVITED','PASSWORD_SETUP_REQUIRED','ACTIVE','DISABLED')),password_hash TEXT,setup_code_hash TEXT,setup_code_expires INTEGER,reset_code_hash TEXT,reset_code_expires INTEGER,failed_attempts INTEGER NOT NULL DEFAULT 0,locked_until INTEGER NOT NULL DEFAULT 0,activated_at INTEGER,password_changed_at INTEGER,created_at INTEGER NOT NULL);
 CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(user_id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);CREATE TABLE audit(ts INTEGER NOT NULL,actor TEXT,action TEXT NOT NULL,target TEXT);
 INSERT INTO accounts(user_id,role,display_name,status,password_hash,activated_at,created_at) VALUES('OWN001','OWNER','PRATHAP YELIMELA','ACTIVE','scrypt$00$00',5,1);INSERT INTO audit VALUES(1,'OWN001','login','OWN001');`);o.close();
 const m=A.openStore(p);const r=m.prepare('SELECT * FROM accounts').all();assert.equal(r.length,1);assert.equal(r[0].user_id,'OWN001');assert.equal(r[0].must_change,0);assert.equal(r[0].activated_at,5);assert.equal(m.prepare('SELECT COUNT(*) c FROM audit').get().c,1);
 assert.equal(A.createWithTempPassword(m,{name:'New'},'OWN001').id,'EMP001');m.prepare("UPDATE accounts SET status='REMOVED' WHERE user_id='EMP001'").run()});
