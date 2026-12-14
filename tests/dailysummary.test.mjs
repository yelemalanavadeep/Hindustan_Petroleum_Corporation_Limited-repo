import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const rd=p=>readFileSync(p,'utf8'),sql=rd('supabase/migrations/0011_daily_summary.sql'),fnSrc=rd('supabase/functions/daily-summary/index.ts');
test('summary is read-only, service-role only, business timezone, live tables',()=>{
 assert.ok(!/\b(insert|update|delete)\s+(into|from)?\s*(public\.)?(transactions|attendance)/i.test(sql));
 assert.match(sql,/revoke all on function public\.bp_daily_summary[^;]*from public,anon,authenticated/);assert.match(sql,/grant execute on function public\.bp_daily_summary[^;]*to service_role/);
 assert.ok((sql.match(/Asia\/Kolkata/g)||[]).length>=6);assert.ok(!/at time zone 'UTC'/i.test(sql));assert.match(sql,/from transactions t where t\.status='COMPLETED'/)});
test('access control inside SQL: own rows for tx.read_own, everyone only with tx.read_all',()=>{
 assert.match(sql,/bp_has_perm\(p_actor,'tx\.read_all'\)/);assert.match(sql,/bp_has_perm\(p_actor,'tx\.read_own'\)/);assert.match(sql,/v_emp<>p_actor/);assert.match(sql,/v_emp:=p_actor/);assert.match(sql,/errcode='42501'/);
 assert.match(sql,/bp_has_perm\(p_actor,'attendance\.read_all'\)/)});
test('no double counting: each transaction is one row, joined data is aggregated per employee/day first, attendance join is a single-row lateral',()=>{
 assert.match(sql,/left join lateral[\s\S]*order by a\.work_date desc limit 1\) att/);assert.match(sql,/agg as \(select employee_id,d,count\(\*\)/);assert.match(sql,/voided_at is null/)});
test('edge function checks identity + permission + rate limit and calls only the summary function',()=>{
 assert.match(fnSrc,/authenticate\(req\)/);assert.match(fnSrc,/requireAny\(ctx,\s*\["tx\.read_all",\s*"tx\.read_own"\]\)/);assert.match(fnSrc,/limit\(/);assert.match(fnSrc,/bp_daily_summary/);assert.ok(!/body\.actor|body\.userId/.test(fnSrc));
 assert.match(rd('supabase/config.toml'),/\[functions\.daily-summary\]/)});
test('frontend: owner page gated by tx.read_all; dialog pushed after clock-out; no client-side money maths',()=>{
 const a=rd('src/App.tsx'),d=rd('src/db.ts'),s=rd('src/summary.tsx');
 assert.match(a,/path="\/daily" element=\{<G p=\{\['tx\.read_all'\]\}>/);assert.match(a,/D\.onSummary\(setSum\)/);assert.match(d,/if\(kind==='out'\)showMySummary\(\)/);
 assert.match(d,/istToday=\(\)=>new Date\(Date\.now\(\)\+330\*60000\)/);assert.ok(!/reduce\([^)]*amount/.test(s.replace(/const n=list[^\n]*/,'')))});
