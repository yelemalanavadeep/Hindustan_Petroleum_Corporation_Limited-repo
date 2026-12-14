# Accounts and login (central authentication)

OWN001 Owner (PRATHAP YELIMELA) | MGR001 Manager | ACC001 Accountant | EMP001 Employee. No phones, emails or photos attached.

## Why "Create Password" kept reappearing (fixed)
The previous build decided "is this account set up?" by checking the browser's own localStorage. Every new browser or device has an empty localStorage, so it looked like a fresh install and showed Create Password again. Activation state now lives only in the server's database (`data/auth.sqlite`). The browser holds no passwords, no activation flag and no role logic.

## Account states (stored in the central database)
INVITED (created, no code issued yet) > PASSWORD_SETUP_REQUIRED (code issued) > ACTIVE (password created, permanent) | DISABLED.
- Normal screen for everyone is the User ID + Password login. Only if the server answers "not activated" does the app switch to "Activate your account".
- ACTIVE is never reverted by logout, refresh, closing the browser, another device, or another user's activation. A second activation attempt on an ACTIVE account is refused by the server.
- DISABLED accounts cannot log in and their live sessions are ended.

## Setup (once, on the machine that hosts the server; Node 22.13 or newer)
1. `npm install`
2. `npm run auth:init` creates the four accounts and prints four one-time setup codes ONCE to your terminal (valid 7 days, single use, stored only as hashes). Give each code privately to its person. Running it again never touches existing accounts and prints no codes.
3. `npm run server` (port 8787). For development also run `npm run dev` in a second terminal (it proxies /api to the server). For production run `npm run build` then `npm run server`, which serves the built site, and put it behind HTTPS with `BP_COOKIE_SECURE=1`.
4. Each person opens the site, enters their User ID and any password, is told the account needs activation, then enters the setup code and chooses their own password (10+ characters, letters and digits). They are signed in; from then on they get the normal login.

## Forgot password / reset (separate from activation)
Only an ACTIVE account can be reset, and only with a one-time reset code issued by the owner (Employees > Reset code) or, if the owner is locked out, by whoever runs the server (`npm run auth:reset-code OWN001`). The person opens Forgot password, enters User ID, reset code and a new password. Resetting ends that account's other sessions and leaves it ACTIVE. Signed-in users can change their own password under Change Password.

## Other staff
Employees > Add staff account creates the account on the server and shows a one-time setup code. Deactivate / Reactivate calls the server (DISABLED / back to ACTIVE or INVITED).

## Security notes
Passwords: scrypt with per-user salt. Sessions: random 256-bit token stored hashed, HttpOnly SameSite=Strict cookie, 12 hours, role and status re-read from the database on every request. 5 wrong attempts lock an account for 15 minutes. No credentials in logs.

## Limits (be aware)
- Login, roles, activation and passwords are now central. **Business records (sales, attendance, expenses, stock) are still stored in each browser's localStorage**, so a second device will not see the first device's sales. Moving those to the central database is a separate, larger piece of work. Until then, the data-layer permission checks in src/db.ts remain browser-side.
- The earlier browser-local passwords no longer exist or work. Nothing was deleted from your browser; those accounts simply are not used any more. Central accounts start fresh via `auth:init`.
- The previous Supabase files (migration 0002 and scripts/provision-test-accounts.mjs) are an alternative backend that is not connected to the app.

---

# Resetting all existing passwords (one-time task)

What it does: every existing account keeps its User ID, name, role, creation date, first-activation date and every other detail. Only the password is cleared. Each account goes back to PASSWORD_SETUP_REQUIRED with its own one-time setup code. Old passwords stop working immediately and all open sessions end. Nothing is deleted. Business records are not touched (they are not stored in the account database).

## Steps, on the machine that hosts the server
1. Stop nothing; the server may keep running. Make sure `BP_DB_PATH` points at your real database (default `data/auth.sqlite`). If you used a different path before, set it for every command below.
2. `npm run auth:status` and check the list is the people you expect.
3. **People who only existed in the old browser-based build** (no central account yet): either sign in as the owner and open Employees > "Create missing accounts", or put them in a file like `[{"id":"EMP002","name":"As on file","role":"EMPLOYEE"}]` and run `npm run auth:import-roster -- roster.json`. Existing central accounts are skipped, never changed. The owner button creates only Manager / Accountant / Employee accounts.
4. `npm run auth:reset-all` (it asks for `--yes`, which the script supplies). It first writes a consistent backup file next to the database, then resets, then prints one one-time code per account, once. To reset only some accounts: `node server/cli.mjs reset-all --yes --only EMP001,EMP002`.
5. Give each person their code privately. They open the website, enter their User ID, are told the account needs a password, enter the code, then New Password and Confirm New Password, then Save Password. They see a success message and sign in normally. From then on it is always User ID + Password.

Notes:
- The backup still contains the OLD password hashes. Keep it only until you are satisfied, then delete it.
- DISABLED accounts stay DISABLED: password cleared, no code. When you re-enable one the owner issues it a fresh code.
- Running reset-all again later invalidates unused codes and issues new ones.
- Codes work once, expire after 7 days, and 5 wrong attempts lock that account for 15 minutes.
- Nobody can set or reset a password by typing only a User ID. It needs the code issued by the owner or the server operator.
- No master password exists. If the owner is locked out: `npm run auth:reset-code OWN001` on the server (ACTIVE accounts) or `npm run auth:setup-code OWN001` (not yet activated).

## What I could not do
I only have the project ZIP, not your live database, so I have not run the reset on your real accounts. The reset command is tested on a database built to mimic yours (owner, manager, accountant, three employees including a disabled one). The React screens and Vite build were not run here.

---
**Update:** initial accounts are now OWN001, MGR001, ACC001, EMP001-EMP004 with temporary passwords and forced change at first login; the Owner manages unlimited employees from Account Management. See docs/USER_MANAGEMENT.md. Setup/reset codes described above remain supported by the server but are no longer used by the UI.
