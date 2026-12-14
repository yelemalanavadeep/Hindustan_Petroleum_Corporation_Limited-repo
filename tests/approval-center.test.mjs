// Static wiring checks for the Central Approval Center. Behaviour against the database needs a staging DB.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync as r} from 'node:fs';
const sql=r('supabase/migrations/0021_approval_center.sql','utf8'),fn=r('supabase/functions/admin-recovery/index.ts','utf8'),ui=r('src/ApprovalCenter.tsx','utf8'),adm=r('src/admin.tsx','utf8');
test('UI actions match edge function actions and SQL names',()=>{
 for(const a of ['center','decide','withdraw']){assert.ok(fn.includes('"'+a+'"'),a);assert.ok(ui.includes("'"+a+"'"),a)}
 for(const f of ['bp_approval_center','bp_decide_approval','bp_withdraw_approval']){assert.ok(fn.includes('"'+f+'"'),f);assert.ok(sql.includes('function public.'+f+'('),f)}});
test('reasons are enforced on the server and nothing is open to browsers',()=>{
 assert.match(sql,/not p_approve and length\(trim\(coalesce\(p_reason/);assert.match(sql,/from public,anon,authenticated/);assert.match(sql,/bp_can_decide_recovery/);
 assert.match(fn,/S\.str\(body\.reason, "Rejection reason", 500\)/);assert.ok(!/console\./.test(fn))});
test('decisions go through a confirmation dialog and there is no sample data',()=>{
 assert.match(ui,/Confirm approval/);assert.match(ui,/Confirm rejection/);assert.match(ui,/setPend\(\{kind,r\}\)/);
 assert.ok(!/sample|dummy|lorem|fake/i.test(ui));for(const s of ['ac-sk','ac-empty','className="err"'])assert.ok(ui.includes(s),s)});
test('wired into the Admin Dashboard',()=>{assert.match(adm,/T\('approvals','Approval Center'\)/);assert.match(adm,/<ApprovalCenter\/>/);assert.match(adm,/T\('recovery'/)});

// ---- Part 2: backend workflow
const s2=r('supabase/migrations/0022_approval_workflow.sql','utf8');
test('part 2: every UI/edge action exists in SQL, and nothing is open to browsers',()=>{
 for(const f of ['bp_approval_stats','bp_approval_center','bp_decide_approval','bp_withdraw_approval','bp_guard_approval_request'])assert.ok(s2.includes('function public.'+f+'('),f);
 assert.ok(fn.includes('"bp_approval_stats"')&&ui.includes("'stats'"));
 assert.match(s2,/revoke all on function public\.%s from public,anon,authenticated/);assert.match(s2,/revoke insert,update,delete,truncate on public\.password_recovery_requests from anon,authenticated/);
 assert.ok(!/service_role/i.test(ui)&&!/SERVICE_ROLE/.test(ui))});
test('part 2: decisions lock the row, refuse conflicts, require reasons and write audit',()=>{
 assert.match(s2,/where id=p_request for update/);assert.match(s2,/r\.status<>'PENDING'/);assert.match(s2,/errcode='40001'/);
 assert.match(s2,/length\(coalesce\(why,''\)\)<5/);assert.match(s2,/bp_can_decide_recovery\(p_actor,r\.profile_id\)/);
 assert.match(s2,/bp_account_audit\(p_actor,case when p_approve then 'approval approved' else 'approval rejected'/);assert.match(s2,/'approval withdrawn'/)});
test('part 2: guard makes decided records tamper-proof',()=>{
 assert.match(s2,/Nobody can decide their own request/);assert.match(s2,/The decision cannot be altered/);assert.match(s2,/Comments and reasons cannot be edited after the decision/);
 assert.match(s2,/old\.status in\('COMPLETED','EXPIRED'\)/);assert.match(s2,/before update or delete on public\.password_recovery_requests/)});
test('part 2: history comes from the append-only audit log; UI refreshes live and handles conflicts',()=>{
 assert.match(s2,/from account_audit a where a\.detail->>'request'=r\.id::text/);
 assert.match(ui,/postgres_changes/);assert.match(ui,/table:'password_recovery_requests'/);assert.match(ui,/x\.code==='STALE'/)});
test('part 2: no earlier migration was edited into conflict (0021 functions are replaced by 0022 with same signatures)',()=>{
 for(const sig of ['bp_decide_approval(p_actor uuid,p_request uuid,p_approve boolean,p_hash text,p_comment text,p_reason text)','bp_withdraw_approval(p_actor uuid,p_request uuid,p_reason text)'])assert.ok(s2.includes(sig)&&sql.includes(sig),sig)});

// ---- Part 3: security verification (static)
test('part 3: backend authorises before any approval action; browsers never hold a service key',()=>{
 const a=fn.indexOf('authenticate(req)'),b=fn.indexOf('ctx.require("platform.recovery")'),c=fn.indexOf('a === "decide"');
 assert.ok(a>0&&b>a&&c>b,'authenticate -> require permission -> actions');
 assert.match(fn,/ctx\.profile\.role !== "OWNER"/);assert.match(fn,/p_actor: ctx\.id/);          // actor always comes from the verified token, never from the request body
 assert.ok(!/p_actor: body/.test(fn));
 const {readdirSync:ls,statSync:st}=await_fs();for(const f of walk('src'))assert.ok(!/service_role|SERVICE_ROLE|SUPABASE_SERVICE/i.test(r(f,'utf8')),f)});
test('part 3: dashboard hides the tab and the panel without platform.recovery',()=>{
 assert.match(adm,/D\.can\(u,'platform\.recovery'\)&&T\('approvals'/);assert.match(adm,/tab==='approvals'&&D\.can\(u,'platform\.recovery'\)&&<ApprovalCenter\/>/)});
test('part 3: migrations 0021/0022 leave roles, permissions, policies and existing functions alone',()=>{
 for(const q of [sql,s2]){assert.ok(!/(insert|update|delete)\s+(into|from)?\s*public\.(role_permissions|permissions|user_permission_overrides)/i.test(q));
  assert.ok(!/create policy|drop policy|disable row level|bypassrls/i.test(q));
  assert.ok(!/create or replace function public\.(bp_can_decide_recovery|bp_decide_login_request|bp_cancel_recovery|bp_login_requests|bp_has_perm|has_permission)\(/i.test(q))}});
test('part 3: staging SQL test covers the whole workflow',()=>{
 const t=r('supabase/tests/approval_center_checks.sql','utf8');
 for(const k of ['employee decided a request','rejection without a proper reason','duplicate approval not refused','audit entry altered','audit entry deleted','authenticated role can update approvals','owner decided an admin request','withdrawal not recorded','ALL APPROVAL CENTER CHECKS PASSED'])assert.ok(t.includes(k),k)});
test('part 3: earlier SQL tests no longer fight the integrity guard',()=>{
 assert.ok(!/set status='REJECTED' where profile_id/.test(r('supabase/tests/login_requests_checks.sql','utf8')))});
import fs from 'node:fs';
function await_fs(){return fs}
function* walk(d){for(const f of fs.readdirSync(d)){const p=d+'/'+f;fs.statSync(p).isDirectory()?yield* walk(p):/\.(tsx?|jsx?)$/.test(p)&&(yield p)}}
