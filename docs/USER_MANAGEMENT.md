# User & account management (Phase 3)

## What actually runs today, and what is delivered but not yet connected
| Layer | Status |
|---|---|
| Central auth server `server/` (Node 22 + SQLite): login, roles from the database, sessions, Owner Account Management API, temp passwords, forced change, Change User ID, both deletes, audit | **Implemented, wired to the UI, tested (79 tests pass)** |
| Owner "Account Management" page, forced-password-change screen | **Implemented in `src/pages4.tsx`, `src/App.tsx`. Not compiled or opened in a browser** (no network here to run `npm install` / `vite build`); only type-checked for syntax |
| Supabase: `supabase/migrations/0003_user_management.sql` (tables, RLS, owner-only functions, audit, session revocation) and `scripts/supabase-admin.mjs` (provision 7 accounts, add employees, reset passwords) | **Written. The script is tested against a mock Supabase. The SQL has NOT been executed** (no Postgres here). Run it in a staging project first. **The website does not use Supabase yet**: it still signs in through the Node server |
| Business records (sales, attendance, expenses, stock) | **Still browser localStorage**, as before. Employee data isolation for them is enforced by `src/db.ts` in the browser, not by a server. Supabase RLS isolation exists in SQL (0001 + 0003) but only applies after the data layer is moved to Supabase (separate project) |

So: today = Node/SQLite is the live authority. Supabase = ready-to-run alternative backend, not switched on. Pick ONE per deployment; never run both against the same people.

## The 7 initial accounts
OWN001 Owner, MGR001 Manager, ACC001 Accountant, EMP001-EMP004 Employees. Each opens only the dashboard of the role stored in the database for that ID.

### Option A (live): Node server
```
npm install
npm run auth:init          # creates the 7, prints 7 temporary passwords ONCE (stored only as scrypt hashes)
npm run build && npm run server      # BP_COOKIE_SECURE=1 behind HTTPS in production
```
Env: `BP_DB_PATH` (default data/auth.sqlite), `PORT` (8787), `HOST` (127.0.0.1), `BP_COOKIE_SECURE=1` in production.
An existing database from the earlier build is upgraded in place on first start (all rows kept).
**Note for existing installs:** accounts created by the old setup-code flow keep working; `auth:init` only adds missing IDs and never touches existing ones.

### Option B (not yet wired): Supabase
1. Supabase SQL Editor, in order: `0001_schema.sql`, `0002_role_accounts.sql`, `0003_user_management.sql`. (No secrets inside.)
2. On your own computer: `SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=<from Project Settings > API> node scripts/supabase-admin.mjs provision-initial` (add `--dry-run` first).
3. In Auth settings set a short JWT expiry (e.g. 15 min). Access is cut off immediately by RLS regardless, because every policy checks the live `profiles.status`.
Env vars: frontend `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public). Script only: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. **Never** put the service-role key in `.env.local`, a `VITE_` variable, SQL, or git. The older `scripts/provision-test-accounts.mjs` is superseded; do not use both.

## Delivering temporary passwords
Printed once in your terminal (or shown once in the panel). Hand over in person or via a secure channel; never in a group chat or email with the ID. First login forces the person to choose their own password; the temporary one then stops working. If lost, reset (new temp password); old ones can never be viewed.

## Owner tasks (sidebar > Account Management, Owner only)
* **Add employee:** type the name, press Create. ID is automatic (EMP005, EMP006 ... no limit, never reused). A temp password is shown once. They use the same Employee dashboard, showing only their own data. No code change.
* **Reset password:** Reset password > confirm. New temp password, change forced, old password dead, all sessions ended.
* **Change User ID:** Change ID > enter new ID. Validated (4-20 letters/digits/-/_), duplicates blocked case-insensitively, old IDs reserved forever. The person is signed out, signs in with the new ID and same password. Sales/attendance/audit in the owner's browser data are carried to the new ID.
* **Disable / Reactivate**, **Revoke sessions**: as named.
* **Delete ID & Password (option 1):** login removed, sessions ended. Profile, roster entry and all records stay. Resetting the password later restores a login.
* **Delete ID, Password & Dashboard (option 2):** also removes dashboard access and removes the person from active employee lists. Nothing physical is deleted: financial records, transactions and the audit trail stay; the ID stays reserved. Not reversible from the panel.
Both deletes show a confirmation dialog explaining the consequences. The Owner cannot delete or rename their own account, and the owner account cannot be deleted.
The audit history (who, what, when) is at the bottom of the page.

CLI equivalents (on the server machine): `npm run auth:status`, `npm run auth:add-employee -- "Full Name"`.

## Security properties (tested)
Roles come from the database on every request; a `role` sent by the browser is ignored. One account's password never opens another. 5 wrong attempts lock an account 15 minutes. Temp-password sessions can only change the password (all other APIs return 403 PASSWORD_CHANGE_REQUIRED). Non-owners get 403 and anonymous 401 on every admin endpoint. Deleted accounts answer exactly like unknown IDs. No secret appears in logs or the audit table.

## Test results (`npm test`, Node 22.23): 79 passed, 0 failed
Covers: all 7 accounts (own password, own role, forced change), wrong-password rejection, cross-account password rejection, lockout, API authorization for every admin route (4 roles + anonymous), 50+ employees added incl. concurrent creation, employee isolation (100+ employees on one dashboard code), Change User ID (+ history carried), password reset, session revocation, disable/reactivate, both deletions (+ ID reservation, no resurrection), audit content, in-place database upgrade, real-process restart test, Supabase admin script against a mock.

## Not done / remaining before production
1. Run `npm install && npm run build` and click through the UI (not done here). Fix anything the compiler reports.
2. Run 0003 in a Supabase staging project and test with real sign-ins (not done here). Then build a Supabase data layer to replace `src/db.ts` localStorage; until then business data is per-browser and not server-protected.
3. HTTPS + `BP_COOKIE_SECURE=1`, regular backups of `data/auth.sqlite`.
4. Direct URL protection for business pages is a client route guard plus server-verified role; true server-side protection of business data needs step 2.
