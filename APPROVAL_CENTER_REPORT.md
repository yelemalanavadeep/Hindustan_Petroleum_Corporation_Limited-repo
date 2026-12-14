# Central Approval Center: implementation and test report

## What was built (Parts 1-3)
Admin Dashboard > **Approval Center** (visible only with `platform.recovery`). It works on the project's existing approval queue (login / password-recovery requests, table `password_recovery_requests`); no new tables, no sample data, nothing existing removed.

| Area | Files |
|---|---|
| UI | `src/ApprovalCenter.tsx`; `src/admin.tsx` (tab + `Modal`/`CodeCard` exported) |
| Backend | `supabase/functions/admin-recovery/index.ts` (actions `center`, `stats`, `decide`, `withdraw`) |
| Database | `supabase/migrations/0021_approval_center.sql`, `0022_approval_workflow.sql` |
| Tests | `tests/approval-center.test.mjs`, `tests/ui/approval/*`, `supabase/tests/approval_center_checks.sql` |
| Docs | `docs/APPROVAL_CENTER.md`, this report |

Behaviour: pending / approved / rejected / expired / all filters with live counts, search, sorting, cards, details with approval history, confirmation dialog before every decision, optional admin comment on approval, required rejection reason (>= 5 chars, enforced in SQL), withdrawal of an unused approval, one-time code shown once, loading / empty / error states, live refresh (realtime + 20 s poll + tab focus) of list and statistics.

Security: edge function authenticates, requires MFA session and `platform.recovery` (Owner: staff only); actor id always comes from the verified token; SQL re-checks with `bp_can_decide_recovery` (never your own request). Decisions lock the row and refuse non-pending requests (HTTP 409 with who decided first). A trigger blocks delete, identity changes, re-deciding, altering decider/time, late comment edits, any change to closed rows, and self-decisions. Every decision / withdrawal writes an append-only `account_audit` entry; the history timeline is built from it. Browsers keep read-only access (existing RLS); writes and the new functions are service-role only. No role, permission or policy was changed.

## Problems found and fixed during Part 3
1. A conflict message ("already approved by ADM2") was wiped by the automatic refresh that followed it. Fixed (`reload(quiet, keepErr)`).
2. A caller without permission saw the misleading "No approval requests yet". Now shows "Requests could not be loaded" with the server message.
3. The new integrity guard made `supabase/tests/login_requests_checks.sql` fail (its clean-up forced PENDING to REJECTED with no decider). The test now clears requests with EXPIRED. Application code was not affected: every real code path records a decider.
4. The Approval Center tab was shown to admins lacking `platform.recovery`; it is now hidden and the panel is not rendered.

## Tests performed
| Suite | Command | Result |
|---|---|---|
| All static/unit tests incl. 18 new approval checks | `node --test tests/*.test.mjs` | **107 / 107 passed** |
| Browser tests: real component in headless Chromium, stateful stand-in for the backend applying the 0021/0022 rules | `npm run test:ui:approval` | **58 / 58 passed** |
| Syntax check of changed TS/TSX | TypeScript transpile | 0 errors |

Browser tests cover: fetching pending requests (own request hidden); details dialog; approve with confirmation and comment; reject with reason required (empty and 2-character reasons refused); cancel changes nothing; record status / decider / timestamp / comment / reason; audit entries; history (including approval then withdrawal); filters, search (name, ID, role), sorting, empty states; duplicate decision by a second admin (refused, list refreshed, message kept); withdraw needs a reason; caller without permission; database error, network error, Retry, failed decision keeps dialog open and then succeeds; loading placeholders; live refresh from another admin and a newly arrived request; mobile 375, tablet 768, desktop 1280 (no horizontal scroll, 1 / 2 / 3 columns, buttons >= 40 px, confirm dialog fits the phone).

## What was NOT verified here (please run once on staging)
This workspace has no Postgres, no Supabase project and no internet, so:
- **The SQL in 0021/0022 and the edge function were reviewed and syntax-checked but not executed against a real database.** The "real database" part of verification is the staging script `supabase/tests/approval_center_checks.sql` (employee refused, reasons required, duplicate/conflicting decisions refused with 40001, tamper attempts blocked, history, statistics, withdrawal, audit entries unchangeable, Owner cannot decide an Admin request, `authenticated`/`anon` cannot write or call the functions). It rolls everything back. Expect `ALL APPROVAL CENTER CHECKS PASSED`.
- A full `vite build` / `tsc --noEmit` could not be run (dependencies cannot be installed offline). The component was bundled with esbuild and only the data layer was substituted in the browser tests. Vercel config, `package.json` dependencies and build command are unchanged, so the build should behave as before; run `npm run typecheck && npm run build` once.
- The guard allows comment/reason writes only in the same transaction as the decision, so that rule is covered by review, not by the single-transaction SQL script.

## Required steps
1. `npm run db:push` (or run `0021` then `0022` in the SQL editor; both are re-runnable).
2. Run `supabase/tests/approval_center_checks.sql` on staging.
3. `supabase functions deploy admin-recovery --no-verify-jwt`
4. Deploy the frontend (Vercel, unchanged settings). No new environment variables or secrets.
5. Existing Owner "Login requests" card and "Password recovery" tab keep working; rejections made there do not require a reason.
