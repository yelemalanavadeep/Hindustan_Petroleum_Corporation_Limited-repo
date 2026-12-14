# Architecture
Vercel (static React build, security headers, SPA rewrite) -> Supabase: Auth (User ID mapped to a random internal alias), PostgreSQL (all business + security data, RLS), Edge Functions (all writes), Realtime (live refresh).
- Reads: browser -> PostgREST with the user's JWT; RLS uses `has_permission()` (live profile status, role permissions, individual overrides).
- Writes: browser -> Edge Function -> `bp_*` SQL function (service_role only, receives the verified actor id, re-checks permission, writes audit row in the same transaction).
- Admin: separate `/admin` dashboard (role ADMIN), TOTP MFA (aal2) enforced in functions and by restrictive RLS on security tables. Owner keeps Account Management for staff roles only.
- Money: exact numeric, policy `v1-half-up-litres6-money2`; sale stores rate snapshot and calc version; transactions, rate history, audit and security logs are append-only (triggers).
- Details of the security model: docs/PART2.md. Parts 1 design docs: docs/part1/.
