-- 0015_rls_performance.sql : same access rules, faster. Run after 0004 and 0009/0010. Safe to re-run; changes no data.
-- Each permission check is wrapped in (select ...) so Postgres evaluates it once per query instead of once per row.
begin;
alter policy tx_read on public.transactions using ((employee_id=(select auth.uid()) and (select has_permission('tx.read_own'))) or (select has_permission('tx.read_all')));
alter policy co_read on public.corrections using ((requested_by=(select auth.uid()) and (select has_permission('correction.request'))) or (select has_permission('correction.review')));
alter policy au_read on public.audit_log using ((user_id=(select auth.uid()) and (select is_live())) or (select has_permission('audit.read_all')));
alter policy att_read on public.attendance using ((employee_id=(select auth.uid()) and (select has_permission('attendance.read_own'))) or (select has_permission('attendance.read_all')));
alter policy atb_read on public.attendance_breaks using (exists(select 1 from attendance a where a.id=attendance_id and ((a.employee_id=(select auth.uid()) and (select has_permission('attendance.read_own'))) or (select has_permission('attendance.read_all')))));
alter policy atc_read on public.attendance_corrections using ((employee_id=(select auth.uid()) and (select has_permission('attendance.request'))) or (select has_permission('attendance.review')));
alter policy aud_att_read on public.attendance_audit using ((employee_id=(select auth.uid()) and (select has_permission('attendance.read_own'))) or (select has_permission('attendance.read_all')));
alter policy sh_read on public.shift_history using ((employee_id=(select auth.uid()) and (select is_live())) or (select has_permission('shift.assign')));
alter policy fd_read on public.fuel_deliveries using ((select has_permission('stock.read')));
alter policy td_read on public.tank_dips using ((select has_permission('stock.read')));
alter policy nr_read on public.nozzle_readings using ((select has_permission('nozzle.reading')));
alter policy sr_read on public.shift_reconciliations using ((employee_id=(select auth.uid()) and (select has_permission('shift.close'))) or (select has_permission('recon.read_all')));
alter policy ex_read on public.expenses using ((select has_permission('expense.read')));
alter policy te_read on public.transaction_edits using (
  (select has_permission('audit.read_all'))
  or (edited_by=(select auth.uid()) and (select is_live()))
  or ((select has_permission('tx.read_own')) and exists(select 1 from public.transactions t where t.id=transaction_id and t.employee_id=(select auth.uid()))));
alter policy ft_read on public.fuel_types using ((select is_live()));
alter policy fr_read on public.fuel_rates using ((select is_live()));
alter policy nz_read on public.nozzles using ((select is_live()));
alter policy as_read on public.app_settings using ((select is_live()));
commit;
