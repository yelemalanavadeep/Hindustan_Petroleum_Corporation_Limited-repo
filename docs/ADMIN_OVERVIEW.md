# Admin Overview Dashboard: implementation and test report

Location: Administrator Console (`/admin.html`) > Platform administration > **Overview** (first tab, default).

## What was added / changed
| File | Change |
|---|---|
| `src/AdminOverview.tsx` | New. The dashboard (KPI cards, activity chart, system status, pending approvals, security alerts, recent activities, recent admin actions, statistics, quick navigation). |
| `src/admin.tsx` | 3 small edits: import, `Overview` tab (default) and its render line. Every existing tab/section is untouched. |
| `supabase/migrations/0020_admin_overview.sql` | New migration (see below). |
| `tests/overview.test.mjs` | Static checks, added to `npm test`. |
| `tests/sql/overview.pglite.mjs` | Runs the migration on a real Postgres engine (PGlite). |
| `tests/ui/overview/*` | Browser tests (Playwright + Chromium) with a data-layer mock fed by fixtures generated from the real SQL. |
| `package.json` | Two script entries (`test:ui:overview`, `test:sql:overview`), `overview.test.mjs` added to `test`. No new dependencies. |

## Data sources (nothing hardcoded)
- `rpc admin_overview_stats` (users total/active/disabled/setup/removed, pending approvals, valid sessions, 24 h sign-ins, failed sign-ins, 7 d alerts, admins/owners, last event time) and `rpc admin_overview_activity` (7 daily buckets).
- Tables read through existing RLS: `security_events`, `account_audit`, `password_recovery_requests` (+ embedded `profiles` name/role).
- A section the signed-in admin has no permission for is omitted by the database and shown as "No access" (no error, no query for tables without permission).

## Migration 0020 (required)
1. Adds `profiles`, `security_events`, `account_audit`, `password_recovery_requests` to the `supabase_realtime` publication (RLS still filters what each subscriber receives).
2. Defines a valid session as one without a past `auth.sessions.not_after` (read defensively). `admin_list_sessions` and `admin_security_summary` keep identical signatures, grants and keys; only expired sessions are no longer counted.
3. Adds `admin_overview_stats()` and `admin_overview_activity(int)`: `security definer`, require `bp_is_aal2()` plus the relevant `platform.*` permission, granted to `authenticated` only.
No table, policy, role or business-permission is created, altered or dropped. Safe to re-run.

## Refresh behaviour
Realtime change on the four tables triggers a debounced re-read (about 0.6 s; bursts collapse into one pass). Also a 30 s poll while the tab is visible (needed for sessions, which cannot be streamed, and as fallback if realtime drops), refresh on tab focus and on reconnect, and a manual Refresh button. System status reports whether realtime is connected.

## Tests performed
| Suite | How to run | Result |
|---|---|---|
| Unit/static (`npm test`, includes 6 overview checks) | `npm test` | 93 pass / 0 fail |
| SQL on real Postgres engine (PGlite): counts, expired-session filtering, pending approvals, per-permission gating, MFA (aal1) denial, daily buckets, clamping, idempotent re-run, changes after updates | `npm i --no-save @electric-sql/pglite && npm run test:sql:overview` | 33 / 33 |
| Browser (Chromium): counts vs DB output, lists, chart + 5 series tabs, system status, all 6 KPI + 4 card + 7 quick-nav links, realtime refresh (4 tables, debounce, new rows appear), 30 s poll, realtime-down status, loading, empty, error + Retry, permission-limited admins (recovery-only, security-only, none/aal1), responsive at 320/375/768/1280/1920 px (no horizontal scroll, KPI grid, tap targets) | `npm run test:ui:overview` | 102 / 102 |
| Production build (`vite build`, both entry pages) | `npm run build` | OK |
| Type-check | `npx tsc --noEmit` | 24 errors, all in `App.tsx`/`admin.tsx` lines not edited here; 0 in `AdminOverview.tsx` (count unchanged from before this work) |

## Not verified here (needs your environment)
- Migration 0020 on your real Supabase project (tested on a PGlite stub of the tables, not the live schema). Run on staging first.
- Realtime delivery from the hosted Supabase service (tested with a mock channel; subscription list and refresh logic are verified).
- The existing Control Center browser test (`npm run test:ui`) was not re-run: it needs a Node Playwright install that is not available in this environment. No Control Center file was modified.
- Owner/Manager/Accountant/Employee behaviour: unchanged by construction (migration touches no policy or permission; only admin.tsx and the new component changed). No live sign-in as those roles was performed.

## Steps to deploy
1. `supabase db push` (applies 0020). No new Edge Functions, secrets or environment variables.
2. Deploy to Vercel as usual (`npm run build`, output `dist`); `vercel.json` and `vite.config.ts` are unchanged.
