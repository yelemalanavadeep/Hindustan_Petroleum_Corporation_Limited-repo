# Edit Transaction

**Deploy:** `supabase db push` (runs `0009_transaction_edit.sql`), then `supabase functions deploy transaction-edit --no-verify-jwt` and redeploy the frontend. Run the migration BEFORE the frontend (it reads two new columns).

**Who:** `tx.edit_own` (EMPLOYEE: own sales only) and `tx.edit_all` (OWNER, MANAGER). Both are adjustable in the permissions UI. The browser button is only a convenience; `bp_edit_transaction` re-checks the live account, permission and ownership.

**Rules:** editable = fuel, nozzle, litres/amount (entered as one value; the other is recalculated by `bp_calc`), payment, vehicle, registration, dispenser litres, notes. Unchanged fuel keeps the sale's original rate; a changed fuel uses the rate in effect at the time of sale. A reason is required. Identity, time, employee and status can never change.

**Safety:** one-time request key (double submit returns the saved result), row lock + revision check (stale edits rejected), transactions remain append-only/undeletable except via the audited path (guard trigger requires the audit row). History: `transaction_edits` (original + new values, editor, time, reason) and the existing audit log.

**Note:** a shift closing already submitted keeps the expected totals it recorded at that time.
