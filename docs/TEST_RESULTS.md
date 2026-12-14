# Test results (honest status)
Environment used to prepare this ZIP: no network, no Postgres, no Deno, no Supabase, no browser.
## Tested successfully (executed here)
- `npm test`: money rules and 14 static checks (no secret key / localhost / SQLite in frontend, no business data in localStorage, RLS and service-only function grants present, every function uses the shared auth module, no browser-supplied rate, SQL money maths equals money.js vectors).
- Syntax check of all TS/TSX/JS and Edge Function files: 0 errors.
- Node `--check` of scripts and tests.
## Written but NOT executed (need your staging Supabase): `npm run test:e2e` (12 scenarios)
Admin wrong password / wrong MFA / aal1 rejected; role logins and Owner without platform rights; setup code single use; enumeration equality; owner-only rates, latest-rate use, historical rate unchanged, 10 parallel same-key sales = 1 row, browser rate ignored; cross-employee isolation, spoofing, direct table/RPC writes, admin endpoints by normal users, self-promotion, locked permissions; audit immutability; attendance/delivery/dip/expense/correction/shift permissions; full recovery incl. wrong, reused, expired token, session revoke, audit; deactivation with live token; rate limiting, CORS, SQL-injection strings; token hashes only; Realtime delivery of a real row change between two sessions.
## NOT tested at all
`npm install`, `vite build`, SQL migrations on real Postgres, Edge Function runtime, Realtime in the UI, multi-device behaviour in browsers, conflicting-edit and connection-interruption behaviour (design: server is last-writer authority, writes are idempotent/validated, cache re-syncs on reconnect, `online` event and 30-60 s poll), CSRF (not applicable: bearer-token API, no cookies), exports (xlsx/pdf code unchanged from original), Vercel deployment, Admin recovery-code flow, account import and data import (need real data).
## Blocked by missing data
Original `data/auth.sqlite` and old browser data: nothing migrated, no results claimed.
## Acceptance status
Implemented: all code and docs. Verified: only static checks above. Acceptance criteria that require a live system (build, login flows, realtime, RLS) are UNVERIFIED until you run the build and `test:e2e` on staging.

## Fix pass (after review)
- Fixed: sign-in did not load the session before routing (login would have looped). Policies in 0004/0007 are now re-runnable (drop-if-exists). tsconfig limited to src (Edge Functions are Deno). Still unexecuted against a live Supabase; see above.
