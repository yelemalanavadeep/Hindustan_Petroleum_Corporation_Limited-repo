# 3. Migration plans (Part 1, items 6-7)

Ground rules: nothing is deleted automatically (not SQLite, not browser data); no plain-text passwords anywhere; no silent overwrite of central records.

## 3.1 Database migration (SQL)
- Nothing from `0001-0003` has ever run on a live Supabase project, so there is no data to preserve. Plan: **do not run 0003**. Write one consolidated, ordered migration set (`0001...`) from the audited design, reusing the good parts (append-only triggers, idempotent create, status model, owner-target helper) and fixing the gaps above.
- Replace SQL writes into `auth.*` with Edge Function calls to the Auth Admin API.
- Make money maths in SQL identical to `src/money.js` and test with shared vectors (including inputs with more than 6 decimals).
- Test on a **staging** Supabase project first (separate from production, separate keys). I cannot run Postgres here, so Part 2 ships SQL test files plus a staging checklist; a green staging run on your side is the acceptance gate.

## 3.2 Account migration
What exists: `data/auth.sqlite` (not provided). Known accounts from code: OWN001 (PRATHAP YELIMELA), MGR001, ACC001, EMP001-EMP004, plus anyone added later through Account Management. Statuses, names, creation dates, ID history (`id_history`) live only in that file.
Steps:
1. **Export (read-only, no secrets):** Part 2 adds `scripts/export-accounts.mjs`, which opens the SQLite file read-only and writes `user_id, role, display_name, status, created_at, activated_at, id_history`. It never reads password, code or session columns. If you cannot run it, `npm run auth:status` output (ID, role, status) is enough to proceed.
2. **Preview/validate in the Admin Dashboard:** upload the export; the function validates ID format (4-20 of `A-Za-z0-9_-`), role, duplicates case-insensitively, and shows a diff.
3. **Import:** `admin-import-accounts` creates a Supabase Auth user (random alias) and a profile for each row, **same User ID, same role, same name**, with a random temporary password and forced change at first login. The temporary password is shown once to the Admin and never stored. Old IDs from `id_history` are loaded into `user_code_history` so they stay reserved.
4. **Why not move hashes:** existing hashes are `scrypt$salt$hash`; Supabase Auth imports bcrypt or argon2 only. Re-setup is the only safe path.
5. DISABLED / LOGIN_DELETED / REMOVED accounts import with that status and no usable login.
6. **First Admin (bootstrap):** the Supabase dashboard is used once: run the migrations, set secrets, deploy functions, set a `BOOTSTRAP_TOKEN` secret. A one-time `bootstrap-admin` function creates the first ADMIN only while no ADMIN exists, then disables itself. The Admin enrols TOTP at first login. From then on, everything is done in the Admin Dashboard.
7. Do not delete `auth.sqlite` or stop the old server until every person has signed in once on the new system.

## 3.3 Business-data migration (browser to PostgreSQL)
Facts that shape the design: data is one JSON blob per browser; IDs are per-device counters (cannot de-duplicate); records use User ID text; employees' data exists only on their own device; the app currently contains destructive paths (`initDb` removes `bp_db_v1`; "Erase all data").
Pipeline (each step is a visible Admin/Owner screen, one device at a time):
1. **Freeze destructive paths first:** disable "Erase all data" and the `bp_db_v1` removal before anything else ships.
2. **Backup/export on each device:** button "Export this device's data" writes a JSON file with device label, timestamp, app version and SHA-256 checksum. Nothing is removed from the browser.
3. **Preview and validate (in the browser, before upload):** schema check; recompute litres/amount with `calcTx` and flag mismatches; check users exist; check dates, negative values, nozzle/fuel pairs; find duplicates inside the file (`key` idempotency values).
4. **Stage:** `import-stage` stores rows in `import_rows` with a content fingerprint (employee code, timestamp, fuel, nozzle, mode, litres, amount, payment, vehicle, registration) and the device label. Staging touches no live table.
5. **Duplicate and conflict detection:** same fingerprint from two devices = duplicate, kept once. Same legacy ID with different content = conflict, held for a person to decide; never overwritten. Employee code mapped to profile UUID through `user_code_history`; unknown codes block the row.
6. **Reconciliation report before commit:** counts and totals by day, fuel and payment method per device vs staged vs to-be-committed; every difference listed.
7. **Commit (Owner/Admin approval):** insert-only, new central numbering, `legacy_ref` and batch id stored on each row, one transaction per batch so it is all-or-nothing. Existing central rows are never updated.
8. **Post-commit reconciliation** against the staged totals; browser data stays in place until you explicitly confirm.
Not importable as history: browser audit entries are editable and capped at 500, so they are imported as "legacy notes", not as trusted audit. Settings differences (names, lists, nozzles, low-stock level) are reported, and the central value wins until the Owner chooses otherwise.
Open fact I need from you (it changes effort, not the design): how many devices hold real sales data, and whether any of it matters beyond testing.
