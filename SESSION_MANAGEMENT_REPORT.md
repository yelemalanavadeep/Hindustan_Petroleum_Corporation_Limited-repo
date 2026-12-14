# Stage 5: Advanced Session Management

## Where it is
* **My Sessions** in the menu (all roles; Admins: Admin Dashboard > My sessions).
* **Admin Dashboard > Security monitoring > Active sessions** (all accounts) with **Session history** and **Suspicious activity**.
* **Account Management > Sessions** (Owner/Admin, one account).

## Implemented
- View all active sessions, with device, browser, system, masked network, signed-in time, last active, expiry, two-step status.
- Current session is identified from the signed token's session id and marked "This device".
- Revoke one session; revoke all other sessions; (Admin) sign an account out everywhere. All of it is deleted **on the server**; the old access token is refused by every Edge Function and by Postgres row-level security.
- Session history (180 days) with why each session ended, including every existing forced sign-out (password change, disable, role change, recovery, MFA reset).
- Suspicious activity: new device, new network, failed sign-ins before sign-in, automated clients, many sessions, Admin session that never finished two-step. Warnings go to the security log.
- Permissions and MFA: own sessions for any live account; other accounts need `platform.security` or manage-permission; Admins need aal2 and a fresh authenticator code to end sessions; other accounts confirm their password.
- Reused existing code: `_bp_kill_sessions`, `bp_revoke_session`, `bp_revoke_sessions`, `auth-session`, `admin-accounts`, `auth-login`, the data-backup MFA-freshness rule, the security log and audit log. No new Edge Function.

## Fixed along the way
* Supabase Auth, called from the `auth-login` function, records the server's browser/address, so the existing sessions list showed meaningless device data. The real browser is now recorded at sign-in.
* Password re-checks in Export/Erase and Restore created a real session each time (invisible before, would now appear as an unknown session). They now end it immediately.

## Files
New: `supabase/migrations/0025_session_management.sql`, `supabase/functions/_shared/sessions.ts`, `src/Sessions.tsx`, `docs/SESSION_MANAGEMENT.md`, `tests/sessions.test.mjs`, `tests/sql/sessions.pglite.mjs`, `tests/ui/sessions/`.
Changed (additive): `_shared/core.ts` (session check in `authenticate`, `freshMfa`, `trackSession`, `passwordSignIn(..., keep)`), `auth-login`, `auth-session`, `admin-accounts`, `data-erase` and `data-backup` (one argument each), `src/admin.tsx`, `src/App.tsx`, `src/auth.js`, `package.json` (scripts), test stubs `tests/sql/{supabase-stub,edge-runtime}.mjs` (Auth now behaves like Supabase for sessions).

## Install (in this order)
1. `npm run db:push` (0025).  2. `npm run functions:deploy`.  3. Deploy the web app.
