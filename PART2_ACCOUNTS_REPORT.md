# Part 2 - User, Admin & Security Management (completion report)

Built on the existing system: same Supabase Auth, `profiles`, `permissions` / `role_permissions` / `user_permission_overrides`, `account_audit`, `security_events`, `credential_tokens`, `password_recovery_requests`, same Edge Functions and the same Admin Dashboard (`/admin.html` > Platform administration). **No new tables, no second auth system, no second permission model.**

## What already existed (kept as is)
Account create/edit/disable/enable/delete-login, User ID change with history and permanent reservation, one-time setup and recovery codes (SHA-256 only, expiring, 5 tries, single use), Owner approval of staff recovery, session revocation, role matrix, per-user overrides, MFA (TOTP + recovery codes), last-Admin/Owner guard, append-only audit and security logs.

## What was missing and is now implemented
| Requirement | Gap found | Fix |
|---|---|---|
| Separate login for each extra Admin | `/admin.html` accepted only an email; Admins created in the dashboard have none | Console signs in with **User ID or email** (same `auth-login` throttling/audit/MFA) and has **"I have a setup code"** first-time setup |
| Individual permissions per Admin | Platform permissions were locked for everyone, Admin rows had no Permissions button | New locked permission `platform.admins`; platform.* overrides honoured **only on ADMIN-role accounts**; Permissions modal for Admins (deny e.g. only security monitoring); cannot edit your own; at least one Admin always keeps account/Admin/permission management |
| Owners must not create/modify Admins | Relied on `platform.accounts` | Every manage/create/promote/reset/MFA-reset on an ADMIN target now needs `platform.accounts` **and** `platform.admins` (Owner has neither, enforced in SQL and Edge Function) |
| Protect last Admin/Owner | Check could race (two Admins disabling each other at once) | Advisory-lock serialised guard |
| Generate User IDs | Only employees (EMP001...) | Suggested ID for every role (OWN001, MGR001, ACC001, EMP001, ADMIN002...); blank = generated; "use it" link |
| Restore accounts | Only indirectly via setup code | **Restore** button for deleted/removed accounts (one-time setup code, roster restored, old password stays dead) |
| Edit details | Phone could not be cleared; role/shift edits not fully audited | Fixed (`''` clears), shift validated, events logged |
| Account info | Last login only | **Details** modal: created/by, last sign-in, last activity, active sessions, MFA enrolled, failed logins 24h, open recovery requests, unused setup code, previous User IDs, overrides |
| Roles & permissions UI | Flat list | Grouped by section with action type, role filter, search; effective value shown in the per-user modal |
| Recovery history | Minimal | Status filter, search, type, name/role, decided-by, completed time |
| Security dashboard | Basic lists | Overview cards, categories (logins, failed, account changes, passwords/recovery, roles & permissions, session revocations, MFA), severity, User ID, text search, date range, click-for-detail, load more, **CSV export** (formula-safe), per-session and "sign out everywhere", disabled/pending accounts tab |
| Audit log | Text search only | Category, actor/account, dates, detail view, CSV |

## Files
New: `supabase/migrations/0019_account_security_mgmt.sql`, `supabase/tests/account_mgmt_checks.sql`, `tests/account-mgmt.test.mjs`, this report.
Modified: `src/admin.tsx`, `src/AdminPortal.tsx`, `supabase/functions/admin-accounts/index.ts`, `supabase/functions/admin-mfa/index.ts`, `package.json` (test list, `test:sql`), `README.md`.
Not touched: design/CSS, business modules, dashboards, money/attendance logic, other migrations and functions.

## Database changes (0019, additive, safe to re-run)
Permission `platform.admins` (locked, ADMIN role). Replaced in place: `bp_has_perm`, `bp_can_manage`, `_bp_guard_last`, `bp_create_account`, `bp_update_account`, `bp_change_user_code`, `bp_set_overrides`, `bp_login_requests`, `admin_list_sessions` (adds session/profile id). New: `bp_suggest_code`, `bp_restore_account`, `bp_account_details`, `bp_revoke_session`, `_bp_guard_admin_caps`, `admin_security_summary`. All `bp_*` stay service-role only; the two `admin_*` browser RPCs check `platform.security` AND an MFA (aal2) session. No data deleted or rewritten.

## Deploy
1. `supabase db push` (or run `0019` in the SQL editor after 0001-0018).
2. `npx supabase functions deploy admin-accounts admin-mfa --no-verify-jwt` (or `npm run functions:deploy`).
3. Redeploy the frontend (Vercel). No new env vars or secrets.
4. Existing Admins automatically receive `platform.admins` through the ADMIN role.

## Tests actually run
| Test | Result |
|---|---|
| All 19 migrations applied in order to a real PostgreSQL 16 (Supabase `auth` schema stubbed) | applied without error |
| `supabase/tests/account_mgmt_checks.sql` (72 assertions): Owner/manager cannot create, edit, disable, rename, revoke, reset or override Admins or promote anyone; Admin creates second Admin (generated ID, setup pending, MFA required, no rights until setup, one-time code hash only); last Admin/Owner protected; disabled Admin loses rights at once; per-Admin platform permission deny/restore; overrides blocked on Owner/employee/locked; no lock-out; role-level locked perms immutable; User ID change + history + reuse blocked; phone clear; single and full session revoke; disable/enable/delete/restore/new-password cycle; recovery approve (Owner for staff only, never own or Admin requests), wrong/valid/reused code, sessions revoked, request COMPLETED; details payload has no secrets; audit/security rows written and append-only; RLS: security data needs permission + MFA, Owner cannot read Admin rows | all pass |
| `npm test` | 87 / 87 pass (78 existing + 9 new) |
| `tsc --noEmit` | same 24 pre-existing errors as the uploaded project, none new (`App.tsx` lazy-loader typing, `MfaGate` factor typing) |
| `vite build` | succeeds |
| `deno check` on the two edited Edge Functions | passes |

## Not verified here (be honest)
- Edge Functions were type-checked, not executed against a live Supabase project; real Auth behaviour (TOTP enrolment, `auth.sessions`/`refresh_tokens.session_id` column on your GoTrue version, `ban_duration`) needs a staging run. `bp_revoke_session` uses `auth.refresh_tokens.session_id`; if your Auth version lacks that column, the call returns an error and "End session" will not work (sign-out-everywhere still does).
- Browser UI was compiled but not clicked through (no Supabase backend here, and the existing Playwright harness covers only the Control Center).
- MFA, login throttling and session revocation depend on Supabase Auth itself; the SQL stub only models the tables.
- An Admin who sets a password for someone ("Set password") knows that password until the person changes it; prefer one-time setup codes.
## Suggested manual smoke test on staging
Create an Admin with a setup code > open `/admin.html` > "I have a setup code" > sign in with the User ID > enrol MFA > deny that Admin `platform.security` from the first Admin > confirm the Security tab is refused > sign in as Owner and confirm Admin rows are invisible and Admin actions fail.
