# Central Approval Center (Part 1)

Admin Dashboard > **Approval Center**. It reuses the existing approval queue (login / password-recovery requests, table `password_recovery_requests`); the old "Password recovery" tab is unchanged.

## Deploy
1. `npm run db:push` (migration `0021_approval_center.sql`: adds `admin_comment`, `rejection_reason`, and three service-role-only functions).
2. `supabase functions deploy admin-recovery --no-verify-jwt`
3. Deploy the frontend.

## What it does
Pending / Approved / Rejected (+ Expired when present) quick filters with live counts, search, sorting, request cards, details with approval history, admin comment on approval, required rejection reason (min 5 chars, enforced in SQL), withdraw of an unused approval with reason, confirmation dialog before every decision, loading / empty / error states, 20-second refresh with a "new request" notice. Permissions are unchanged: the server decides who can see or decide each request, and nobody can decide their own.
No sample data exists; the list is empty until real requests arrive.

# Part 2: backend workflow (migration 0022)

**Deploy:** `npm run db:push` (0022, after 0021), then `supabase functions deploy admin-recovery --no-verify-jwt`, then the frontend. No new tables; no secrets in the browser (all writes go through the edge function with the service key held server-side).

**Record:** the approval is the existing `password_recovery_requests` row. A decision sets `status`, `decided_by`, `decided_at`, `admin_comment` / `rejection_reason` on that same row.
**History:** every decision and withdrawal writes an append-only `account_audit` entry (`approval approved` / `approval rejected` / `approval withdrawn`, with request id, comment, reason, actor, time). The Approval Center timeline is built from those entries, so it survives a later withdrawal that overwrites the row's decision fields. Decisions made before 0022 fall back to the row itself.
**Security:** the edge function requires a live, MFA-verified session and `platform.recovery` (Owner: staff only); SQL re-checks via `bp_can_decide_recovery` (never your own request). Browsers have read-only access (existing RLS, `platform.recovery` + aal2); write grants are explicitly revoked.
**No duplicate or conflicting decisions:** the row is locked (`for update`) and must be PENDING; a second admin gets "already approved/rejected by X" (HTTP 409) and the list refreshes. A trigger additionally blocks: deletes, changing identity fields, re-deciding, altering decider/time, editing comment/reason after the decision, any change to COMPLETED/EXPIRED rows, and self-decisions.
**Refresh:** realtime on `password_recovery_requests` (debounced re-read of list and statistics), 20 s poll fallback, re-read on tab focus. The Admin Overview already listens to the same table, so its approval figures update too.
**Note:** the older Owner "Login requests" card and the "Password recovery" tab still work and are protected by the same guard; rejections made there have no reason requirement. Use the Approval Center for reasoned decisions.
