// Static checks for the Admin Overview data layer (no database needed).
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const sql=readFileSync('supabase/migrations/0020_admin_overview.sql','utf8'),ui=readFileSync('src/AdminOverview.tsx','utf8'),adm=readFileSync('src/admin.tsx','utf8');
test('migration reuses existing tables (no new tables) and is permission + MFA gated',()=>{
 assert.ok(!/create table/i.test(sql));
 for(const f of ['admin_overview_stats','admin_overview_activity'])assert.match(sql,new RegExp('function public.'+f));
 assert.equal((sql.match(/bp_is_aal2\(\)/g)||[]).length>=4,true);
 assert.match(sql,/revoke all on function public\.admin_overview_stats\(\),public\.admin_overview_activity\(int\) from public,anon/);
 assert.match(sql,/grant execute on function public\.admin_overview_stats\(\),public\.admin_overview_activity\(int\) to authenticated/);
});
test('migration adds the watched tables to realtime and filters expired sessions',()=>{
 for(const t of ['profiles','security_events','account_audit','password_recovery_requests'])assert.ok(sql.includes("'"+t+"'"));
 assert.match(sql,/supabase_realtime/);assert.match(sql,/not_after/);
});
test('overview reads real data and never ships a secret or fixed numbers',()=>{
 assert.match(ui,/admin_overview_stats/);assert.match(ui,/admin_overview_activity/);assert.match(ui,/postgres_changes/);assert.match(ui,/removeChannel/);
 assert.ok(!/service_role|SERVICE_ROLE|SECRET/i.test(ui));
 assert.ok(!/Math\.random|dummy|sample data|lorem/i.test(ui));
});
test('admin dashboard wires the overview without removing any section',()=>{
 for(const k of ['users','recovery','roles','security','audit','me','import'])assert.ok(adm.includes("T('"+k+"'"));
 assert.match(adm,/<AdminOverview u=\{u\} go=\{setTab\}\/>/);
});
test('migration 0020 changes no policy, table, role-permission or business-role rule',()=>{
 assert.ok(!/create policy|drop policy|alter policy|role_permissions|user_permission_overrides|alter table|drop table|drop function/i.test(sql));
 assert.ok(!/grant[^;]*\bto\b[^;]*\banon\b/i.test(sql));
});
test('every overview query is permission-gated in the UI and in the database',()=>{
 for(const k of ['platform.accounts','platform.security','platform.recovery'])assert.ok(ui.includes("'"+k+"'")&&sql.includes("'"+k+"'"));
});
