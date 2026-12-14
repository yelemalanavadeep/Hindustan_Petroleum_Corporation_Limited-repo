# Export & Erase All Data

Install (staging first):
1. Take a Supabase database backup.
2. `npm run db:push` (adds migration 0013; deletes nothing).
3. Run `supabase/tests/erase_checks.sql` in the SQL editor. It rolls back. Expect "ALL ERASE CHECKS PASSED".
4. `supabase functions deploy data-erase --no-verify-jwt`, then deploy the frontend.

Access: Owner, plus Admin accounts the Owner ticks on the page. Managers, Accountants and Employees cannot.
Each export is also kept in backup history. An authorized Admin can add erased business records back from Admin Dashboard > Backup & Recovery (needs migration 0023, see BACKUP_RECOVERY.md). The ZIP is not a full database backup.
