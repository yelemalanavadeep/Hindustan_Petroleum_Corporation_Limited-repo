import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const rd=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=rd('supabase/migrations/0016_site_content.sql'),fnSrc=rd('supabase/functions/site-content/index.ts'),cfg=rd('supabase/config.toml');
test('migration is additive: no drop/alter/delete of existing objects',()=>{
  assert.ok(!/drop\s+table|truncate|alter\s+table\s+public\.(?!site_)|delete\s+from\s+public\.(?!role_permissions)/i.test(sql.replace(/--.*$/gm,'')))});
test('all site tables have RLS and no browser write grants',()=>{
  for(const t of['site_draft','site_versions','site_published'])assert.match(sql,new RegExp('alter table public\\.'+t+' enable row level security'));
  assert.match(sql,/revoke all on public\.site_draft,public\.site_versions,public\.site_published from anon,authenticated/);
  assert.ok(!/grant\s+(insert|update|delete|all)[^;]*to\s+(anon|authenticated)/i.test(sql))});
test('draft and history readable only with content.manage + MFA; published is public',()=>{
  assert.match(sql,/sd_read[\s\S]*has_permission\('content\.manage'\)/);assert.match(sql,/sv_aal2[\s\S]*as restrictive/);assert.match(sql,/sp_read[\s\S]*to anon,authenticated using \(true\)/)});
test('permissions are locked and granted to ADMIN only',()=>{
  assert.match(sql,/'content\.manage'[^)]*true\)/);assert.match(sql,/'content\.publish'[^)]*true\)/);
  const rp=sql.match(/insert into public\.role_permissions[^;]*;/)[0];assert.ok(!/OWNER|MANAGER|ACCOUNTANT|EMPLOYEE/.test(rp))});
test('every bp_site function re-checks permission and is service_role only',()=>{
  for(const f of['state','save_draft','publish','backup','versions','version','restore','import'])
    assert.match(sql,new RegExp('function public\\.bp_site_'+f+'\\([\\s\\S]*?perform bp_require\\(p_actor,\'content\\.(manage|publish)\''));
  assert.match(sql,/grant execute on function[\s\S]*to service_role/);assert.ok(!/grant execute[^;]*to (anon|authenticated)/i.test(sql))});
test('history is append-only and restore snapshots first',()=>{
  assert.match(sql,/site_versions_immutable before update or delete/);assert.match(sql,/'PRE_RESTORE'/)});
test('links are restricted (no javascript:/data:/http:)',()=>{assert.ok(!/javascript:|data:/.test(sql.replace(/--.*$/gm,'').replace(/no javascript:, data: or http:/,'')));assert.match(sql,/\^https:\/\//)});
test('edge function: MFA + permission checks, no secrets, registered in config',()=>{
  assert.match(fnSrc,/aal2/);assert.match(fnSrc,/content\.manage/);assert.match(fnSrc,/content\.publish/);assert.ok(!/SERVICE_ROLE|BP_SECRET/.test(fnSrc));assert.match(cfg,/\[functions\.site-content\]/)});
test('frontend never holds a secret or uses localStorage for content',()=>{
  const c=rd('src/content/api.ts')+rd('src/content/index.ts');assert.ok(!/localStorage|sessionStorage|SERVICE_ROLE|SECRET/i.test(c))});
