import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync as r,readdirSync} from 'node:fs';
const dir='supabase/migrations/',fast=r(dir+'0015_rls_performance.sql','utf8');
const norm=s=>s.replace(/\(select ((?:has_permission\('[^']*'\)|auth\.uid\(\)|is_live\(\)))\)/g,'$1').replace(/\s+/g,'');
test('faster policies keep exactly the same access rules',()=>{
 const old=readdirSync(dir).sort().filter(f=>f<'0015').map(f=>r(dir+f,'utf8')).join('\n');
 const list=[...fast.matchAll(/^alter policy (\w+) on public\.(\w+) using \(([\s\S]*?)\);$/gm)];assert.equal(list.length,18);
 for(const [,n,t,e] of list){const m=[...old.matchAll(new RegExp(`create policy ${n} on (?:public\\.)?${t} for select to authenticated using \\(([\\s\\S]*?)\\);[ \\t]*(?:--[^\\n]*)?\\n`,'g'))].pop();assert.equal(norm(e),norm(m[1]),n)}
 assert.ok(!/drop |delete |truncate |disable /i.test(fast.replace(/--.*/g,'')))});
test('sign-in does not check permissions one after another',()=>{
 const s=r('supabase/functions/auth-session/index.ts','utf8');assert.match(s,/Promise\.all\(keys\.map/);assert.ok(!/for \(const r of perms/.test(s));
 assert.match(r('supabase/functions/_shared/core.ts','utf8'),/sub === data\.user\.id/)});
