// Static guards for the System Health Monitor (the behaviour tests are: npm run test:health, npm run test:ui:health).
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const rd=p=>fs.readFileSync(p,'utf8');
test('migration 0024: RLS on, no browser grants, service-role-only functions',()=>{const s=rd('supabase/migrations/0024_system_health.sql');
 assert.match(s,/alter table public\.system_health_checks enable row level security; alter table public\.system_errors enable row level security/);
 assert.match(s,/revoke all on public\.system_health_checks,public\.system_errors from anon,authenticated/);assert.match(s,/grant execute on function public\.%s to service_role/);
 assert.ok(!/grant (select|insert|update|delete)[^;]*to (anon|authenticated)/i.test(s));assert.match(s,/platform\.security/)});
test('the screen and function never touch keys; no browser code reads secrets',()=>{
 for(const f of ['src/SystemHealth.tsx','supabase/functions/system-health/index.ts','supabase/functions/_shared/health.ts'])assert.ok(!/SERVICE_ROLE|sb_secret|BP_SECRET|Deno\.env|VITE_SUPABASE/.test(rd(f)),f);
 assert.match(rd('supabase/functions/system-health/index.ts'),/platform\.security/);assert.match(rd('supabase/functions/system-health/index.ts'),/MFA_REQUIRED/)});
test('admin dashboard has the tab, gated by the same permission as Security monitoring',()=>{const a=rd('src/admin.tsx');assert.match(a,/D\.can\(u,'platform\.security'\)&&T\('health','System health'\)/);assert.match(a,/tab==='health'&&D\.can\(u,'platform\.security'\)&&<SystemHealth\/>/)});
test('failure recording stores only function name, code and status',()=>{const c=rd('supabase/functions/_shared/core.ts');assert.match(c,/bp_error_log/);assert.ok(!/bp_error_log[^)]*(message|body|token)/.test(c))});
