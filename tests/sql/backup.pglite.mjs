// Backup & Recovery end to end: real migrations (PGlite) + real Edge Functions + the real ZIP code. Run: npm run test:backup
import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {database} from './supabase-stub.mjs';import {loadFunctions,token,PASSWORD} from './edge-runtime.mjs';import {seed,ID} from './seed.mjs';
import {buildBackup,verifyBackup,unzip,zip} from '../../src/backup.js';
let pass=0;const ok=(n,c,x='')=>{assert.ok(c,n+' '+x);console.log('PASS',n);pass++};
const db=await database();await seed(db);const call=await loadFunctions(db,['data-backup','data-erase']);
const A=token(ID.admin),B=(tok,body)=>call('data-backup',tok,body),E=(tok,body)=>call('data-erase',tok,body);
const TABLES=(await db.query('select bp_backup_tables() t')).rows[0].t;
const snap=async()=>Object.fromEntries(await Promise.all(TABLES.map(async t=>[t,(await db.query(`select to_jsonb(x)::text j from ${t} x order by 1`)).rows.map(r=>r.j)])));
// values, not formatting: a number inside a JSON column may come back as 100.5 instead of 100.50
const values=rows=>JSON.stringify(rows.map(x=>JSON.stringify(JSON.parse(x))).sort());
const count=async t=>+(await db.query(`select count(*) n from ${t}`)).rows[0].n;
for(const t of TABLES)ok('seeded '+t,(await count(t))>0);

// ---------- authorization
let r=await B(token(ID.admin2),{action:'status'});ok('unauthorized admin is told so',r.status===200&&r.allowed===false);
for(const action of ['create','list','get','verify','preview','restore','check-file']){r=await B(token(ID.admin2),{action});ok('unauthorized admin refused: '+action,r.status===403)}
r=await B(token(ID.emp,{aal:'aal1'}),{action:'create'});ok('employee refused',r.status===403);
r=await B(token(ID.admin,{aal:'aal1'}),{action:'create'});ok('admin without two-step verification refused',r.status===403&&r.code==='MFA_REQUIRED');
r=await B('h.x.forged',{action:'create'});ok('forged token refused',r.status===401);

// ---------- create, history, integrity, download, file check
r=await B(A,{action:'create'});ok('backup created and verified',r.status===200&&r.check.ok,JSON.stringify(r));const manual=r.backupId;
let list=(await B(A,{action:'list'})).backups;ok('history shows date, author, records, status',list.length===1&&list[0].createdBy==='ADM001'&&list[0].integrity==='OK'&&list[0].total>20&&!!list[0].createdAt&&list[0].downloadedAt===null);
const got=await B(A,{action:'get',backupId:manual});const zipBytes=buildBackup(got);ok('downloaded ZIP passes read-back verification',verifyBackup(zipBytes,got)>0);
const dataJson=unzip(zipBytes).get('data.json');
await B(A,{action:'downloaded',backupId:manual});ok('download recorded in history',!!(await B(A,{action:'list'})).backups[0].downloadedAt);
r=await B(A,{action:'check-file',data:dataJson});ok('downloaded file is recognised',r.status===200&&r.id===manual);
r=await B(A,{action:'check-file',data:dataJson.replace('100.5','900.5')});ok('edited file is rejected',r.status===400&&r.code==='UNKNOWN_FILE');
r=await B(A,{action:'preview',data:dataJson.replace('100.5','900.5')});ok('edited file cannot be previewed or restored',r.code==='UNKNOWN_FILE');

// ---------- erase (existing flow) then restore
const before=await snap();
r=await E(A,{action:'export'});ok('erase export is also stored in history',r.status===200&&r.stored===true);const job=r.jobId;
await E(A,{action:'downloaded',jobId:job,sha256:'x'});r=await E(A,{action:'execute',jobId:job,phrase:'ERASE ALL DATA',password:PASSWORD});ok('erase executed',r.status===200,JSON.stringify(r));
ok('business data is gone',(await count('transactions'))===0&&(await count('expenses'))===0&&(await count('attendance'))===0);
ok('backup history survives the erase',(await count('data_backups'))===2);
list=(await B(A,{action:'list'})).backups;const pre=list.find(x=>x.kind==='PRE_ERASE');ok('history marks the erase',!!pre.erasedAt&&!!pre.downloadedAt);
const erased=await snap();
r=await B(A,{action:'preview',backupId:pre.id});ok('preview lists what will be added',r.status===200&&r.plan.transactions.restored===5&&r.plan.expenses.restored===1,JSON.stringify(r));
ok('preview changes nothing',JSON.stringify(await snap())===JSON.stringify(erased));const rid=r.restoreId;
const req={action:'restore',restoreId:rid,phrase:'RESTORE DATA',password:PASSWORD};
r=await B(token(ID.admin,{aal:'aal1'}),req);ok('restore refused without MFA',r.status===403&&r.code==='MFA_REQUIRED');
r=await B(token(ID.admin,{totpAge:3600}),req);ok('restore refused with an old authenticator code',r.code==='MFA_STALE');
r=await B(token(ID.admin,{totpAge:null}),req);ok('restore refused when no authenticator code was entered',r.code==='MFA_STALE');
r=await B(A,{...req,password:'nope'});ok('restore refused with wrong password',r.code==='WRONG_PASSWORD');
r=await B(A,{...req,phrase:'restore'});ok('restore refused with wrong phrase',r.status===400&&/RESTORE DATA/.test(r.error));
r=await B(token(ID.admin2),req);ok('restore refused for unauthorized admin',r.status===403);
r=await B(A,{...req,restoreId:ID.emp});ok('restore refused without a preview',r.status===400&&/Preview/.test(r.error));
ok('nothing changed by any refused attempt',JSON.stringify(await snap())===JSON.stringify(erased));
r=await B(A,req);ok('restore succeeds',r.status===200,JSON.stringify(r));const res=r.result;
ok('nothing blocked',Object.values(res).every(x=>x.blocked===0),JSON.stringify(res));
const after=await snap();
for(const t of TABLES.filter(t=>t!=='audit_log'))ok('identical after restore: '+t,values(after[t])===values(before[t]),`${after[t].length}/${before[t].length}`);
{const have=new Set(after.audit_log.map(x=>JSON.stringify(JSON.parse(x))));ok('audit log: every original entry is back',before.audit_log.every(x=>have.has(JSON.stringify(JSON.parse(x)))))}
r=await B(A,req);ok('repeating the request adds nothing',r.status===200&&JSON.stringify(await snap())===JSON.stringify(after));
r=await B(A,{action:'restore-status',restoreId:rid});ok('status can be asked after a lost connection',r.status==='DONE'||!!r.result);
ok('history records the restore',!!(await B(A,{action:'list'})).backups.find(x=>x.id===pre.id).restoredAt);
ok('security log has the restore',(await db.query("select 1 from security_events where event='business_data_restored' and severity='critical'")).rows.length===1);
r=await B(A,{action:'preview',backupId:pre.id});ok('second preview finds nothing to add',Object.values(r.plan).every(x=>x.restored===0));
r=await db.query(`insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method) values(gen_random_uuid(),'${ID.emp}','PET',1,'litres',1,1,1,'v1','Cash') returning txn_no`);
ok('new sales get fresh numbers after restore',r.rows[0].txn_no>5);
const txRows=await count('transactions');

// ---------- restore from a downloaded file; counters restart (as after a rebuild of the tables)
await db.exec('truncate fuel_deliveries,tank_dips,expenses restart identity');
r=await B(A,req);ok('password attempts are rate limited',r.status===429,JSON.stringify(r).slice(0,100));await db.exec('delete from auth_attempts');
r=await B(A,{action:'preview',data:dataJson});ok('preview from file',r.status===200&&r.plan.expenses.restored===1,JSON.stringify(r));
const fr=r.restoreId;
r=await B(A,{...req,restoreId:fr});ok('file preview cannot be executed without the file',r.status===400);
r=await B(A,{...req,restoreId:fr,data:(await (async()=>{const g=await B(A,{action:'get',backupId:pre.id});return JSON.stringify({generatedAt:g.generatedAt,records:g.records,reference:g.reference})})())});
ok('a different file than previewed is refused',r.status===400&&/previewed/.test(r.error),r.error);
r=await B(A,{...req,restoreId:fr,data:dataJson});ok('restore from file succeeds',r.status===200&&r.result.expenses.restored===1&&(await count('transactions'))===txRows);
await db.exec(`insert into expenses(title,category,amount,expense_date,created_by) values('new','Misc',1,'2026-12-01','${ID.owner}')`);ok('counter moved past restored ids',(await count('expenses'))===2);

// ---------- conflicts: current records win, dependants of a missing record are reported, prices never change
await db.exec('delete from auth_attempts; truncate attendance_breaks,attendance_audit,attendance');
await db.exec(`insert into attendance(employee_id,work_date,clock_in,clock_out) values('${ID.emp}','2026-10-01','11:11','')`);
r=await B(A,{action:'preview',backupId:pre.id});ok('conflict preview',r.plan.attendance.restored===1&&r.plan.attendance.kept===1&&r.plan.attendance_breaks.restored===1&&r.plan.attendance_breaks.blocked===1,JSON.stringify(r.plan));
r=await B(A,{...req,restoreId:r.restoreId});ok('partial restore succeeds',r.status===200&&(await count('attendance'))===2);
ok('current record was not overwritten',(await db.query("select clock_in from attendance where work_date='2026-10-01'")).rows[0].clock_in==='11:11');
await db.exec("truncate fuel_rates; insert into fuel_rates(id,fuel_code,rate,effective_from) values(900,'PET',80,'2024-01-01')");
const price=async()=>(await db.query("select rate from fuel_rates where fuel_code='PET' and effective_from<=now() order by effective_from desc,id desc limit 1")).rows[0].rate;
r=await B(A,{action:'preview',backupId:pre.id});ok('newer rates are held back',r.plan.fuel_rates.restored===0&&r.plan.fuel_rates.kept===3,JSON.stringify(r.plan.fuel_rates));ok('price unchanged',+(await price())===80);

// ---------- expiry, damage, protection
await db.exec('delete from auth_attempts; truncate expenses');r=await B(A,{action:'preview',backupId:manual});await db.exec(`update data_restores set created_at=now()-interval '16 minutes' where id='${r.restoreId}'`);
r=await B(A,{...req,restoreId:r.restoreId});ok('expired preview refused',/expired/.test(r.error));
await assert.rejects(db.exec('delete from data_backups'),/append-only/);ok('history cannot be deleted',true);
await assert.rejects(db.exec(`update data_backups set payload='{}'`),/cannot be changed/);ok('stored content cannot be rewritten',true);
await db.exec(`alter table data_backups disable trigger data_backups_guard; update data_backups set payload=jsonb_set(payload,'{records,expenses}','[]') where id='${manual}'; alter table data_backups enable trigger data_backups_guard`);
r=await B(A,{action:'verify',backupId:manual});ok('damage is detected',r.ok===false&&r.problems.length>=2,JSON.stringify(r));
ok('history shows failed status',(await B(A,{action:'list'})).backups.find(x=>x.id===manual).integrity==='FAILED');
r=await B(A,{action:'get',backupId:manual});ok('damaged copy cannot be downloaded',r.status===409);
r=await B(A,{action:'preview',backupId:manual});ok('damaged copy cannot be restored',r.status===400&&/integrity/.test(r.error));
for(const role of ['anon','authenticated'])for(const f of ['bp_restore_execute(uuid,uuid,text,uuid,jsonb)','bp_backup_get(uuid,uuid)','bp_backup_store(uuid,text,jsonb,text,uuid)','bp_restore_apply(jsonb)'])
 ok(role+' cannot call '+f,(await db.query(`select has_function_privilege('${role}','public.${f}','execute') x`)).rows[0].x===false);
ok('the raw restore routine is closed to service_role too',(await db.query("select has_function_privilege('service_role','public.bp_restore_apply(jsonb)','execute') x")).rows[0].x===false);
// as the real service_role (not the database owner), the public entry points still work
await db.exec('set role service_role');r=await B(A,{action:'list'});const p2=await B(A,{action:'preview',backupId:pre.id});await db.exec('reset role');
ok('works when the database sees service_role',r.status===200&&p2.status===200,JSON.stringify(p2));

// ---------- re-running the migration, and volume
const fs=await import('node:fs');await db.exec(fs.readFileSync(new URL('../../supabase/migrations/0023_backup_recovery.sql',import.meta.url),'utf8'));ok('migration is safe to re-run',(await count('data_backups'))===2);
await db.exec(`insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method) select gen_random_uuid(),'${ID.emp}','PET',100,'litres',1,1,100,'v1','Cash' from generate_series(1,20000)`);
await db.exec('delete from auth_attempts');let t0=Date.now();r=await B(A,{action:'create'});const big=r.backupId;const n=await count('transactions');await db.exec('truncate transaction_edits,corrections,transactions');
let p3=await B(A,{action:'preview',backupId:big});r=await B(A,{...req,restoreId:p3.restoreId});ok(`20,000 sales backed up and restored (${Date.now()-t0} ms)`,r.status===200&&(await count('transactions'))===n,JSON.stringify(r).slice(0,300));
console.log(`\nALL ${pass} BACKUP & RECOVERY CHECKS PASSED`);
