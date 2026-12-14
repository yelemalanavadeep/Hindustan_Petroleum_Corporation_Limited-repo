import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';import {execFileSync} from 'node:child_process';
import * as B from '../src/backup.js';
const sample=()=>({generatedAt:'2026-12-10T00:00:00Z',counts:{transactions:2,expenses:0},
 records:{transactions:[{id:'a',amount:100.5,notes:'x,"y"\r\nz ₹',vehicle:null,diff:-5},{id:'b',amount:1,notes:'=HYPERLINK("x")',vehicle:'Car',diff:{k:[1]}}],expenses:[]},reference:{employees:[{user_code:'E1'}]}});
test('backup is complete, readable and verified',()=>{const r=sample(),z=B.buildBackup(r);assert.equal(B.verifyBackup(z,r),5);
 const f=B.unzip(z);assert.deepEqual(JSON.parse(f.get('data.json')).records,r.records);assert.ok(f.get('csv/transactions.csv').includes("'=HYPERLINK"));
 assert.equal(B.cell(-5),'-5')});
test('a standard ZIP tool can open it',()=>{writeFileSync('/tmp/bp-backup-test.zip',B.buildBackup(sample()));
 assert.match(execFileSync('python3',['-c','import zipfile;z=zipfile.ZipFile("/tmp/bp-backup-test.zip");print(z.testzip(),len(z.namelist()))']).toString(),/None 5/)});
test('damaged, incomplete or mismatching backups are rejected',()=>{const r=sample(),z=B.buildBackup(r);
 const c=z.slice();c[200]^=1;assert.throws(()=>B.verifyBackup(c,r));
 assert.throws(()=>B.verifyBackup(z.slice(0,-5),r));
 assert.throws(()=>B.verifyBackup(z,{...r,counts:{transactions:3,expenses:0}}),/count/);
 const other=sample();other.records.transactions[0].amount=9;assert.throws(()=>B.verifyBackup(z,other))});
// static checks of the safeguards; the SQL itself needs a real database (supabase/tests/erase_checks.sql)
test('server safeguards are present',()=>{
 const s=readFileSync('supabase/migrations/0013_export_erase.sql','utf8'),x=s.slice(s.indexOf('function public.bp_erase_execute'),s.indexOf('function public.bp_erase_admins'));
 for(const k of ['bp_require_erase','for update',"'DOWNLOADED'",'ERASE ALL DATA','access exclusive','j.fingerprint',"15 minutes"])assert.ok(x.includes(k),k);
 assert.ok(x.indexOf('j.fingerprint')<x.indexOf('truncate table'));
 const trunc=x.slice(x.indexOf('truncate table'),x.indexOf('insert into fuel_rates'));
 for(const keep of ['profiles','app_settings','nozzles','fuel_types','security_events','account_audit','permissions','auth.'])assert.ok(!trunc.includes(keep),keep);
 assert.ok(!/truncate[^;]*cascade/i.test(s.replace(/--.*/g,'')));assert.match(s,/revoke all on function public\.%s from public,anon,authenticated/);
 const f=readFileSync('supabase/functions/data-erase/index.ts','utf8');assert.ok(f.indexOf('if (!allowed)')<f.indexOf('"export"'));assert.match(f,/passwordSignIn/)});
