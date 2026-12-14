// Runs supabase/migrations/0020_admin_overview.sql on a real Postgres engine (PGlite, WASM) against a stub of the tables it reads and checks every figure/permission rule.
// Not part of 'npm test' (needs: npm i --no-save @electric-sql/pglite). Run: node tests/sql/overview.pglite.mjs. Writes fixtures to /tmp/overview-fixtures.json (copy to tests/ui/overview/fixtures.json to refresh the UI tests).
import {PGlite} from '@electric-sql/pglite';import fs from 'fs';import assert from 'node:assert/strict';
const db=new PGlite();let pass=0;const ok=(n,c)=>{assert.ok(c,n);console.log('PASS',n);pass++};
await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),updated_at timestamptz default now(),user_agent text,not_after timestamptz);
create table profiles(id uuid primary key default gen_random_uuid(),user_code text,full_name text,role text,status text,created_at timestamptz default now());
create table security_events(id bigserial primary key,event text,severity text default 'info',user_code text,created_at timestamptz default now());
create table account_audit(id bigserial primary key,actor_code text,action text,target_code text,created_at timestamptz default now());
create table password_recovery_requests(id uuid primary key default gen_random_uuid(),profile_id uuid,status text default 'PENDING',requested_at timestamptz default now());
create function has_permission(k text) returns boolean language sql stable as $$ select coalesce(current_setting('t.perms',true),'') like '%'||k||'%' $$;
create function bp_is_aal2() returns boolean language sql stable as $$ select coalesce(current_setting('t.aal',true),'aal1')='aal2' $$;`);
const sql=fs.readFileSync(new URL('../../supabase/migrations/0020_admin_overview.sql',import.meta.url),'utf8');
await db.exec(sql);ok('migration 0020 applies cleanly',true);
await db.exec(sql);ok('migration is re-runnable (idempotent)',true);
// real data
await db.exec(`insert into profiles(user_code,full_name,role,status,created_at) values
('OWN1','Owner','OWNER','ACTIVE',now()-interval '30 days'),('ADM1','Admin','ADMIN','ACTIVE',now()-interval '20 days'),('EMP1','E1','EMPLOYEE','ACTIVE',now()-interval '1 day'),('EMP2','E2','EMPLOYEE','DISABLED',now()-interval '40 days'),('EMP3','E3','EMPLOYEE','PENDING_SETUP',now()),('MGR1','M','MANAGER','REMOVED',now()-interval '50 days'),('ACC1','A','ACCOUNTANT','LOGIN_DELETED',now()-interval '60 days');
insert into security_events(event,severity,user_code,created_at) values('login_success','info','EMP1',now()),('login_success','info','ADM1',now()-interval '2 hours'),('login_failed','warn','EMP2',now()),('login_throttled','warn','EMP2',now()),('account_deleted','critical','ADM1',now()-interval '3 days'),('login_success','info','OWN1',now()-interval '2 days'),('login_failed','warn','X',now()-interval '10 days');
insert into account_audit(actor_code,action,target_code,created_at) values('ADM1','account created','EMP1',now()),('ADM1','deactivated','EMP2',now()-interval '1 day'),('ADM1','edited','EMP1',now()-interval '40 days');
insert into password_recovery_requests(profile_id,status,requested_at) select id,'PENDING',now()-interval '5 hours' from profiles where user_code='EMP1';
insert into password_recovery_requests(profile_id,status) select id,'APPROVED' from profiles where user_code='EMP3';
insert into auth.sessions(user_id,not_after) select id,null from profiles where user_code='ADM1';
insert into auth.sessions(user_id,not_after) select id,now()+interval '1 day' from profiles where user_code='EMP1';
insert into auth.sessions(user_id,not_after) select id,now()-interval '1 hour' from profiles where user_code='EMP1';`);
const as=async(perms,aal,q)=>{await db.exec(`select set_config('t.perms','${perms}',false),set_config('t.aal','${aal}',false)`);return (await db.query(q)).rows};
const st=async(p,a='aal2')=>(await as(p,a,'select admin_overview_stats() s'))[0].s;
const all='platform.accounts platform.security platform.recovery';
let s=await st(all);
ok('total users = 7 (all profiles)',s.accounts.total===7);ok('active users = 3',s.accounts.active===3);ok('disabled = 1',s.accounts.disabled===1);
ok('pending setup = 1, removed/deleted = 2',s.accounts.pendingSetup===1&&s.accounts.removed===2);
ok('new accounts 7d = 2',s.accounts.created7d===2);ok('active by role',s.accounts.byRole.EMPLOYEE===1&&s.accounts.byRole.OWNER===1&&s.accounts.byRole.ADMIN===1);
ok('pending approvals = 1 (APPROVED not counted)',s.approvals.pending===1&&!!s.approvals.oldestAt);
ok('valid sessions = 2 (expired excluded)',s.security.validSessions===2);
ok('logins24h = 2',s.security.logins24h===2);ok('failed24h = 2 (failed + throttled)',s.security.failed24h===2);
ok('alerts7d = 3 (3 warn/critical in 7d)',s.security.alerts7d===3);ok('critical7d = 1',s.security.critical7d===1);ok('active admins/owners',s.security.admins===1&&s.security.owners===1);ok('lastEventAt present',!!s.security.lastEventAt);
// permission gating
s=await st('platform.recovery');ok('recovery-only admin: only approvals section',!s.accounts&&!s.security&&s.approvals.pending===1);
s=await st('platform.accounts');ok('accounts-only: no security/approvals leak',s.accounts&&!s.security&&!s.approvals);
for(const [p,a,n] of [['', 'aal2','no permission'],[all,'aal1','no MFA (aal1)']]){let e;try{await st(p,a)}catch(x){e=x}ok('denied: '+n,e&&/Permission denied/.test(e.message))}
let e;try{await as(all,'aal1','select admin_overview_activity(7)')}catch(x){e=x}ok('activity denied without aal2',!!e);
// activity
let a=(await as(all,'aal2','select admin_overview_activity(7) a'))[0].a;
ok('7 daily buckets, oldest first',a.length===7&&a[0].day<a[6].day);
const sumk=k=>a.reduce((t,d)=>t+d[k],0);
ok('sign-ins sum = 3 within 7d',sumk('logins')===3);ok('failed sum = 2',sumk('failed')===2);ok('alerts sum = 3',sumk('alerts')===3);ok('admin actions sum = 2',sumk('adminActions')===2);ok('new accounts sum = 2',sumk('newAccounts')===2);
a=(await as('platform.security','aal2','select admin_overview_activity(7) a'))[0].a;ok('security-only: no admin-action/account series',!('adminActions' in a[0])&&!('newAccounts' in a[0])&&'logins' in a[0]);
a=(await as(all,'aal2','select admin_overview_activity(999) a'))[0].a;ok('days clamped to 31',a.length===31);
a=(await as(all,'aal2','select admin_overview_activity(null) a'))[0].a;ok('null days defaults to 7',a.length===7);
// sessions + summary
let r=await as('platform.security','aal2','select * from admin_list_sessions()');ok('session list excludes expired = 2 rows',r.length===2);
s=(await as('platform.security','aal2','select admin_security_summary() s'))[0].s;ok('security summary sessions = 2 and keys intact',s.activeSessions===2&&['logins24h','failed24h','disabledAccounts','deletedAccounts','pendingSetup','pendingRecovery','critical7d','admins','owners'].every(k=>k in s));
const dump={};const q1=async(p,a,sqlq)=>(await as(p,a,sqlq))[0].s;
dump.statsAll=await st(all);dump.statsRecovery=await st('platform.recovery');dump.statsSecurity=await st('platform.security');
dump.activityAll=(await as(all,'aal2','select admin_overview_activity(7) a'))[0].a;dump.activitySecurity=(await as('platform.security','aal2','select admin_overview_activity(7) a'))[0].a;
dump.tables={security_events:(await db.query('select * from security_events order by id')).rows,account_audit:(await db.query('select * from account_audit order by id')).rows,
 password_recovery_requests:(await db.query("select r.id,r.status,r.requested_at,r.profile_id,p.user_code as user_code_entered,'FORGOT' as request_type,json_build_object('full_name',p.full_name,'role',p.role) as profiles from password_recovery_requests r join profiles p on p.id=r.profile_id")).rows};
// live update: change data, stats change
await db.exec(`update profiles set status='DISABLED' where user_code='EMP1'; insert into profiles(user_code,full_name,role,status) values('NEW1','N','EMPLOYEE','ACTIVE'); update password_recovery_requests set status='COMPLETED' where status='PENDING'`);
s=await st(all);ok('after changes: total 8, active 3, disabled 2, pending 0',s.accounts.total===8&&s.accounts.active===3&&s.accounts.disabled===2&&s.approvals.pending===0&&s.approvals.oldestAt===null);
dump.statsAfter=s;fs.writeFileSync('/tmp/overview-fixtures.json',JSON.stringify(dump));console.log('\nALL',pass,'SQL CHECKS PASSED');
