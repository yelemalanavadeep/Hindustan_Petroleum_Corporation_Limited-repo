// Static guard for 0012_shift_gate.sql + UI wiring (the live DB behaviour is checked by supabase/tests/shift_gate_checks.sql on staging).
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/0012_shift_gate.sql',import.meta.url),'utf8');
const edit=readFileSync(new URL('../supabase/migrations/0009_transaction_edit.sql',import.meta.url),'utf8');
test('create is gated in the database, after the idempotent-retry lookup',()=>{
  assert.match(sql,/Your shift has ended\. New transactions are disabled\. You can still edit existing transactions\./);
  assert.ok(sql.indexOf("idempotency_key=p_key")<sql.indexOf('Your shift has ended'));
  assert.match(sql,/not bp_has_perm\(p_actor,'tx\.edit_all'\)/);        // management exempt
  assert.match(sql,/to service_role/);assert.doesNotMatch(sql,/to authenticated/);
});
test('edit path is not gated and no data is touched',()=>{
  assert.doesNotMatch(edit,/attendance/);assert.doesNotMatch(sql,/\b(delete from|update attendance|update transactions|drop table|truncate)\b/i);
});
