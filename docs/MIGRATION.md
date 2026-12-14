# Migrating existing data
## Accounts (original data/auth.sqlite) - STATUS: BLOCKED, the file was not supplied. Nothing was imported or invented.
1. `npm run export:accounts -- path/to/auth.sqlite` (Node >= 22.13, read-only; writes `accounts-export.json` with User ID, name, role only. Hashes are never read).
2. Admin Dashboard > Import accounts > upload > Preview > Create. Existing IDs are skipped. Each person gets a one-time setup code; old scrypt hashes cannot be loaded into Supabase Auth (bcrypt/argon2 only), so everyone sets a new password. IDs/roles are preserved.
## Browser business data (old key `bp_db_v2`)
1. Open the app on the SAME origin the old site used (localStorage is per-origin) while signed in as Owner > Legacy Data Migration. Or upload a backup JSON.
2. Download backup -> Preview (server validates employee, fuel, exact litres/amount, duplicates; saves nothing) -> tick confirmation -> Import. Duplicates are skipped by fingerprint (re-running is safe), nothing existing is overwritten, rows that fail are listed and not imported. History is kept in `import_batches`. Old vs central totals are shown for reconciliation.
3. Imported accounts must exist first (employee IDs are matched by User ID). Rate history from the old server is exported in accounts-export.json for reference only; it is not auto-imported.
## Retiring old storage (manual, only after verification)
Keep the backup file for at least one accounting period. After reports match, on the old origin open the browser console and run `localStorage.removeItem('bp_db_v2')` yourself. The app never does this.
