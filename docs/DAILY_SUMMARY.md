# Daily employee summaries

**Deploy order:** `supabase db push` (0011) -> `supabase functions deploy daily-summary --no-verify-jwt` -> redeploy the frontend.

**Employee:** right after a successful clock-out (and from "Today's Summary" on the dashboard) a pop-up shows name, ID, date, shift, clock-in/out, transactions, vehicles, petrol/diesel/total litres, total sales and every payment method. Employees can only ever receive their own rows (enforced in SQL).

**Owner / Manager / Accountant (`tx.read_all`):** sidebar -> *Daily Summary*. Filter by date range and employee, combined totals, combined daily totals for a range, employee-wise table with attendance / clock-out status (needs `attendance.read_all`), a *Records* panel with that employee's transactions (cross-checked against the summary row), Excel and PDF download.

**How numbers are made:** `bp_daily_summary` sums the live `transactions` rows (status COMPLETED) at request time, so corrected transactions are included at their corrected values; nothing is stored. A sale belongs to the **Asia/Kolkata** calendar date of `created_at`. Each transaction is one row (no joins multiply it); "Vehicles" = number of sales, the same definition as the dashboard's "Vehicles Served". Shift = the shift assigned on that date (shift history), else the current one. Night shifts: sales after midnight belong to the next date; the attendance row of a shift that ended after midnight is shown on that date too.

**Tests:** `npm test` (static checks) and `supabase/tests/daily_summary_checks.sql` on staging: compares the function with independent aggregates of the real tables, employee isolation, new sale counted once, edit reflected, IST midnight boundary (rolls back).
