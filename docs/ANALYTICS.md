# Analytics (`/analytics`)

Frontend only: no migration, Edge Function or paid service. Deploy as usual (`npm run build`).

- Data: the existing Supabase cache (RLS-filtered, refreshed by Realtime; edits trigger a full reload).
- `tx.read_all` (Owner, Manager, Accountant): whole business. Otherwise own records only. Platform ADMIN: no business data, as before.
- Attendance for everyone needs `attendance.read_all`. Employee names need `staff.read`.
- Days are Asia/Kolkata; weeks start Monday.

## Check after deploying
1. Owner: "Today" total matches Daily Summary for today.
2. Edit a transaction: the totals change to the new values.
3. Employee login: no employee filter, only own figures.
4. Open on a phone.
