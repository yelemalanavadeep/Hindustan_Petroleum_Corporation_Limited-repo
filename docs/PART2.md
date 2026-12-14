# Part 2: Supabase backend + Admin Dashboard

## What changed
- `supabase/migrations/0004_backend_core.sql` (roles incl. ADMIN, permissions, overrides, security tables, business tables, RLS, Realtime), `0005_backend_functions.sql` (all privileged SQL, service-role only), `0006_seed_reference.sql` (Petrol/Diesel, nozzles, default settings, MFA code helpers). Existing 0001-0003 tables are reused (profiles, fuel_types, fuel_rates, transactions, corrections, audit_log, account_audit...).
- 12 Edge Functions in `supabase/functions/` sharing ONE auth/validation module (`_shared/core.ts`): auth-login, auth-session (verify/logout/change password), auth-credential (recovery request, setup/recovery completion), admin-accounts, admin-permissions, admin-recovery, admin-mfa, audit-log, fuel-rates, transactions, business-ops, bootstrap-admin.
- Frontend: `src/api.ts` (client, publishable key only), `src/db.ts` (Supabase read cache + Realtime + async writes), `src/auth.js`, `src/admin.tsx` (Admin Dashboard, MFA gate, shared account panel), existing pages kept and switched to async saves.
- Old Node/SQLite server and its tests moved to `legacy/` (not used in production; `npm run server` removed). `localStorage` now holds only the last visited route (and the Supabase auth token).

## Security model
- Writes: browser -> Edge Function (verifies JWT, live profile, MFA aal2 for admins) -> `bp_*` SQL function that takes the verified actor id and re-checks permission. `bp_*` are executable by `service_role` only.
- Reads: RLS using `has_permission()`; deactivation bites immediately even with an unexpired token. Security tables need aal2 (restrictive policies).
- Fuel rate: never sent by the browser; DB picks latest effective rate, rejects if none; sale stores rate snapshot + calc version; idempotency key unique.
- Passwords: only in Supabase Auth (bcrypt). Admins cannot read them. Setup/recovery use 100-bit random single-use codes stored as SHA-256 only, expiring (setup 72h, recovery 60 min), 5 wrong tries kill the code, rate limited per User ID and per IP hash, all sessions revoked on completion.
- Owner has business permissions + `accounts.manage_staff` (staff roles only). Platform permissions (`platform.*`), `rate.change`, `settings.manage` are locked and not editable in any UI. Last active ADMIN/OWNER cannot be disabled/demoted.

## Deploy (once)
1. Create a Supabase project. Enable Auth > MFA (TOTP). Disable email signups.
2. `supabase link`, then `supabase db push` (runs 0001-0006).
3. Secrets: `supabase secrets set BP_HASH_PEPPER=$(openssl rand -hex 32) ALLOWED_ORIGINS=http://localhost:5173,https://YOUR-APP.vercel.app BOOTSTRAP_TOKEN=$(openssl rand -hex 32)`
4. `npm run functions:deploy` (functions verify callers themselves, so `--no-verify-jwt`; this is what supports the new publishable/secret keys).
5. Create first admin: `curl -X POST https://<ref>.supabase.co/functions/v1/bootstrap-admin -H "x-bootstrap-token: <BOOTSTRAP_TOKEN>" -H "apikey: <publishable>" -d '{"userId":"ADMIN01","name":"Your Name"}'`. Open the app > "I have a setup code" > set password > enrol authenticator > save recovery codes. Then `supabase secrets unset BOOTSTRAP_TOKEN`.
6. In the Admin Dashboard create the OWNER, then Owner creates staff. Existing passwords cannot be migrated (old scrypt hashes); User IDs are kept, passwords set again via setup codes.
7. Vercel env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Add the Vercel URL to Supabase Auth > URL Configuration and to `ALLOWED_ORIGINS`.
Local: `cp .env.example .env.local`, `npm install`, `npm run dev` (same Supabase project).

## NOT verified in my environment (no network, Postgres, Deno or Supabase)
`npm install`/`vite build`, the SQL migrations, the Edge Functions and Realtime were never executed. Verified: 14 passing static tests (`npm test`, including SQL money rules vs `money.js` vectors), and 0 TypeScript syntax errors across all source and function files. Run `npm install && npm run typecheck && npm run build`, apply migrations to a staging project first and expect to fix small issues.

## Known limits
- Dashboard loads all rows (paged 1000 at a time); for very large history add date windows.
- Receipts are stored as <=300 KB text in `expenses`; move to Storage later.
- "Erase all data" is intentionally disabled (append-only records); use Supabase backups/PITR.
- Accountant dashboard shows 0 for attendance counts (no attendance permission, as in the permission matrix).
- Business day/attendance times use Asia/Kolkata on the server.
