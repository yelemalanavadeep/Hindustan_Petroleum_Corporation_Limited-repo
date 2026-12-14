# 2. Proposed architecture: Vercel (frontend only) + Supabase (everything else)

No other backend, host or database. The service-role key exists only as an Edge Function secret (Supabase provides it to functions as an environment variable). It is never in the browser, in `VITE_` variables, in SQL or in git.

```
Browser (existing React UI, unchanged look)  --HTTPS-->  Vercel (static build, security headers)
   |  supabase-js (anon/publishable key)           |
   |-- Auth session (JWT) ------------------------>  Supabase Auth
   |-- reads / realtime (RLS enforced) ---------->  PostgreSQL (single source of truth)
   '-- privileged actions --> Edge Functions ---->  service-role calls: Auth Admin API + SQL
```

## 2.1 Principles
1. PostgreSQL is the only store of business and security data. Browser storage keeps at most a remembered route.
2. Every write goes through a `SECURITY DEFINER` SQL function or an Edge Function that derives identity from the verified JWT and the live `profiles` row. Roles, User IDs, owners and permissions sent by the browser are ignored.
3. RLS on every table; no table grants to `anon`; no direct INSERT/UPDATE/DELETE grants to `authenticated` on business tables.
4. Money is `numeric`; money maths is done once, in SQL, mirroring `src/money.js` (policy `v1-half-up-litres6-money2`), proven by shared test vectors.
5. Append-only: transactions, audit and security logs cannot be updated or deleted by anyone.
6. UUID primary keys; the User ID text is an attribute that can change without orphaning data (fixes ID_COUPLING).

## 2.2 Authentication: User ID + Password on Supabase Auth
Supabase Auth signs in with email or phone, so each account gets an **internal alias** (`<random-uuid>@login.bharath-petroleum.invalid`). The alias is random, never derived from the User ID, never shown, and not selectable by any client role (column excluded from every grant and view).

Login flow (`auth-login` Edge Function, the only door for password login):
1. Browser sends `{userId, password}`. Nothing else, no role.
2. Function normalises the ID, applies throttling (per IP hash and per User ID, stored in `auth_attempts`), looks up the alias with the service role.
3. It performs the password sign-in against Supabase Auth server-side. Unknown ID, wrong password, disabled and deleted all return the **same** message and similar timing (fixes ENUMERATION and PUBLIC_LOOKUP). A dummy hash check runs for unknown IDs.
4. On success it reads the *live* profile (status, role, must-change flag), refuses non-ACTIVE accounts, writes a security event, and returns the session tokens plus `{id, userId, name, role, mustChange, needsMfa}`. The browser calls `supabase.auth.setSession`.
5. UI routes by the server-returned role: OWNER, MANAGER, ACCOUNTANT, EMPLOYEE to their existing dashboards; ADMIN to the Admin Panel.
Every RLS policy re-reads `profiles` (as `app_role()` already does), so disabling an account blocks API access immediately, even with an unexpired JWT. Set a short JWT expiry (about 15-60 min) so tokens also die quickly.
Defence in depth: because aliases are random and unpublished, calling Supabase password sign-in directly is not practical; Supabase's own rate limits still apply.
Rejected alternatives: a public `login_alias()` RPC (enumeration), alias = `userid@domain` (guessable), custom JWT minting outside Supabase Auth (extra attack surface).

## 2.3 Roles, permissions, Admin Panel
- `profiles.role` becomes `OWNER | MANAGER | ACCOUNTANT | EMPLOYEE | ADMIN` (existing four names unchanged).
- ADMIN opens a separate panel (`#/admin`), not another role's dashboard. ADMIN has no policy on business tables (least privilege). OWNER keeps today's Account Management page.
- A `role_permissions` table seeded with exactly today's matrix; `has_permission(key)` is used by SQL functions. Admin can adjust only non-locked keys; locked invariants (owner-only rate change, append-only logs, admin-only account administration) cannot be edited from any UI.
- An Admin cannot disable, demote or delete the last active ADMIN or OWNER (server-enforced).

## 2.4 Admin two-step authentication (TOTP)
Verified fact: none exists today. Design on Supabase MFA (TOTP, `aal2`):
- Admin accounts are created with MFA *required*. After password login (aal1) the only reachable screen is enrolment: QR code/secret, then verification of the first code (Supabase `mfa.enroll` / `challenge` / `verify`). Success promotes the session to `aal2`.
- Enforcement is server-side: Admin Edge Functions reject any JWT whose `aal` claim is not `aal2`; RLS on admin-visible tables adds a **restrictive** policy `(select auth.jwt()->>'aal') = 'aal2'` (restrictive is essential, otherwise policies OR together). Normal roles never see MFA unless the Admin later turns on an optional per-role requirement.
- Recovery: Supabase's MFA docs list enrol/challenge/verify/unenrol but I found no built-in recovery codes, so the design adds them: 10 single-use random codes shown once, stored only as SHA-256 hashes (high-entropy, so a fast hash is acceptable), spent through `admin-recovery` (needs password + code), which removes the factor via the Auth Admin API, forces re-enrolment and logs it. Break-glass: a second Admin, or the Supabase dashboard, can reset a factor. Single point of failure avoided by requiring at least 2 Admin accounts before MFA is enforced for all.
- Rate limiting: Supabase's verify limits plus our own `auth_attempts` counters; lockout events go to `security_events`.
- Session protection: aal2 required for every Admin action, short JWT lifetime, client idle sign-out (15 min), refresh-token rotation (Supabase default), audit of every admin login, MFA change and recovery use.
- No bypass: ADMIN accounts cannot use any path that yields aal1-only access to admin data; `auth-login` for an ADMIN returns `needsMfa` and the Admin Panel guards on `aal2`.

## 2.5 Permission matrix to preserve (taken from `src/db.ts`)
| Action | Allowed |
|---|---|
| Record sale, clock in/out, breaks, attendance correction request, correction request, close own shift | EMPLOYEE |
| Fuel delivery, tank dip, nozzle reading, mark leave/absent, review recon/corrections/attendance corrections, assign shift/nozzle | OWNER, MANAGER |
| Add expense | OWNER, MANAGER, ACCOUNTANT; edit: OWNER, ACCOUNTANT |
| Change fuel rate, settings, lists, add fuel/nozzle, preferences, account management | OWNER |
| Read transactions | OWNER, MANAGER, ACCOUNTANT (all); EMPLOYEE (own) |
| Read attendance | OWNER, MANAGER (all); EMPLOYEE (own) |
| Create/administer all accounts, roles, MFA, security logs, app configuration | ADMIN (and the Owner's existing account page) |

## 2.6 Data model (all UUID keys, `created_at`/`created_by` on every row)
Identity/security: `profiles` (+ADMIN, status, must_change, hidden login_alias), `employee_profiles`, `user_code_history`, `role_permissions`, `account_audit`, `security_events`, `auth_attempts`, `admin_recovery_codes`.
Business: `fuels`, `fuel_rates` (history), `dispensers`, `nozzles`, `vehicle_types`, `payment_methods`, `transactions` (add vehicle_type, registration, notes, nozzle FK, payment FK, display number), `corrections`, `attendance`, `attendance_breaks`, `attendance_corrections`, `shift_assignments`, `fuel_deliveries`, `tank_dips`, `nozzle_readings`, `shift_reconciliations`, `expense_categories`, `expenses`, `app_settings` (typed keys), `audit_log`.
Migration: `import_batches`, `import_rows` (staging with fingerprint and status).
Display IDs (`TXN-000123`) come from a database sequence, never a per-device counter.

## 2.7 Edge Functions (privileged operations)
`auth-login`, `bootstrap-admin` (one-time), `admin-create-account`, `admin-reset-password` (temporary password, forced change), `admin-set-status`, `admin-set-role`, `admin-change-user-id`, `admin-delete-login`, `admin-delete-access`, `admin-revoke-sessions`, `admin-mfa-reset`, `admin-recovery`, `admin-import-accounts`, `import-stage`, `import-commit`. Each: verify JWT, read live profile, require ADMIN + `aal2` (or OWNER where today's Owner page needs it), validate input, act, audit.

## 2.8 Realtime, Storage, hosting
- Realtime: subscribe to `fuel_rates`, `transactions`, `corrections`, `attendance`, reconciliation and stock tables; RLS applies to change events, so employees only receive their own rows. Rates must update on open screens without the 30 s polling.
- Storage: not needed now (no uploads). Add a private bucket only if receipts or attachments are introduced later.
- Vercel: static build; HashRouter means no rewrite rules are needed; add `vercel.json` with CSP, HSTS, X-Frame-Options, Referrer-Policy. Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` only. `npm run dev` keeps working against the same Supabase project; the `/api` proxy and `server/` are retired (kept in the ZIP, unused, until you confirm the cutover).
