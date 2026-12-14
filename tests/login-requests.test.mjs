// Static wiring checks. Behaviour against the database: supabase/tests/login_requests_checks.sql
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync as r} from 'node:fs';
const sql=r('supabase/migrations/0014_login_requests.sql','utf8');
test('login page, functions and SQL names match',()=>{
 const code=r('supabase/functions/auth-credential/index.ts','utf8')+r('supabase/functions/admin-recovery/index.ts','utf8');
 for(const f of ['bp_request_login_help','bp_redeem_login_code','bp_login_requests','bp_decide_login_request','bp_cancel_recovery']){assert.ok(code.includes('"'+f+'"'),f);assert.ok(sql.includes('function public.'+f+'('),f)}
 assert.match(r('src/auth.js','utf8'),/proof:proof\.trim\(\),type/);
 for(const t of ['FORGOT','SETUP','RECOVERY_CODE'])assert.ok(sql.includes("'"+t+"'")&&r('src/pages.tsx','utf8').includes('value="'+t+'"'),t)});
test('owner sees staff only; nothing is open to browsers; no code stored or logged',()=>{
 assert.match(sql,/a\.role='OWNER'[^$]*t\.role in\('EMPLOYEE','MANAGER','ACCOUNTANT'\)/);assert.match(sql,/from public,anon,authenticated/);
 assert.ok(!/console\./.test(r('supabase/functions/admin-recovery/index.ts','utf8')));
 assert.match(r('supabase/functions/admin-recovery/index.ts','utf8'),/p_hash: await hashCode\(code\)/)});
test('owner dashboard is connected',()=>{const a=r('src/App.tsx','utf8');assert.match(a,/u\.role==='OWNER'&&<LoginRequests compact\/>/);assert.match(a,/path="\/login-requests"/)});
