# Cancel / correct attendance entries

**Deploy order:** `supabase db push` (0010) -> `supabase functions deploy business-ops --no-verify-jwt` -> redeploy the frontend. The frontend reads the new attendance columns, so run the migration first.

**Who can do what**
- Employee (`attendance.clock`): cancel own clock-in / clock-out within 10 minutes of the action (reason + confirmation required). After that: "Correct this entry" opens the existing correction request (`attendance.request`), approved by `attendance.review` (Owner/Manager).
- `attendance.review` (Owner, Manager): cancel any employee's entry at any time, with a reason.
- Nothing is ever deleted (DB triggers block DELETE on attendance, breaks and the audit table). A cancelled clock-out is blanked; a cancelled clock-in is flagged `voided_at` and hidden from dashboards/reports; the employee can clock in again.
- Cancelling a clock-in is refused while a clock-out exists (cancel that first) or when break records exist (use a correction request).

**Guards:** one clock-in per day; clock-out only after clock-in (and never earlier than it); an overnight shift still open from yesterday must be clocked out first and is where the clock-out lands; night-shift hours no longer come out negative.

**Audit:** `attendance_audit` (action, actor, reason, before/after, time) shown under "Attendance change history"; approved correction requests now write to it too.

**Tests:** `npm test` (hours maths, cancel rules, migration checks) and `supabase/tests/attendance_scenarios.sql` (run on staging; rolls back).
