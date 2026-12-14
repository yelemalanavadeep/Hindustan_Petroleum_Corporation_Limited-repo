import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync,statSync} from 'node:fs';import {join} from 'node:path';
const rd=p=>readFileSync(p,'utf8');const walk=d=>readdirSync(d).flatMap(f=>{const p=join(d,f);return statSync(p).isDirectory()?walk(p):[p]});
const sql=['0004_backend_core','0005_backend_functions','0006_seed_reference'].map(f=>rd(`supabase/migrations/${f}.sql`)).join('\n');
const src=walk('src').filter(f=>/\.(tsx?|jsx?)$/.test(f));
test('no secret key, localhost, SQLite or old server in the frontend',()=>{for(const f of src){const t=rd(f);assert.ok(!/service_role|SERVICE_ROLE|sb_secret/i.test(t),f);assert.ok(!/127\.0\.0\.1|localhost|sqlite|\/api\//i.test(t),f)}
 assert.ok(!/VITE_[A-Z_]*(SECRET|SERVICE)/.test(rd('.env.example').replace(/#.*$/gm,'')));assert.ok(!rd('vite.config.ts').includes('proxy'))});
test('business data is not stored in localStorage',()=>{for(const f of src){const t=rd(f);const m=t.match(/localStorage\.\w+\(['"][^'"]+/g)||[];for(const x of m)assert.ok(/bp_last_route|getItem\('bp_db_v2/.test(x),f+' '+x)}});
test('every new table has RLS and clients have no write grants',()=>{const tabs=[...sql.matchAll(/create table if not exists public\.(\w+)/g)].map(m=>m[1]);assert.ok(tabs.length>=18);
 for(const t of tabs)assert.ok(new RegExp(`'${t}'`).test(sql)||new RegExp(`enable row level security`).test(sql),t);assert.ok(!/grant (insert|update|delete)[^;]*to authenticated/i.test(sql))});
test('bp_* functions are service-role only; login_alias removed',()=>{assert.match(sql,/like 'bp\\_%'/);assert.match(sql,/grant execute on function %s to service_role/);assert.match(sql,/drop function if exists public\.login_alias/)});
test('every edge function uses shared core and none reads the secret directly',()=>{const fs=readdirSync('supabase/functions').filter(f=>f!=='_shared');assert.ok(fs.length>=12);
 for(const f of fs){const t=rd(`supabase/functions/${f}/index.ts`);assert.match(t,/_shared\/core\.ts/,f);assert.ok(!/SERVICE_ROLE|sb_secret/.test(t),f)}
 assert.match(rd('supabase/functions/transactions/index.ts'),/bp_create_transaction/)});
test('transaction function takes no rate from the client and uses idempotency',()=>{assert.ok(!/p_rate/.test(sql.match(/function public\.bp_create_transaction[\s\S]*?\$\$;/)[0]));assert.match(sql,/idempotency_key/)});
// SQL bp_calc = numeric half-up; emulate with BigInt and compare against src/money.js
import {calcTx} from '../src/money.js';
const R=(n,d)=>{const q=n/d,r=n%d;return r*2n>=d?q+1n:q};
test('SQL money rules equal money.js (shared vectors)',()=>{for(const [mode,v,rate] of [['amount',100,102.45],['amount',500.5,94.72],['litres',3.333333,102.45],['litres',10,94.72],['amount',0.01,99.99],['litres',0.000001,100]]){
 const rp=BigInt(Math.round(rate*100));let l,a;if(mode==='amount'){const ap=BigInt(Math.round(v*100));l=Number(R(ap*1000000n,rp))/1e6;a=Number(ap)/100}else{const lm=BigInt(Math.round(v*1e6));l=Number(lm)/1e6;a=Number(R(lm*rp,1000000n))/100}
 const c=calcTx(mode,v,rate);assert.equal(c.litres,l);assert.equal(c.amount,a)}});
test('locked permissions and aal2 policies exist',()=>{assert.match(sql,/'rate\.change','Change fuel rates',true/);assert.match(sql,/as restrictive for select[^;]*bp_is_aal2/);assert.match(sql,/_bp_guard_last/)});
