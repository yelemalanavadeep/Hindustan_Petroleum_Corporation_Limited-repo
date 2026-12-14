# Backup, recovery, retention

## Two kinds of backup (do not confuse them)
| | In-app data export (Admin Dashboard > Backup & Recovery) | Full database backup (Supabase / pg_dump) |
|---|---|---|
| Contains | 17 business tables (sales, edits, attendance, shifts, stock, expenses and receipts, rate history, business audit log, imports) | Whole database, including logins, permissions, security logs, website settings, schema |
| Restore | Adds MISSING business records back into the SAME project | Rebuilds the database |
| Survives losing the project | No (the ZIP cannot be loaded into a new project) | Yes, if stored off-platform |

Staff, fuel types, nozzles and settings in the ZIP are reference copies only. The history copy lives in the same database, so it protects against erased or missing records, not against losing the database.

## Install (staging first)
1. Take a full database backup.
2. `npm run db:push` (migration 0023; adds two tables and functions, changes no data).
3. `supabase functions deploy data-backup --no-verify-jwt` and `supabase functions deploy data-erase --no-verify-jwt`.
4. Deploy the frontend. The Owner authorizes Admins on the "Export & erase all data" page.
5. On staging, check once with a real authenticator: create a backup, download it, erase, restore.

## Restore rules
- Authorized account + two-step verification + authenticator code entered within 5 minutes + password + preview (valid 15 minutes) + typing RESTORE DATA. 5 password attempts per 15 minutes.
- Only adds. Current records are never changed or deleted; today's fuel prices never change; records whose linked record is missing are reported, not forced in.
- One transaction: any unexpected error adds nothing.
- An uploaded ZIP is accepted only if its data.json checksum matches a backup in this system's history.

## Limits
- Numbers inside JSON columns may lose trailing zeros (100.50 > 100.5); values are equal.
- Every backup is a full copy kept in the database (not auto-deleted). Watch database size.
- Very large data sets may exceed Supabase request or statement time limits (also true of the existing export); use a full database backup then. Uploaded data.json is capped at 20 MB.

## Tests
`npm i --no-save @electric-sql/pglite && npm run test:backup`; browser test `npm run test:ui:backup` (also needs Playwright + Chromium).

## Full database backups
- Check your Supabase plan: daily backups are included on Pro and above; Point-in-Time Recovery is a paid add-on. Free projects have NO automatic backups. Do not assume PITR.
- Always: weekly `pg_dump` (connection string from Supabase > Database) stored off-platform and encrypted; also before every migration. Test a restore into a scratch project quarterly.
- Migration rollback: migrations are additive and idempotent; take a dump, apply to staging first; to roll back restore the dump (financial tables are append-only so never hand-delete rows).
- Retention: transactions, rate history, audit_log, account_audit, security_events are never deleted by the app (triggers block UPDATE/DELETE). Keep at least 8 years for financial records unless your accountant says otherwise; archive by export, not deletion.
- Monitoring: Admin Dashboard > Security (failed logins, throttling, token failures); `select * from v_failed_operations` in the SQL editor; Supabase Dashboard > Logs > Edge Functions for 5xx.
