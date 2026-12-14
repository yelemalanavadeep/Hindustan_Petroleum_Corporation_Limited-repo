# Stage 4: System Health Monitor

## Where it is
Admin Dashboard > **System health** (shown to Admins with the security monitoring permission; two-step verification required, enforced on the server).

## Implemented
- **Supabase connection**: server settings present and valid (booleans only), project gateway reachable with timing.
- **Database connectivity**: a real query, the data API, required tables/functions present, row-level security on every table, and a real write (each run is saved).
- **Edge Functions**: all 20 functions are asked to start and answer a harmless preflight (nothing executes). Missing, failing, slow or gateway-rejected functions are named, with the deploy command when one is missing.
- **Authentication service**: Auth health endpoint, and whether the server key is accepted by Auth.
- **Recent errors and failures**: every Edge Function now records its own HTTP 5xx failures (function name, code, status; 30 days). Also failed sign-ins, security alert counts and event names.
- **Last successful health check**: stored history (newest 500 runs); shows the last fully healthy run and flags when the latest run was not.
- **Refresh + indicators**: Refresh now, optional 60 s auto-refresh, overall banner (operational / needs attention / critical down), per-area cards, words + symbols + colour (not colour alone).
- **Checked from this browser**: internet, Auth and data API from the admin's own browser, so problems show even if the server check cannot run.
- Also shows database size and backup copy size (answers the "watch database size" note from Stage 3).
- **Security**: responses contain statuses, times and fixed sentences only. No keys, secrets, URLs, versions, user data or raw error text. Rate limited (40 per 10 min). Denied attempts are logged.

## Files
New: `supabase/migrations/0024_system_health.sql`, `supabase/functions/system-health/`, `supabase/functions/_shared/health.ts`, `src/SystemHealth.tsx`, `tests/sql/{health.pglite,net-mock}.mjs`, `tests/ui/health/`, `tests/system-health.test.mjs`.
Changed: `supabase/functions/_shared/core.ts` (additive: failure recording, config status, probe), `src/admin.tsx` (one tab), `supabase/config.toml`, `package.json` (scripts), `tests/sql/edge-runtime.mjs` (additive test helpers), README.

## Tested
| Check | Result |
|---|---|
| Health end to end (all migrations on PGlite, real Edge Function + core code) | 120/120 |
| Browser test of the real dashboard (Chromium, desktop + phone, 5 repeat runs) | 46/46 |
| Existing `npm test` (now includes 4 new static checks) | 111/111 |
| Backup & recovery SQL / browser | 105/105, 17/17 |
| Existing control UI / approval UI | 9/9, 58/58 |
| Existing overview UI | 99/102 (same 3 failures as the untouched project) |
| `npm run build` | passes |
| `tsc` | 24 errors, identical to before; none added |

Failure cases were simulated and reported correctly: missing/failing/slow/unreachable functions, Auth down, rejected server key, project 5xx, database query and write failures, wrong config. Mutation checks confirmed the tests fail when the outage rule is broken or a URL leaks.

## NOT tested: do this on staging
Nothing was run against your real Supabase project. Supabase's network services, Auth and the gateway were simulated. On staging, confirm: (1) all checks show OK; (2) the function preflight returns 204 for every function (if some show a "gateway rejected" warning, redeploy with `--no-verify-jwt`); (3) the Auth server-key check passes with your real secret key.

## Install (in this order)
1. `npm run db:push` (applies 0024).
2. `npm run functions:deploy` (**all** functions: they share `core.ts`, and each only records its errors once redeployed). At minimum: `supabase functions deploy system-health --no-verify-jwt`.
3. Deploy the frontend.

## Limits
- Server errors are recorded only for functions redeployed with this update, and only HTTP 5xx. Supabase platform logs (cold starts, timeouts before our code runs) are not accessible from here.
- Checks verify availability, not correctness of each function's business logic.
- Health history and error records live in the same database (small; trimmed automatically).
