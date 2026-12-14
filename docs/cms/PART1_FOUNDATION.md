# CMS Foundation (Part 1 of 5) - inspection result and plan

## Inspected (nothing existing was changed)
- Stack: React 18 + Vite 5 + TS, HashRouter, Tailwind, supabase-js. Two entry points: `index.html`->`src/main.tsx`->`App.tsx` (staff app) and `admin.html`->`src/admin-main.tsx`->`AdminPortal.tsx` (Administrator Console, email+password+TOTP MFA).
- Auth: Edge Functions `auth-login/session/credential`, shared `_shared/core.ts` (`authenticate`, `ctx.require(perm)`, `rpc`, `S` validators, `serve`). Client: `src/auth.js`, `src/api.ts` (`fn()` caller).
- Permissions: tables `permissions`, `role_permissions`, `user_permission_overrides`; SQL `has_permission()`; roles OWNER/MANAGER/ACCOUNTANT/EMPLOYEE/ADMIN. ADMIN has `platform.*` only (no business data).
- DB: 15 migrations (0001-0015), 46 RLS policies. Writes only via Edge Function -> `bp_*` SQL function (service_role, re-checks permission, audits). Append-only triggers on transactions/audit.
- Content today: UI text is hardcoded in TSX (`pages.tsx` login/dashboard, `App.tsx` NAV, `Logo`). Only `app_settings` (key/jsonb, read RLS `is_live()`, write via `settings.manage`) holds business name/owner/phone/address. There is NO public website yet.

## Safest way to add dynamic content
1. Additive only: new tables `site_content` (draft), `site_content_published`, `site_content_history` (Part 2) - never touch existing tables, money code or RLS.
2. New permission `content.manage` (ADMIN + OWNER), `content.publish` (ADMIN) - seeded additively; existing roles untouched.
3. Writes only via a new Edge Function `site-content` using the existing `authenticate/require/rpc` pattern + `bp_content_*` SQL functions with audit.
4. Public read of PUBLISHED content only (anon select policy on the published table).
5. Frontend reads through `src/content/` - every key has a built-in default, so if the database is empty or unreachable the UI renders exactly as it does today.
6. Admin UI = new lazy tab in `admin.tsx` (Part 3); no dashboard redesign.

## Content keys (registry in `src/content/defaults.ts`)
`brand.name`, `brand.tagline`, `login.title`, `login.subtitle`, `contact.phone`, `contact.address`, `footer.text`. Extend by adding a key + default only.

## Parts
- Part 2: migration `0016_site_content.sql`, permissions, RLS, `bp_content_*`, Edge Function `site-content`, config.toml entry.
- Part 3: Admin "Website Content" tab (edit draft, validate).
- Part 4: live preview, publish, history/rollback, JSON backup/restore.
- Part 5: tests (extend `npm test`), fixes, final ZIP.
