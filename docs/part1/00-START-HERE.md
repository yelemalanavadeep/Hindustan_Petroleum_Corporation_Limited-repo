# BHARATH PETROLEUM - Part 1 deliverable (audit, architecture, migration plan)

Scope: Part 1 of the 3-part master prompt only. **No application code was changed.** Part 1 adds documents, one read-only audit
script (`npm run audit:part1`) and its test. The website behaves exactly as before.

## What was verified, and how
| Evidence | Result |
|---|---|
| Every file in the ZIP read (src, server, scripts, tests, 3 SQL migrations, docs) | done |
| `npm test` on the untouched project | 81 passed, 0 failed (docs claimed 79) |
| All 9 files in `src/` parse as valid TypeScript/JSX | yes (syntax only) |
| `npm run audit:part1` (21 findings, re-checkable any time) | `docs/part1/01-audit-report.md` quotes it |
| Supabase facts used in the design (bcrypt/argon2-only hash import, TOTP + `aal2` claim, restrictive RLS for MFA) | checked against Supabase docs |

## What could NOT be verified here (no network, no Postgres, no browser)
- `npm install` / `vite build` were not run, so the UI was never compiled or opened.
- The SQL migrations were not executed. They were reviewed by reading only.
- Nothing was run against a real Supabase or Vercel project.
- The real `data/auth.sqlite` is not in the ZIP. No account has been migrated or can be claimed as migrated.

## The five things you most need to know
1. **There is no Administrator role and no separate Admin Panel in this project.** Roles are OWNER, MANAGER, ACCOUNTANT, EMPLOYEE.
   The nearest thing is the Owner-only "Account Management" page (`/accounts`). Your prompt assumes an existing Admin Dashboard; it must be created in Part 2.
2. **There is no two-step authentication anywhere** (code, SQL, scripts). `docs/OPERATIONS.md` lists it only as a plan.
3. **All business data (sales, attendance, stock, expenses, reconciliation...) lives in each browser's localStorage.** Only logins and fuel rates are central today. Another device sees none of it.
4. **The site is not online-capable today.** It calls a local Node server (`/api/...`) and the Vite dev proxy. Supabase is not used by any frontend file.
5. **Old passwords cannot be moved to Supabase.** Existing hashes are Node `scrypt`; Supabase imports only bcrypt/argon2. Same User IDs are kept, passwords are set again.

## Files
- `01-audit-report.md` - architecture, functionality inventory, auth/security audit, database/storage audit, missing functionality
- `02-supabase-architecture.md` - proposed Vercel + Supabase design, auth, Admin 2FA, schema, RLS, Edge Functions
- `03-migration-plans.md` - database, account and business-data migration
- `04-implementation-sequence.md` - exact order for Part 2 and Part 3, and the one-time dashboard steps

## Defaults I will use in Part 2 unless you say otherwise
- New role `ADMIN` with its own panel at `#/admin`. The Owner keeps today's Account Management page (no feature removed, dashboards not merged).
- Admin has no access to sales/stock/expense data (least privilege). Owner keeps all current business permissions.
- Existing permission rules stay exactly as in `src/db.ts` (see section 2.5 of the architecture file).
