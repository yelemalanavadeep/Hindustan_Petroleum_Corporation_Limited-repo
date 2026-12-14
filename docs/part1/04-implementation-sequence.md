# 4. Exact implementation sequence

## Part 2 (build, in this order; each step ends with tests and a runnable ZIP)
1. Safety first: disable the destructive browser paths; add browser-data export (backup) to the current app.
2. Consolidated SQL migrations: identity/security tables, ADMIN role, permissions, then business tables, append-only triggers, RLS, restrictive aal2 policies, money functions with shared test vectors, SQL test files.
3. Edge Functions: `auth-login` with throttling and uniform errors; Admin functions; `bootstrap-admin`; MFA recovery. Deno-side unit tests where runnable.
4. Frontend data layer: replace `src/db.ts` localStorage with a Supabase-backed layer, keeping the same exported function names and permission semantics so pages stay unchanged. Add `@supabase/supabase-js`.
5. Login and routing via `auth-login`; forced password change; Admin MFA enrolment/verification screens (same visual style).
6. Admin Panel at `#/admin` reusing the Account Management component and styles; add roles, permissions, MFA management, security/audit log, app settings, account import.
7. Realtime subscriptions (rates first).
8. Migration tooling: account export script, account import, business-data export/preview/stage/reconcile/commit screens.
9. Remove the `/api` proxy dependency and mark `server/` as legacy; replace stale docs with one accurate set; keep `npm run dev`.
10. Tests: keep all 81 existing tests; add money parity, RLS matrix (every role x every table), edge-function authorisation tests, migration dedupe tests.

## Part 3 (deploy)
One-time dashboard work (cannot be automated away): create staging and production Supabase projects; run migrations; set function secrets (`BOOTSTRAP_TOKEN`); deploy functions; set JWT expiry and enable TOTP MFA in Auth settings; create the Vercel project with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; set the Supabase Auth site URL/redirect to the Vercel domain; run `bootstrap-admin`; sign in, enrol TOTP, save recovery codes; create a second Admin; import accounts; hand out temporary passwords. Then staging acceptance run, production cutover, backups (enable daily backups; PITR depends on plan), monitoring, rollback plan.

## Acceptance gates before Part 2 is called done
No service-role key in any bundled file (automated grep over `dist/`); every route and API denies other roles (matrix test); money parity tests green; a staging run on a real Supabase project by you or with you.
