import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {mins,breakMins,workedMins,workedLabel,cancelOptions,QUICK_CANCEL_MIN} from '../src/attendance.js';
const rd=p=>readFileSync(p,'utf8');const sql=rd('supabase/migrations/0010_attendance_cancel.sql');
const now=Date.parse('2026-12-10T10:00:00Z'),ago=m=>new Date(now-m*60000).toISOString();
test('working hours: normal day, breaks, overnight shift, unfinished break',()=>{
 assert.equal(workedMins({in:'09:00',out:'17:30'}),510);
 assert.equal(workedMins({in:'09:00',out:'17:00',breaks:[{s:'12:00',e:'12:30'},{s:'15:00',e:'15:10'}]}),440);
 assert.equal(workedMins({in:'22:00',out:'06:00'}),480);                       // night shift crosses midnight (was -960 before)
 assert.equal(workedMins({in:'22:00',out:'06:00',breaks:[{s:'23:50',e:'00:20'}]}),450);
 assert.equal(workedMins({in:'09:00',out:'10:00',breaks:[{s:'09:30',e:''}]}),60);   // running break is not subtracted
 assert.equal(workedMins({in:'09:00',out:''}),null);assert.equal(workedLabel({in:'09:00',out:''}),'-');assert.equal(workedLabel({in:'09:00',out:'10:30'}),'1.50 h');
 assert.equal(breakMins({breaks:[]}),0);assert.equal(mins('10:00','10:00'),0)});
test('cancel options: quick window for employees, no window for reviewers',()=>{
 assert.equal(QUICK_CANCEL_MIN,10);
 const inOnly={in:'09:00',out:'',inAt:ago(3)};
 assert.deepEqual([cancelOptions(inOnly,now).cancelIn,cancelOptions(inOnly,now).cancelOut],[true,false]);
 const outDone={in:'09:00',out:'09:05',inAt:ago(8),outAt:ago(2)};
 assert.deepEqual([cancelOptions(outDone,now).cancelIn,cancelOptions(outDone,now).cancelOut],[false,true]);
 const old={in:'09:00',out:'',inAt:ago(30)};
 assert.equal(cancelOptions(old,now).cancelIn,false);assert.equal(cancelOptions(old,now,true).cancelIn,true);          // reviewer
 const legacy={in:'09:00',out:''};assert.equal(cancelOptions(legacy,now).cancelIn,false);                                 // no timestamp -> request flow
 const withBreak={in:'09:00',out:'',inAt:ago(1),breaks:[{s:'09:01',e:''}]};assert.equal(cancelOptions(withBreak,now,true).cancelIn,false);
 assert.equal(cancelOptions({in:'',out:'',status:'Leave'},now,true).cancelIn,false);assert.equal(cancelOptions(undefined,now).cancelOut,false)});
test('migration: attendance rows/history can never be deleted, audit is append-only, RLS on, no client writes',()=>{
 assert.match(sql,/attendance_no_delete before delete on public\.attendance[^;]*block_mutation/);assert.match(sql,/attendance_breaks_no_delete before delete/);
 assert.match(sql,/attendance_audit_immutable before update or delete[^;]*block_mutation/);assert.match(sql,/alter table public\.attendance_audit enable row level security/);
 assert.ok(!/grant (insert|update|delete)[^;]*to authenticated/i.test(sql));assert.ok(!/delete from public\.attendance|delete from attendance/i.test(sql))});
test('migration: backend functions are service-role only and re-check permissions',()=>{
 assert.match(sql,/revoke all on function[^;]*bp_cancel_attendance[^;]*from public,anon,authenticated/);assert.match(sql,/grant execute on function[^;]*bp_cancel_attendance[^;]*to service_role/);
 const c=sql.match(/function public\.bp_cancel_attendance[\s\S]*?end \$\$;/)[0];
 assert.match(c,/bp_has_perm\(p_actor,'attendance\.review'\)/);assert.match(c,/bp_has_perm\(p_actor,'attendance\.clock'\)/);assert.match(c,/errcode='42501'/);assert.match(c,/interval '10 minutes'/);
 assert.match(c,/rsn=''/);assert.match(c,/for update/);assert.match(c,/voided_at=now\(\)/);assert.ok(!/delete /i.test(c))});
test('migration: duplicate / out-of-order clocking guarded server-side',()=>{
 const c=sql.match(/function public\.bp_clock[\s\S]*?end \$\$;/)[0];
 for(const m of ['Already clocked in today.','Already clocked out.','Clock in first.','Clock-out must be after clock-in.','still clocked in from yesterday'])assert.ok(c.includes(m),m);
 assert.match(c,/bp_require\(p_actor,'attendance\.clock'\)/);assert.match(c,/for update/)});
test('approved corrections are audited and mark-leave tolerates cancelled entries',()=>{
 assert.match(sql,/APPROVED_CORRECTION/);assert.match(sql,/bp_require\(p_actor,'attendance\.review'\)/);assert.match(sql,/a\.voided_at is null and a\.status is null/)});
test('wiring: edge action, data layer hides cancelled rows, SQL scenario script exists',()=>{
 assert.match(rd('supabase/functions/business-ops/index.ts'),/"cancel-attendance": \["bp_cancel_attendance"/);
 const d=rd('src/db.ts');assert.match(d,/voided_at/);assert.match(d,/!a\.voided_at/);assert.match(d,/cancelAtt/);assert.match(d,/attendance_audit/);
 assert.match(rd('supabase/tests/attendance_scenarios.sql'),/ALL ATTENDANCE SCENARIOS PASSED/)});
