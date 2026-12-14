# Stage 3: Backup & Disaster Recovery

## Where it is
Admin Dashboard > **Backup & Recovery** (two views: "Backups and restore", "Erase data").

## Implemented
- **Create backup**: reuses the existing erase export and `backup.js`; stored in history and checked immediately.
- **History**: date, author, type (manual / before erase), record count, size, integrity status, download, erase and restore dates.
- **Download**: the same ZIP format as before (data.json + CSVs), read back and compared before download.
- **Integrity verification**: stored copy (SHA-256 + row counts) and downloaded files (CRC + checksum match to history). Damaged or edited copies cannot be restored.
- **Erase data**: the existing Export & Erase flow, embedded. Its export is now kept in history, so erased business records can be added back.
- **Restore**: preview first; adds missing records only; never overwrites, deletes or changes today's fuel prices; one transaction.
- **Protection**: Owner-authorized account, two-step verification, a fresh authenticator code, password, typed `RESTORE DATA`, rate limit, audit and security log entries. All enforced on the server.
- The screen states that this is a **data export, not a full database backup**, and cannot rebuild a lost Supabase project.

## Files
New: `supabase/migrations/0023_backup_recovery.sql`, `supabase/functions/data-backup/`, `supabase/functions/_shared/backup.ts`, `src/BackupRecovery.tsx`, `tests/sql/{supabase-stub,edge-runtime,seed}.mjs`, `tests/sql/backup.pglite.mjs`, `tests/ui/backup/`.
Changed: `src/admin.tsx` (one tab), `src/DataErase.tsx` (wording about restore), `supabase/functions/data-erase` (keeps a history copy), `supabase/config.toml`, `package.json` (two test scripts), `src/content/strings.json` (new wording), two docs.

## Tested
| Check | Result |
|---|---|
| Backup/recovery end to end (all migrations on PGlite, real Edge Function code) | 105/105 |
| Browser test of the real dashboard components (Chromium, desktop + phone) | 17/17 |
| Existing `npm test` | 107/107 |
| Existing website control UI / approval UI | 9/9, 58/58 |
| Existing `erase_checks.sql` | passed |
| Existing overview UI | 99/102; the same 3 status checks fail on the untouched project |
| `npm run build` | passes |
| `tsc` | 24 errors, identical to the untouched project; none added |

Restore was checked table by table after a real erase: all 17 tables came back with equal values. A 20,000-sale backup and restore also worked.

## NOT tested: do this on staging before relying on it
Nothing was run against your Supabase project. Supabase Auth, the authenticator code and the database gateway were simulated. On staging, confirm one full cycle: create, download, erase, restore with a real authenticator. In particular, check that a freshly entered code is accepted by restore.

## Install (in this order)
1. Full database backup.
2. `npm run db:push`
3. `supabase functions deploy data-backup --no-verify-jwt` and `supabase functions deploy data-erase --no-verify-jwt`
4. Deploy the frontend.

## Limits
- Staff, logins, permissions, fuel types, nozzles, settings, security logs and website content are not restored.
- History copies live in the same database. Download them, and keep full database backups for real disaster recovery (free Supabase projects have no automatic backups).
- History copies are not auto-deleted, so watch database size.
- Very large data may exceed Supabase time or request limits; uploaded data.json is capped at 20 MB.
- Numbers inside JSON fields may lose trailing zeros (100.50 becomes 100.5).
- The Owner can create backups through the server rules, but this screen is in the Admin Dashboard. Restore needs an authorized Admin with two-step verification.
