# Fresh clean version: report
A. Demo accounts removed from the code: OWN001, MGR001, ACC001, EMP001-EMP015 and their shared demo passwords. No default password exists anywhere now.
B. Demo personal data removed: all 18 staff names, fake phone numbers, fake address, demo supplier name.
C. Demo business records removed: seeded transactions, attendance, delivery, stock opening figures (now 0), expenses, audit entries, rate history. Starting fuel rates are 0 (not set).
D. Owner preserved: business name BHARATH PETROLEUM and owner name PRATHAP YELIMELA are kept in Settings. No owner login ID, email, phone or password was invented. On first run the app shows an owner setup screen where YOU choose your User ID and a password (10+ chars, letters and digits).
E. Features kept: all pages, charts, reports (.xlsx/.pdf), nozzles, reconciliation, expenses, corrections, attendance, settings. Charts and tables show "No records available." when empty. Add Employee now lets the owner create Employee, Manager or Accountant accounts with a chosen initial password.
F. Database: this project has no external database; its data is browser localStorage. The app deletes the old demo store (key bp_db_v1) from the browser the first time it opens, and uses a new empty store (bp_db_v2). Any Supabase/PostgreSQL database is NOT connected here and has NOT been cleaned; supabase/migrations contains schema only, no seed data.
G. Tests run (node --test tests/money.test.mjs tests/fresh.test.mjs): 12 passed, 0 failed. They cover empty start, purge of old demo store, owner setup, weak-password rejection, login, no default credentials, rate required before sales, employee isolation, idempotent save, history kept after a rate change. The React screens and the Vite build were NOT run (no network here), so buttons, navigation and layouts are untested.
H. Review: dispenser/nozzle layout (PUMP01 P01/P02, PUMP02 D01/D02) is a sample configuration; edit it in Settings to match the real station.
Note: "Erase all data and start over" (Employees/Settings) wipes this browser's data and returns to owner setup.

# Update: role test accounts
Replaced the single owner-setup screen with a four-account setup (OWN001, MGR001, ACC001, EMP001). See ACCOUNTS.md. Business data still starts empty. Passwords: PBKDF2-SHA256 with per-user salt (old SHA-256 hashes still verify). Added Change Password, owner Reset Password, 60-second lockout after 5 failures, provisioning script and migration 0002 for Supabase.
Tests: `npm test` = 21 tests (permission matrix for all four roles, employee isolation, zero-data start, password change/reset, no passwords in store/audit, provisioning script against a mock server). The React screens and the Vite build were NOT run (no network here to install dependencies).

# Update: repeated Create Password bug
Root cause: activation was inferred from per-browser localStorage (`db.users.length===0`), so every new browser/device looked like a first run. Fixed by a central account store (server/, SQLite) with INVITED / PASSWORD_SETUP_REQUIRED / ACTIVE / DISABLED, one-time setup codes, owner-issued reset codes and server-verified sessions. `npm test` runs 34 tests including all seven requested scenarios against real HTTP and real server restarts. The React screens and Vite build were NOT run (dependencies could not be installed here).

# Update: password reset of all existing accounts
Added `npm run auth:reset-all` (backup first, then clear credentials only, issue per-account one-time setup codes) and `import-roster` for people who only existed in the old browser roster. Fixed two defects found while testing: failed setup/reset-code attempts were not counted (rolled back with the transaction, so no lockout), and activation overwrote the first-activation date. `npm test` runs 52 tests.
