// Central authentication store. This is the ONLY authority on who exists, their role, and whether they are activated.
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomInt,scryptSync,timingSafeEqual,createHash} from 'node:crypto';

export const STATUSES=['INVITED','PASSWORD_SETUP_REQUIRED','ACTIVE','DISABLED','LOGIN_DELETED','REMOVED'];
export const ROLES=['OWNER','MANAGER','ACCOUNTANT','EMPLOYEE'];
export const TITLES={OWNER:'Owner',MANAGER:'Manager',ACCOUNTANT:'Accountant',EMPLOYEE:'Fuel Attendant'};
export const OWNER_NAME='PRATHAP YELIMELA';
export const INITIAL_ACCOUNTS=[{id:'OWN001',role:'OWNER',name:'PRATHAP YELIMELA'},{id:'MGR001',role:'MANAGER',name:'Manager'},{id:'ACC001',role:'ACCOUNTANT',name:'Accountant'},{id:'EMP001',role:'EMPLOYEE',name:'Employee 1'},{id:'EMP002',role:'EMPLOYEE',name:'Employee 2'},{id:'EMP003',role:'EMPLOYEE',name:'Employee 3'},{id:'EMP004',role:'EMPLOYEE',name:'Employee 4'}];
export const FIXED_ACCOUNTS=[{id:'OWN001',role:'OWNER',name:OWNER_NAME},{id:'MGR001',role:'MANAGER',name:'Manager'},{id:'ACC001',role:'ACCOUNTANT',name:'Accountant'},{id:'EMP001',role:'EMPLOYEE',name:'Employee'}];
const SESSION_MS=12*3600e3,CODE_MS=7*24*3600e3,LOCK_MS=15*60e3,MAX_FAILS=5;

export class AuthError extends Error{constructor(status,message,code){super(message);this.status=status;this.code=code}}
const sha=s=>createHash('sha256').update(s).digest('hex');
const eq=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};
const now=()=>Date.now();

export function hashPw(pw){const salt=randomBytes(16);return 'scrypt$'+salt.toString('hex')+'$'+scryptSync(pw,salt,64).toString('hex')}
export function verifyPw(pw,stored){if(!stored||!stored.startsWith('scrypt$'))return false;const [,s,h]=stored.split('$');return eq(scryptSync(pw,Buffer.from(s,'hex'),64).toString('hex'),h)}
const DUMMY=hashPw('dummy-password-for-timing-1');
export function strong(pw){if(typeof pw!=='string'||pw.length<10||pw.length>128||!/[A-Za-z]/.test(pw)||!/[0-9]/.test(pw))throw new AuthError(400,'Password must be 10-128 characters with letters and digits.')}
const ALPHA='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(){let c='';for(let i=0;i<12;i++)c+=ALPHA[randomInt(ALPHA.length)];return c.match(/.{4}/g).join('-')}
const normCode=c=>String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'');

const ACCOUNT_COLS=`user_id TEXT PRIMARY KEY COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE')),
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('INVITED','PASSWORD_SETUP_REQUIRED','ACTIVE','DISABLED','LOGIN_DELETED','REMOVED')),
  password_hash TEXT,
  setup_code_hash TEXT, setup_code_expires INTEGER,
  reset_code_hash TEXT, reset_code_expires INTEGER,
  failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  activated_at INTEGER, password_changed_at INTEGER, created_at INTEGER NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 0, created_by TEXT, removed_at INTEGER, login_deleted_at INTEGER`;
export function openStore(path){
 const db=new DatabaseSync(path);
 db.exec('PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;');
 const cur=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='accounts'").get();
 if(cur&&!cur.sql.includes('REMOVED')){// existing database from an earlier build: rebuild once, keeping every row
  const oldCols=db.prepare('PRAGMA table_info(accounts)').all().map(c=>c.name).join(',');
  db.exec('PRAGMA foreign_keys=OFF;BEGIN;ALTER TABLE accounts RENAME TO accounts_old;CREATE TABLE accounts('+ACCOUNT_COLS+');INSERT INTO accounts('+oldCols+') SELECT '+oldCols+' FROM accounts_old;DROP TABLE accounts_old;COMMIT;PRAGMA foreign_keys=ON;')}
 db.exec(`CREATE TABLE IF NOT EXISTS accounts(${ACCOUNT_COLS});
 CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(user_id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS audit(ts INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT);
 CREATE TABLE IF NOT EXISTS id_history(old_id TEXT NOT NULL COLLATE NOCASE, new_id TEXT NOT NULL COLLATE NOCASE, ts INTEGER NOT NULL, actor TEXT);
 CREATE TABLE IF NOT EXISTS fuel_rates(fuel TEXT PRIMARY KEY, rate REAL NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS rate_history(fuel TEXT NOT NULL, prev REAL NOT NULL, next REAL NOT NULL, by TEXT, ts INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts);`);
 return db}

const audit=(db,actor,action,target)=>db.prepare('INSERT INTO audit VALUES(?,?,?,?)').run(now(),actor,action,target||null);
const get=(db,id)=>db.prepare('SELECT * FROM accounts WHERE user_id=?').get(String(id||'').trim());
const publicUser=a=>({id:a.user_id,name:a.display_name,role:a.role,title:TITLES[a.role],shift:a.role==='EMPLOYEE'?'Morning':'-',active:a.status==='ACTIVE',mustChange:!!a.must_change,phone:'',hash:''});
const tx=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec(e&&e.keep?'COMMIT':'ROLLBACK');throw e}};

function checkLock(a){if(a.locked_until>now())throw new AuthError(429,'Too many failed attempts. Try again in a few minutes.','LOCKED')}
function fail(db,a,msg,code){const n=a.failed_attempts+1;if(n>=MAX_FAILS)db.prepare('UPDATE accounts SET failed_attempts=0,locked_until=? WHERE user_id=?').run(now()+LOCK_MS,a.user_id);else db.prepare('UPDATE accounts SET failed_attempts=? WHERE user_id=?').run(n,a.user_id);const err=new AuthError(401,msg,code);err.keep=true;throw err}// keep: a failed-attempt counter must survive the transaction rollback

function startSession(db,id){const token=randomBytes(32).toString('base64url');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token),id,now()+SESSION_MS);return token}
export const revokeSessions=(db,id,exceptToken)=>db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(id,exceptToken?sha(exceptToken):'');

// ---- provisioning (CLI / owner API) ----
export function createAccount(db,{id,role,name,issueCode=true},actor='SYSTEM'){
 if(!/^[A-Za-z0-9_-]{4,20}$/.test(id||''))throw new AuthError(400,'User ID must be 4-20 letters, digits, - or _.');
 if(!ROLES.includes(role))throw new AuthError(400,'Invalid role.');
 const nm=String(name||'').trim();if(!nm||nm.length>60)throw new AuthError(400,'Name is required (max 60 characters).');
 if(get(db,id))throw new AuthError(409,'That User ID already exists.');
 return tx(db,()=>{db.prepare('INSERT INTO accounts(user_id,role,display_name,status,created_at) VALUES(?,?,?,?,?)').run(id,role,nm,'INVITED',now());
  audit(db,actor,'account created',id);return issueCode?issueSetupCode(db,id,actor):null})}
export function issueSetupCode(db,id,actor='SYSTEM'){
 const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
 if(!['INVITED','PASSWORD_SETUP_REQUIRED'].includes(a.status))throw new AuthError(409,'This account is already activated or disabled. Use a reset code instead.');
 const code=newCode();db.prepare("UPDATE accounts SET status='PASSWORD_SETUP_REQUIRED',setup_code_hash=?,setup_code_expires=?,failed_attempts=0,locked_until=0 WHERE user_id=?").run(sha(normCode(code)),now()+CODE_MS,a.user_id);
 audit(db,actor,'setup code issued',a.user_id);return code}
export function issueResetCode(db,id,actor='SYSTEM'){
 const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
 if(a.status!=='ACTIVE')throw new AuthError(409,'Only an ACTIVE account can be reset. Disabled or not-yet-activated accounts use enable / setup code.');
 const code=newCode();db.prepare('UPDATE accounts SET reset_code_hash=?,reset_code_expires=? WHERE user_id=?').run(sha(normCode(code)),now()+CODE_MS,a.user_id);
 audit(db,actor,'reset code issued',a.user_id);return code}

// ---- initial activation: PASSWORD_SETUP_REQUIRED -> ACTIVE, once, permanently ----
export function activate(db,id,code,password){
 strong(password);
 return tx(db,()=>{const a=get(db,id);
  if(!a)throw new AuthError(401,'Invalid User ID or setup code.');
  if(a.status==='ACTIVE')throw new AuthError(409,'This account is already activated. Sign in with your password.','ALREADY_ACTIVE');
  if(a.status==='DISABLED')throw new AuthError(403,'This account is disabled. Contact the owner.','DISABLED');
  if(a.status!=='PASSWORD_SETUP_REQUIRED'||!a.setup_code_hash)throw new AuthError(403,'No setup code has been issued for this account yet. Ask the owner.','NO_CODE');
  checkLock(a);
  if(a.setup_code_expires<now())throw new AuthError(403,'This setup code has expired. Ask the owner for a new one.','EXPIRED');
  if(!eq(sha(normCode(code)),a.setup_code_hash))fail(db,a,'Invalid User ID or setup code.');
  const r=db.prepare("UPDATE accounts SET status='ACTIVE',password_hash=?,setup_code_hash=NULL,setup_code_expires=NULL,failed_attempts=0,locked_until=0,activated_at=COALESCE(activated_at,?),password_changed_at=? WHERE user_id=? AND status='PASSWORD_SETUP_REQUIRED'").run(hashPw(password),now(),now(),a.user_id);
  if(r.changes!==1)throw new AuthError(409,'Account could not be activated.');
  audit(db,a.user_id,'account activated',a.user_id);
  return {user:publicUser(get(db,a.user_id)),token:startSession(db,a.user_id)}})}

// ---- normal login ----
export function login(db,id,password){
 const a=get(db,id);
 if(!a||typeof password!=='string'){verifyPw('x',DUMMY);throw new AuthError(401,'Invalid User ID or password.')}
 if(a.status==='LOGIN_DELETED'||a.status==='REMOVED'||(!a.password_hash&&a.status==='DISABLED')){verifyPw('x',DUMMY);throw new AuthError(401,'Invalid User ID or password.')}// deleted accounts look exactly like unknown ones
 if(a.status==='INVITED'||a.status==='PASSWORD_SETUP_REQUIRED')throw new AuthError(403,'This account has not been activated yet.','SETUP_REQUIRED');
 checkLock(a);
 if(!verifyPw(password,a.password_hash))fail(db,a,'Invalid User ID or password.');
 if(a.status==='DISABLED')throw new AuthError(403,'This account is disabled. Contact the owner.','DISABLED');
 db.prepare('UPDATE accounts SET failed_attempts=0 WHERE user_id=?').run(a.user_id);audit(db,a.user_id,'login',a.user_id);
 return {user:publicUser(a),token:startSession(db,a.user_id)}}

// Server-side identity + role for every request: status and role are re-read from the database each time.
export function sessionUser(db,token){
 if(!token)return null;db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now());
 const s=db.prepare('SELECT user_id FROM sessions WHERE token_hash=?').get(sha(token));if(!s)return null;
 const a=get(db,s.user_id);if(!a||a.status!=='ACTIVE')return null;return publicUser(a)}
export const logout=(db,token)=>{if(token)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(token))};

export function changePassword(db,user,token,current,next){
 const a=get(db,user.id);checkLock(a);
 if(!verifyPw(current||'',a.password_hash))fail(db,a,'Current password is incorrect.');
 strong(next);if(verifyPw(next,a.password_hash))throw new AuthError(400,'New password must be different from the current one.');
 db.prepare('UPDATE accounts SET password_hash=?,password_changed_at=?,failed_attempts=0,must_change=0 WHERE user_id=?').run(hashPw(next),now(),a.user_id);
 revokeSessions(db,a.user_id,token);audit(db,a.user_id,'password changed',a.user_id)}

// ---- forgot / reset: separate from activation; needs a code issued by the owner (or the server operator) ----
export function resetPassword(db,id,code,password){
 strong(password);
 return tx(db,()=>{const a=get(db,id);
  if(!a||a.status!=='ACTIVE'||!a.reset_code_hash)throw new AuthError(401,'Invalid User ID or reset code.');
  checkLock(a);
  if(a.reset_code_expires<now())throw new AuthError(403,'This reset code has expired. Ask the owner for a new one.','EXPIRED');
  if(!eq(sha(normCode(code)),a.reset_code_hash))fail(db,a,'Invalid User ID or reset code.');
  db.prepare("UPDATE accounts SET password_hash=?,reset_code_hash=NULL,reset_code_expires=NULL,failed_attempts=0,locked_until=0,must_change=0,password_changed_at=? WHERE user_id=?").run(hashPw(password),now(),a.user_id);
  revokeSessions(db,a.user_id);audit(db,a.user_id,'password reset',a.user_id);return {ok:true}})}

// ---- owner administration ----
export function setDisabled(db,actor,id,disabled){
 const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
 if(a.user_id.toLowerCase()===actor.id.toLowerCase())throw new AuthError(400,'You cannot disable your own account.');
 if(disabled){if(['LOGIN_DELETED','REMOVED'].includes(a.status))throw new AuthError(409,'This account has been deleted.');db.prepare("UPDATE accounts SET status='DISABLED' WHERE user_id=?").run(a.user_id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id)}
 else{if(a.status!=='DISABLED')return;const next=a.password_hash?'ACTIVE':'INVITED';db.prepare('UPDATE accounts SET status=? WHERE user_id=?').run(next,a.user_id)}
 audit(db,actor.id,disabled?'account disabled':'account enabled',a.user_id)}
export const listAccounts=db=>db.prepare('SELECT user_id,role,display_name,status,activated_at,created_at,must_change,removed_at,login_deleted_at FROM accounts ORDER BY created_at,user_id').all();

// ---- bulk password reset: clears ONLY credentials; never deletes or edits an account's identity ----
// Every non-disabled account goes back to PASSWORD_SETUP_REQUIRED with its own fresh one-time code.
// DISABLED accounts stay DISABLED (password cleared, no code) until the owner enables them and issues a code.
export function resetAllPasswords(db,{ids=null,actor='SYSTEM'}={}){
 return tx(db,()=>{
  const all=db.prepare('SELECT user_id,status FROM accounts ORDER BY created_at,user_id').all();
  const want=ids?new Set(ids.map(x=>x.toLowerCase())):null;
  if(want){for(const w of want)if(!all.some(a=>a.user_id.toLowerCase()===w))throw new AuthError(404,'Unknown account: '+w)}
  const rows=all.filter(a=>!want||want.has(a.user_id.toLowerCase())),out={codes:[],disabled:[]};
  for(const a of rows){
   db.prepare("UPDATE accounts SET status=CASE WHEN status='DISABLED' THEN 'DISABLED' ELSE 'INVITED' END,password_hash=NULL,reset_code_hash=NULL,reset_code_expires=NULL,setup_code_hash=NULL,setup_code_expires=NULL,failed_attempts=0,locked_until=0,password_changed_at=NULL WHERE user_id=?").run(a.user_id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id);
   if(a.status==='DISABLED'){out.disabled.push(a.user_id);continue}
   out.codes.push([a.user_id,issueSetupCode(db,a.user_id,actor)])}
  audit(db,actor,'bulk password reset ('+rows.length+' accounts)',null);return out})}

// Consistent copy of the database taken before a bulk reset.
export function backupTo(db,file){if(/['\0]/.test(file))throw new Error('Unsafe backup path.');db.exec(`VACUUM INTO '${file}'`)}

// Create central accounts for people who exist only in the old browser roster. Existing accounts are never touched.
export function importAccounts(db,list,actor='SYSTEM',{allowOwner=false}={}){
 if(!Array.isArray(list)||list.length>200)throw new AuthError(400,'Provide a list of up to 200 accounts.');
 const created=[],skipped=[],invalid=[];
 for(const x of list){
  const id=String(x?.id||'').trim(),role=x?.role,name=String(x?.name||'').trim();
  if(!allowOwner&&role==='OWNER'){invalid.push(id||'?');continue}
  try{created.push({id,code:createAccount(db,{id,role,name},actor)})}catch(e){if(!(e instanceof AuthError))throw e;(e.status===409?skipped:invalid).push(id||'?')}}
 return {created,skipped,invalid}}


// ================= Phase 3: dynamic accounts, temp passwords, Change User ID, deletion, audit =================
const TEMP_SETS=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789'];
export function newTempPassword(){const all=TEMP_SETS.join('');const p=TEMP_SETS.map(x=>x[randomInt(x.length)]);while(p.length<14)p.push(all[randomInt(all.length)]);for(let i=p.length-1;i>0;i--){const j=randomInt(i+1);[p[i],p[j]]=[p[j],p[i]]}return p.join('')}
const ID_RE=/^[A-Za-z0-9_-]{4,20}$/;
const everUsed=(db,id)=>!!get(db,id)||!!db.prepare('SELECT 1 FROM id_history WHERE old_id=?').get(id);
// Next free EMP### number. Never reuses an ID, including IDs that were deleted or renamed away.
export function nextEmployeeId(db){
 let max=0;const rx=/^EMP(\d+)$/i;
 for(const r of [...db.prepare('SELECT user_id FROM accounts').all().map(x=>x.user_id),...db.prepare('SELECT old_id,new_id FROM id_history').all().flatMap(x=>[x.old_id,x.new_id])]){const m=rx.exec(r);if(m)max=Math.max(max,+m[1])}
 return 'EMP'+String(max+1).padStart(3,'0')}
// Creates an ACTIVE account with a temporary password the person MUST change at first login. Returns the password once; only its hash is stored.
export function createWithTempPassword(db,{id,role='EMPLOYEE',name},actor='SYSTEM'){
 if(!ROLES.includes(role))throw new AuthError(400,'Invalid role.');
 if(role==='OWNER'&&actor!=='SYSTEM')throw new AuthError(403,'Owner accounts cannot be created from the panel.');
 const nm=String(name||'').trim();if(!nm||nm.length>60)throw new AuthError(400,'Name is required (max 60 characters).');
 return tx(db,()=>{
  const uid=id?String(id).trim():(role==='EMPLOYEE'?nextEmployeeId(db):null);
  if(!uid)throw new AuthError(400,'User ID is required for this role.');
  if(!ID_RE.test(uid))throw new AuthError(400,'User ID must be 4-20 letters, digits, - or _.');
  if(everUsed(db,uid))throw new AuthError(409,'That User ID already exists or was used before.');
  const pw=newTempPassword();
  db.prepare("INSERT INTO accounts(user_id,role,display_name,status,password_hash,must_change,password_changed_at,created_at,created_by) VALUES(?,?,?,'ACTIVE',?,1,NULL,?,?)").run(uid,role,nm,hashPw(pw),now(),actor);
  audit(db,actor,'account created ('+role+')',uid);return {id:uid,role,name:nm,tempPassword:pw}})}
// Owner reset: new temporary password, forced change at next login, every old session and credential dead immediately.
export function resetToTempPassword(db,actor,id){
 return tx(db,()=>{const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
  if(a.status==='REMOVED')throw new AuthError(409,'This account was removed and cannot be reset.');
  if(a.user_id.toLowerCase()===actor.id.toLowerCase())throw new AuthError(400,'Change your own password from Change Password.');
  const pw=newTempPassword();const next=a.status==='DISABLED'?'DISABLED':'ACTIVE';
  db.prepare("UPDATE accounts SET password_hash=?,status=?,must_change=1,password_changed_at=NULL,reset_code_hash=NULL,reset_code_expires=NULL,setup_code_hash=NULL,setup_code_expires=NULL,failed_attempts=0,locked_until=0,login_deleted_at=NULL WHERE user_id=?").run(hashPw(pw),next,a.user_id);
  revokeSessions(db,a.user_id);audit(db,actor.id,a.status==='LOGIN_DELETED'?'login restored with temporary password':'password reset (temporary password, change forced)',a.user_id);
  return {id:a.user_id,tempPassword:pw,disabled:next==='DISABLED'}})}
export function revokeAllSessions(db,actor,id){const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');const n=db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id).changes;audit(db,actor.id,'sessions revoked ('+n+')',a.user_id);return n}
// Change User ID: the account keeps its role, password, status and history; the old ID can never be reused.
export function changeUserId(db,actor,oldId,newId){
 const nid=String(newId||'').trim();if(!ID_RE.test(nid))throw new AuthError(400,'New User ID must be 4-20 letters, digits, - or _.');
 return tx(db,()=>{const a=get(db,oldId);if(!a)throw new AuthError(404,'Account not found.');
  if(a.user_id.toLowerCase()===actor.id.toLowerCase())throw new AuthError(400,'You cannot change your own User ID.');
  if(a.status==='REMOVED')throw new AuthError(409,'A removed account cannot be renamed.');
  if(a.user_id===nid)throw new AuthError(400,'The new User ID is the same as the current one.');
  if(everUsed(db,nid))throw new AuthError(409,'That User ID already exists or was used before.');
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id);// old sessions end; the person signs in again with the new ID
  db.prepare('UPDATE accounts SET user_id=? WHERE user_id=?').run(nid,a.user_id);
  db.prepare('INSERT INTO id_history VALUES(?,?,?,?)').run(a.user_id,nid,now(),actor.id);
  audit(db,actor.id,'user id changed '+a.user_id+' -> '+nid,nid);return {oldId:a.user_id,newId:nid}})}
// DELETE OPTION 1: remove the login only. Profile, dashboard listing and every business record stay.
export function deleteLogin(db,actor,id){
 return tx(db,()=>{const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
  if(a.user_id.toLowerCase()===actor.id.toLowerCase())throw new AuthError(400,'You cannot delete your own account.');
  if(a.role==='OWNER')throw new AuthError(403,'The owner account cannot be deleted.');
  if(['LOGIN_DELETED','REMOVED'].includes(a.status))throw new AuthError(409,'This account is already deleted.');
  db.prepare("UPDATE accounts SET status='LOGIN_DELETED',password_hash=NULL,setup_code_hash=NULL,setup_code_expires=NULL,reset_code_hash=NULL,reset_code_expires=NULL,must_change=0,login_deleted_at=? WHERE user_id=?").run(now(),a.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id);audit(db,actor.id,'DELETE OPTION 1: user id & password (login removed, profile and records kept)',a.user_id);return {id:a.user_id}})}
// DELETE OPTION 2: login AND dashboard access. Leaves the active listings; the row stays so history, audit and the ID reservation survive.
export function deleteLoginAndAccess(db,actor,id){
 return tx(db,()=>{const a=get(db,id);if(!a)throw new AuthError(404,'Account not found.');
  if(a.user_id.toLowerCase()===actor.id.toLowerCase())throw new AuthError(400,'You cannot delete your own account.');
  if(a.role==='OWNER')throw new AuthError(403,'The owner account cannot be deleted.');
  if(a.status==='REMOVED')throw new AuthError(409,'This account is already removed.');
  db.prepare("UPDATE accounts SET status='REMOVED',password_hash=NULL,setup_code_hash=NULL,setup_code_expires=NULL,reset_code_hash=NULL,reset_code_expires=NULL,must_change=0,removed_at=? WHERE user_id=?").run(now(),a.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user_id);audit(db,actor.id,'DELETE OPTION 2: user id, password & dashboard access (removed from active listings, records kept)',a.user_id);return {id:a.user_id}})}
export function accountAudit(db,limit=200){
 const n=Math.min(Math.max(+limit||200,1),500);
 return db.prepare('SELECT ts,actor,action,target FROM audit ORDER BY ts DESC,rowid DESC LIMIT ?').all(n)}
// Provision the initial accounts with temp passwords. Existing accounts are never touched.
export function provisionInitial(db,list=INITIAL_ACCOUNTS){const created=[],existing=[];for(const f of list){try{created.push(createWithTempPassword(db,f,'SYSTEM'))}catch(e){if(e.status!==409)throw e;existing.push(f.id)}}return {created,existing}}


// ---- Fuel rates: ONE central copy, so every account on every device sees the rate the owner set ----
export function listRates(db){
 const rates={};for(const r of db.prepare('SELECT fuel,rate FROM fuel_rates').all())rates[r.fuel]=r.rate;
 const history=db.prepare('SELECT fuel,prev,next,by,ts FROM rate_history ORDER BY ts DESC,rowid DESC LIMIT 200').all().map(h=>({fuel:h.fuel,prev:h.prev,next:h.next,by:h.by,ts:new Date(h.ts).toISOString(),effective:new Date(h.ts).toISOString()}));
 return{rates,history}}
export function saveRate(db,owner,fuel,rate){
 fuel=String(fuel||'').trim();rate=Number(rate);
 if(!fuel||fuel.length>40)throw new AuthError(400,'Enter a fuel name.');
 if(!Number.isFinite(rate)||!(rate>0&&rate<1000))throw new AuthError(400,'Enter a valid rate between 0 and 1000.');
 rate=Math.round(rate*100)/100;
 return tx(db,()=>{const cur=db.prepare('SELECT rate FROM fuel_rates WHERE fuel=?').get(fuel),prev=cur?cur.rate:0,t=now();
  if(cur&&cur.rate===rate)return listRates(db);// unchanged: nothing to record
  db.prepare('INSERT INTO fuel_rates(fuel,rate,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(fuel) DO UPDATE SET rate=excluded.rate,updated_by=excluded.updated_by,updated_at=excluded.updated_at').run(fuel,rate,owner.id,t);
  db.prepare('INSERT INTO rate_history VALUES(?,?,?,?,?)').run(fuel,prev,rate,owner.id,t);
  audit(db,owner.id,'RATE_SET '+fuel+' '+prev+'->'+rate,fuel);return listRates(db)})}
