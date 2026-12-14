# Operations guide (plan; nothing here has been executed or verified)
Environments: demo (localStorage), staging, production: separate Supabase projects and keys. VITE_APP_MODE marks the mode. Never reuse keys.
Deploy: run migrations on staging, test, then production; keep frontend on static hosting with HTTPS; set security headers (CSP, HSTS, X-Frame-Options) at the host.
Auth to configure in Supabase: strong password policy, email reset, session expiry, TOTP MFA required for OWNER, rate limits, one account per person, no shared passwords. Deactivate leavers by setting profiles.active=false and revoking sessions.
Backups: enable daily backups + PITR on the provider plan; also run a scheduled pg_dump to a separate encrypted bucket; keep 30 daily and 12 monthly. Restore ONLY into a new staging database, then compare transaction counts and SUM(amount) per day with the source before any cutover. Owner authorises recovery.
Monitoring: connect error tracking, uptime checks, failed-login alerts and backup-failure alerts; never log tokens or passwords.
Rollback: keep previous frontend build and a pre-migration backup; migrations are forward-only, so write a reverse script for each one.
Tests: `node --test tests/money.test.mjs` runs the money tests with no install.
