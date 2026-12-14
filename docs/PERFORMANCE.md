# Performance report

## Found and fixed
| Problem | Change |
|---|---|
| Sign-in/session restore checked each permission one after another (about 30 sequential database calls) | Checked concurrently (auth-session) |
| Every signed-in Edge Function verified the token, then loaded the profile | Both run together (_shared/core.ts) |
| Three login bookkeeping writes ran in a row | Run together (auth-login) |
| Row-level security re-ran permission functions for every row | Evaluated once per query, same rules (0015) |
| Sign-in button became active again while the dashboard was still loading | Stays busy |

## Already in good shape (unchanged)
Screens and charts load on demand, large tables page in parallel, realtime changes are merged,
duplicate sales are blocked by idempotency keys, and the main filter columns are indexed (no new indexes).

## Not changed
The app downloads all transactions at start because stock and totals are calculated in the browser.
This will be the largest cost as data grows. Moving totals into the database is a bigger change.

## Measurements
No live timings have been taken. To measure, before and after deploying:
1. Browser DevTools > Network (disable cache). Sign in; note the time of `auth-login`, `auth-session`, and when the dashboard appears.
2. Supabase SQL editor: run `supabase/tests/rls_timing.sql` and note "Execution Time".

## Deploy (staging first)
1. Take a database backup.
2. `npm run db:push` (applies every migration not yet applied, including 0013, 0014 and 0015).
3. `supabase functions deploy --no-verify-jwt`
4. `npm run build`, then deploy the site.
5. Sign in as each role and check each sees the same records as before.
