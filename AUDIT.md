# Audit of the existing BHARATH PETROLEUM project (as delivered in this chat)
Storage: browser localStorage only (key bp_db_v1). No backend, no server, no Supabase, no IndexedDB.
Works: all roles, rates + history, transactions with stored rate snapshot, attendance, stock, nozzles, reconciliation, expenses, corrections, reports (.xlsx/.pdf), audit view, settings.
Protections present: BigInt exact money maths (new), idempotency key on save (new), role checks inside src/db.ts, hashed passwords chosen by the owner, deactivation.
**Not production safe (cannot be fixed inside a browser-only app):** anyone with the browser can edit localStorage or call db functions; roles/permissions are client-side only; data lives on one device (clearing the browser loses it); no real session expiry, rate limiting, MFA or server timestamps; audit log is editable; no backups; passwords are demo defaults.
Financial: money maths now exact (src/money.js, policy v1-half-up-litres6-money2); transactions store rate, calc version and idempotency key.
Required upgrade: move data + rules to Postgres/Supabase using supabase/migrations/0001_schema.sql (NUMERIC money, FKs, RLS, append-only transactions and audit, server-side rate lookup and employee identity via auth.uid(), idempotent create_transaction, owner-only set_fuel_rate), then replace src/db.ts calls with Supabase calls.
