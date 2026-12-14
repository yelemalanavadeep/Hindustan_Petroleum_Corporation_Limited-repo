# 1. Audit report (Part 1, items 1-2 and 7)

Evidence tags: **[code]** read in source, **[run]** executed here, **[doc]** claimed by documentation only, **[unverified]** could not be run here.

## 1.1 Existing architecture
```
Browser (React 18 + Vite 5 + TS, HashRouter, Tailwind, Recharts, xlsx, jsPDF)
 |- src/auth.js   fetch('/api/...') with HttpOnly cookie   --->  Node 22 server (server/index.mjs, port 8787)
 |                                                               |- server/auth.mjs: accounts, sessions, fuel rates
 |                                                               '- SQLite file data/auth.sqlite  (NOT in the ZIP)
 '- src/db.ts     localStorage key "bp_db_v2": ALL business data + permission checks
Supabase: supabase/migrations/0001-0003 + 2 provisioning scripts. Written, not connected to the website, never executed.
```
Facts: [code] no `@supabase/supabase-js` dependency; no `supabase/functions`; `vite.config.ts` proxies `/api` to `127.0.0.1:8787`; `package.json` has `server` and `auth:*` scripts; no `vercel.json`.
Two parallel authentication backends exist (Node/SQLite = live path, Supabase = unused). The docs themselves say "pick ONE per deployment".

## 1.2 Functionality inventory (must all be preserved)
| Area | Roles | Where |
|---|---|---|
| Login (User ID + Password), forced temporary-password change, Change Password | all | `pages.tsx Login`, `pages4.tsx ForceChange`, `pages3.tsx ChangePassword` |
| Dashboards (Owner/Manager/Accountant share one analytics dashboard; Employee has its own) with 14-day revenue, fuel split, payments, vehicles, hourly, KPIs | all four | `pages.tsx Dashboard` |
| New Fuel Transaction (nozzle, vehicle, payment, amount-or-litres, exact BigInt maths, idempotency key, duplicate guard) | EMPLOYEE | `pages.tsx NewTx`, `money.js` |
| Transactions list, search, CSV | all (employee sees own) | `Txs` |
| Fuel Rates (central, history) | view O/M/A, change OWNER | `Rates`, server `/api/rates` |
| Attendance: clock in/out, breaks, leave/absent marking, correction requests + approval, shift assignment history | EMPLOYEE / O,M | `pages3.tsx` |
| Fuel Stock: opening, deliveries, expected stock, tank dip reconciliation, low-stock alert | O,M (view A) | `Stock` |
| Employees list, employee profile, assign shift/nozzle | O,M | `Employees`, `Profile` |
| Vehicle Analytics | O,M,A | `pages2.tsx` |
| Dispensers & Nozzles, nozzle readings | O,M | `pages2.tsx` |
| Shift Closing & Reconciliation (+review) | E submits, O,M review | `pages2.tsx` |
| Expenses (add/edit, categories, monthly) | O,M,A (edit O,A) | `pages2.tsx` |
| Corrections (request/review) | E, O,M | `pages2.tsx` |
| Reports Centre with .xlsx and .pdf export, receipts | O,M,A | `pages2.tsx` |
| Notifications & Audit Log | all | `pages2.tsx` |
| Settings: business name/owner, low-stock level, vehicle/payment lists, extra fuels, nozzles, preferences, erase-all | OWNER | `pages2.tsx` |
| Account Management: add staff, reset to temporary password, change User ID, revoke sessions, disable/reactivate, two delete options, account audit | OWNER | `pages4.tsx` |

## 1.3 Authentication and security audit
Existing strengths [code][run]: scrypt with per-user salt; random 256-bit session token stored hashed; HttpOnly + SameSite=Strict cookie; role and status re-read on every request; 5-failure lockout; temporary-password sessions can do nothing but change the password; deleted accounts answer like unknown IDs; passwords never logged. 81 tests pass.

Findings (IDs match `npm run audit:part1`):
| ID | Severity | Finding |
|---|---|---|
| ROLES / ADMIN_PANEL | High (requirement gap) | No Administrator role or Admin Panel exists. |
| MFA | High (requirement gap) | No TOTP / two-step / recovery code code anywhere. |
| BROWSER_STORAGE, LOCAL_COLLECTIONS | Critical | Every business record and every permission check for it is in the browser. Anyone with the browser can edit `bp_db_v2` or call the db functions; the audit log is editable and capped at 500 entries (`db.ts log()`). Not production-safe. |
| LOCAL_SERVER | High | Site needs `npm run server` (or the Vite proxy) to log in. Cannot run on Vercel alone. |
| PUBLIC_LOOKUP | High | `0003` grants `login_alias(text)` to `anon`: an unauthenticated lookup that returns the internal sign-in alias for real IDs and a different-looking fake one for unknown IDs. This is exactly the "insecure public account lookup" you ruled out. Replace, do not reuse. |
| AUTH_SCHEMA_WRITES | Medium | `_bp_kill_login` writes directly into Supabase's managed `auth` tables. Internals can change between Supabase releases. Use the Auth Admin API from an Edge Function. |
| TERMINAL_ADMIN | High (requirement gap) | Creating/resetting accounts needs a terminal and the service-role key (`supabase-admin.mjs`, `npm run auth:*`). |
| RATE_LIMIT | Medium | Lockout is per account only: anyone can lock any known account for 15 min; no per-IP throttle. |
| ENUMERATION | Medium | `login()` returns 403 `SETUP_REQUIRED` before checking a password, confirming an ID exists. |
| DEAD_FLOW | Low | Login still shows "Forgot password?" (needs an owner-issued reset code) but no screen can issue one now; setup/reset-code routes still live on the server. Two onboarding systems coexist. |
| MONEY_TYPE | Medium | Node store keeps rates as `REAL` (binary float). Supabase schema correctly uses `numeric`. |
| ID_COUPLING | High | Records reference people by editable User ID text. Change User ID rewrites records only in the Owner's browser (`renameUserLocal`); an employee's own device keeps the old ID, so `listTxs` (`empId===u.id`) no longer matches and their history disappears. |
| Roster per device | High | `db.users` is filled only from people who signed in on that device (plus the Owner's roster sync). A Manager's employee pickers/lists can be empty or partial. |
| Erase-all button, `initDb` | Medium | `initDb` calls `localStorage.removeItem('bp_db_v1')`; Employees page has "Erase all data". Both are destructive browser deletions; your prompt forbids automatic deletion of browser data during migration. Part 2 must disable them for the migration period. |
| Session | Low | Fixed 12 h expiry, no idle timeout. |

## 1.4 Database and storage audit
- **SQLite (Node)** [code]: tables accounts, sessions, audit, id_history, fuel_rates, rate_history. Mutable audit table. Real file absent from ZIP.
- **Supabase SQL** [code, unverified]: 0001 has profiles, fuel_types, fuel_rates, transactions (append-only), corrections, audit_log (append-only) and idempotent `create_transaction` / `set_fuel_rate`. 0002 adds must-change flag. 0003 adds status model, employee_profiles, user_code_history, account_audit, owner functions.
  - Missing tables (SCHEMA_COVERAGE): attendance (+breaks, corrections), shift assignments, deliveries, tank dips, expenses, reconciliations, nozzle readings, settings, nozzles/dispensers, vehicle & payment lists.
  - `transactions` has no vehicle type, registration or notes column (SCHEMA_GAP), although the UI saves and shows them.
  - `create_transaction` does not validate nozzle-to-fuel or payment/vehicle values; nozzles live only in browser settings.
  - `set_fuel_rate` requires a reason; the Rates screen has no reason field.
  - Rounding parity: JS rounds the entered value to 2 (amount) or 6 (litres) decimals before calculating; the SQL multiplies the unrounded litres. They differ for inputs with more than 6 decimals. Part 2 must make SQL mirror `money.js` and test both with the same vectors.
  - `0002` is not re-runnable (`add constraint` without guard).
- **Browser** [code]: one JSON value `bp_db_v2` (users, rates, rateHistory, txs, att, deliveries, dips, audit, opening, attCorr, shiftHist, nozzleReadings, recon, corrections, expenses, settings) plus `bp_last_route`. IDs like `TXN-000001` are per-device counters (LOCAL_IDS: TXN, DEL, REC, EXP, COR, ATC), so two devices produce clashing IDs and **IDs cannot be used to merge or de-duplicate**.
- **Storage buckets**: none needed today. There are no uploads; Excel/PDF are generated in the browser.

## 1.5 Duplicated, conflicting or unused code
- Two auth backends (Node/SQLite vs Supabase); two Supabase provisioning scripts (`provision-test-accounts.mjs` is superseded by `supabase-admin.mjs`; it also uses guessable aliases `own001@...`).
- Two onboarding mechanisms (setup/reset codes vs temporary passwords).
- Rates exist centrally and again in the browser copy (`syncRates` overwrites local on every poll).
- `src/pages.tsx` exports an older `Attendance` that `pages3.tsx` supersedes (App imports pages3's).
- `package.json` `overrides.rollup -> @rollup/wasm-node` slows builds; harmless on Vercel but should be re-tested.

## 1.6 Missing functionality (against your prompt)
Administrator role + Admin Panel; Admin TOTP 2FA with enrollment, recovery, rate limiting and audit; server-side permission management; security/audit log viewer for security events; application-settings management in the Admin Panel; central storage and RLS for all business data; Supabase Edge Functions; Supabase client in the website; Vercel config (security headers); realtime sync; browser-data backup/export/preview/validate/dedupe/import/reconcile tooling; account import with preserved User IDs; automated tests against real Postgres/RLS; documentation matching reality.

## 1.7 Stale documentation
README, ACCOUNTS.md, AUDIT.md, CLEANUP_REPORT.md and docs/USER_MANAGEMENT.md contain statements that no longer match the code (setup-code flow, "SHA-256 client-side", "79 tests"). Part 2 will replace them with one accurate document set.
