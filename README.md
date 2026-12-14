# BHARATH PETROLEUM

Staff app (Owner / Manager / Accountant / Employee) plus a separate **Administrator Console** with the **Website Control Center**.
Backend: Supabase (Postgres + RLS + Edge Functions). Frontend: React 18 + Vite + TypeScript (Vercel).

## Quick start (VS Code)
1. Install Node.js 22.13 or newer. Open this folder in VS Code, then a terminal: `npm install`
2. Copy `.env.example` to `.env.local` and fill ONLY the two public values (project URL and publishable key). Never put a secret/service-role key in any `VITE_` variable.
3. Database: Supabase > SQL Editor, run `supabase/migrations/0001` ... `0019` in order (already-run ones can be skipped; all are safe to re-run). Or `npx supabase link --project-ref YOUR-REF` then `npm run db:push`.
4. Admin user: create a Supabase Auth user (Auto Confirm), edit the email in `supabase/ADMIN_SETUP.sql`, run it. See `OPEN_ADMIN_PANEL.md`.
5. Edge Functions: `npx supabase secrets set ALLOWED_ORIGINS=http://localhost:5173,https://YOUR-APP.vercel.app BP_HASH_PEPPER=<32+ random chars>` then `npm run functions:deploy` (deploys all functions including `site-content`).
6. Run: `npm run dev`. Staff app: http://localhost:5173 . Administrator Console: http://localhost:5173/admin.html (email + password + two-step code).
7. Deploy: push to GitHub, import in Vercel, set the two `VITE_` variables, `ALLOWED_ORIGINS` must include the Vercel URL. `vercel.json` already sets security headers.

## Website Control Center (admin only)
Open `/admin.html` > **Website control center**. Tabs: Overview, Content (wording), Navigation (rename/group/reorder/hide per role), Pages (intro, extra sections, hide cards), Buttons (rename/order/hide/disable by label; actions unchanged), History (backups, restore, import/export JSON).
Flow: edit > **Save draft** (stored in Supabase) > **Preview** (real site with the unsaved draft) > **Publish** (visitors get it on next load, on every device). **Cancel** discards unsaved edits. Restore and Import only change the draft (a snapshot is taken first); nothing is live until you Publish.
Security: only ADMIN accounts hold `content.manage` / `content.publish`; Edge Function `site-content` requires an MFA-verified session; every input is validated again in SQL; browsers have read-only RLS access (public may read only the published copy); every action is audited (module "Website"). Business tables, money code and the four staff dashboards are not touched.

## Tests
- `npm test` - 78 unit/static checks (money, permissions, RLS definitions, attendance, summaries, CMS migration/function rules).
- `npm run test:ui` - browser test of the Control Center and public runtime against an in-memory copy of the backend rules. Needs Playwright with Chromium (`npm i -D playwright && npx playwright install chromium`).
- `npm run test:e2e` - against YOUR Supabase project (needs your own keys in env vars; see the file header).
- `npm run typecheck`, `npm run build` - run these on your machine after `npm install`.

See `docs/cms/FINAL_REPORT.md` for what was implemented and tested, and the limitations.

---

Production backend is Supabase (see docs/PART2.md). `npm run dev` runs the frontend against Supabase. The old Node/SQLite server is isolated in `legacy/` and not used.

---

> **Part 1 audit and architecture plan: see docs/part1/00-START-HERE.md** (read-only audit: `npm run audit:part1`).

# BHARATH PETROLEUM – Demo (Owner: PRATHAP YELIMELA)
Includes dashboards, rates, transactions, attendance, stock, nozzles, reconciliation, expenses, corrections, reports, audit, settings. Also: real .xlsx and .pdf exports, receipts, breaks, leave, attendance corrections, shift history, employee profiles, editable lists and extra fuels. Run: `npm install` then `npm run dev`, open the printed localhost URL.
Login is central: run `npm run auth:init` (prints one-time setup codes), `npm run server`, then `npm run dev`. See ACCOUNTS.md.
Demo only: data lives in browser localStorage; passwords are SHA-256 hashed client-side, which is NOT production security.
No dispenser, bank, UPI or card integration exists; litres are calculated, not measured. Rates (105/95) are fictional.
Past transactions store their own rate snapshot and are never recalculated. All permission checks are in src/db.ts, so it can be replaced by a Supabase layer.

---

## Part 2 completion: users, Admins, permissions, recovery, security monitoring
See `PART2_ACCOUNTS_REPORT.md` (what changed, how to deploy, tests). Migration `0019_account_security_mgmt.sql`, SQL checks: `npm run test:sql` (staging DB only).


---

## System Health Monitor
Admin Dashboard > System health. See `SYSTEM_HEALTH_REPORT.md`. Migration `0024_system_health.sql`; redeploy all Edge Functions. Tests: `npm run test:health`, `npm run test:ui:health`.
