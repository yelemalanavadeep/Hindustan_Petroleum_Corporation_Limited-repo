-- 0010_attendance_cancel.sql : cancel accidental clock-in / clock-out, with an audit trail. Run AFTER 0001-0009. Safe to re-run.
-- Same model as every other write: browser -> Edge Function (business-ops) -> bp_* function (service_role only, verified actor id, re-checks permission).
-- Attendance history is never deleted: a cancelled clock-out is blanked, a cancelled clock-in is flagged `voided_at` (the row stays), and every change is copied to attendance_audit.
-- Existing break tracking, shifts, RLS and grants are untouched.

-- ============================================================ 1. columns
alter table public.attendance add column if not exists clock_in_at timestamptz;     -- exact moment of the action (HH:MM text is kept for the existing screens/reports)
alter table public.attendance add column if not exists clock_out_at timestamptz;
alter table public.attendance add column if not exists voided_at timestamptz;       -- set = clock-in was cancelled; the row is hidden from dashboards/reports but kept
alter table public.attendance add column if not exists voided_by uuid;
alter table public.attendance add column if not exists void_reason text;

-- ============================================================ 2. audit history (append-only)
create table if not exists public.attendance_audit(
  id bigserial primary key,
  attendance_id uuid not null references public.attendance(id) on delete restrict,
  employee_id uuid not null references public.profiles(id) on delete restrict,
  work_date date not null,
  action text not null check(action in('CANCEL_CLOCK_IN','CANCEL_CLOCK_OUT','CLOCK_IN_AFTER_CANCEL','APPROVED_CORRECTION')),
  actor uuid not null references public.profiles(id) on delete restrict,
  actor_code text,
  reason text,
  prev jsonb,
  next jsonb,
  created_at timestamptz not null default now());
create index if not exists attendance_audit_emp_idx on public.attendance_audit(employee_id,work_date desc);
drop trigger if exists attendance_audit_immutable on public.attendance_audit;
create trigger attendance_audit_immutable before update or delete on public.attendance_audit for each row execute function public.block_mutation();
-- attendance history can never be deleted (updates stay possible: clocking, breaks, approved corrections)
drop trigger if exists attendance_no_delete on public.attendance;
create trigger attendance_no_delete before delete on public.attendance for each row execute function public.block_mutation();
drop trigger if exists attendance_breaks_no_delete on public.attendance_breaks;
create trigger attendance_breaks_no_delete before delete on public.attendance_breaks for each row execute function public.block_mutation();
alter table public.attendance_audit enable row level security;
revoke all on public.attendance_audit from anon, authenticated;
grant select on public.attendance_audit to authenticated;
grant all on public.attendance_audit to service_role;
grant usage,select on sequence public.attendance_audit_id_seq to service_role;
drop policy if exists aud_att_read on public.attendance_audit;
create policy aud_att_read on public.attendance_audit for select to authenticated using ((employee_id=auth.uid() and has_permission('attendance.read_own')) or has_permission('attendance.read_all'));
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='attendance_audit') then
    alter publication supabase_realtime add table public.attendance_audit; end if; end $$;

-- ============================================================ 3. clock in / out (replaces 0005 bp_clock; same messages for the existing cases)
-- Added: exact timestamps, re-clock-in after a cancelled entry, no second clock-in while a recent overnight shift is still open,
-- clock-out finds an open overnight shift from yesterday, and a clock-out can never be earlier than its clock-in.
create or replace function public.bp_clock(p_actor uuid,p_kind text) returns void language plpgsql security definer set search_path=public as $$
declare a attendance;o attendance;d date:=bp_today();n timestamptz:=now();had boolean;
begin
  perform bp_require(p_actor,'attendance.clock');
  select * into a from attendance where employee_id=p_actor and work_date=d for update;
  had:=found;
  if p_kind='in' then
    -- still clocked in from yesterday's (overnight) shift within the last 16 hours: finish that one first
    if exists(select 1 from attendance y where y.employee_id=p_actor and y.work_date=d-1 and y.voided_at is null and y.status is null and y.clock_out='' and y.clock_in<>'' and y.clock_in_at is not null and n-y.clock_in_at<interval '16 hours') then
      raise exception 'You are still clocked in from yesterday. Clock out first.'; end if;
    if had then
      if a.voided_at is null then raise exception 'Already clocked in today.'; end if;
      -- the earlier clock-in was cancelled: reuse the row (history stays in attendance_audit)
      update attendance set clock_in=bp_hhmm(),clock_out='',clock_in_at=n,clock_out_at=null,voided_at=null,voided_by=null,void_reason=null,updated_at=n where id=a.id;
      insert into attendance_audit(attendance_id,employee_id,work_date,action,actor,actor_code,reason,prev,next)
        values(a.id,p_actor,d,'CLOCK_IN_AFTER_CANCEL',p_actor,(select user_code from profiles where id=p_actor),null,jsonb_build_object('in',a.clock_in,'cancelledAt',a.voided_at),jsonb_build_object('in',bp_hhmm()));
    else
      insert into attendance(employee_id,work_date,clock_in,clock_out,clock_in_at) values(p_actor,d,bp_hhmm(),'',n);
    end if;
  elsif p_kind='out' then
    if not had or a.voided_at is not null or a.status is not null or a.clock_in='' then
      -- overnight shift: the open entry belongs to yesterday
      select * into o from attendance where employee_id=p_actor and work_date=d-1 and voided_at is null and status is null and clock_in<>'' and clock_out='' and clock_in_at is not null and n-clock_in_at<interval '16 hours' for update;
      if not found then raise exception 'Clock in first.'; end if;
      a:=o;
    end if;
    if a.clock_out<>'' then raise exception 'Already clocked out.'; end if;
    if a.clock_in_at is not null and n<=a.clock_in_at then raise exception 'Clock-out must be after clock-in.'; end if;
    update attendance set clock_out=bp_hhmm(),clock_out_at=n,updated_at=n where id=a.id;
  else raise exception 'Bad action'; end if;
  perform bp_log(p_actor,'Clock '||p_kind,'Attendance');
end $$;

-- ============================================================ 4. cancel an accidental entry
-- Employee (attendance.clock): own entry, within QUICK window (10 minutes) of the action, no approval needed.
-- After the window, or for someone else's entry: attendance.review (Owner/Manager by default). Everyone else: the existing correction REQUEST flow.
create or replace function public.bp_cancel_attendance(p_actor uuid,p_emp text,p_date date,p_what text,p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare e uuid;a attendance;rev boolean;rsn text:=left(trim(coalesce(p_reason,'')),300);ts timestamptz;code text;quick constant interval:=interval '10 minutes';
begin
  if rsn='' then raise exception 'Enter the reason for cancelling.'; end if;
  if p_what not in('in','out') then raise exception 'Bad action'; end if;
  if p_date is null then raise exception 'Choose a date.'; end if;
  rev:=bp_has_perm(p_actor,'attendance.review');
  if coalesce(p_emp,'')='' then e:=p_actor; else e:=_bp_emp(p_emp); if e is null then raise exception 'Choose an employee.'; end if; end if;
  if e=p_actor then
    if not (bp_has_perm(p_actor,'attendance.clock') or rev) then raise exception 'Permission denied: attendance.clock' using errcode='42501'; end if;
    if not rev and p_date<bp_today()-1 then raise exception 'Only today''s or last night''s entry can be cancelled. Submit a correction request instead.'; end if;
  elsif not rev then raise exception 'Permission denied: attendance.review' using errcode='42501';
  end if;
  select * into a from attendance where employee_id=e and work_date=p_date for update;
  if not found or a.voided_at is not null or a.status is not null or a.clock_in='' then raise exception 'There is no clock-in to cancel for that day.'; end if;
  if not rev then   -- employee quick-cancel window
    ts:=case p_what when 'in' then a.clock_in_at else a.clock_out_at end;
    if ts is null or now()-ts>quick then raise exception 'The quick-cancel time (10 minutes) has passed. Submit an attendance correction request for approval.'; end if;
  end if;
  select user_code into code from profiles where id=p_actor;
  if p_what='out' then
    if a.clock_out='' then raise exception 'There is no clock-out to cancel.'; end if;
    update attendance set clock_out='',clock_out_at=null,updated_at=now() where id=a.id;
    insert into attendance_audit(attendance_id,employee_id,work_date,action,actor,actor_code,reason,prev,next)
      values(a.id,e,p_date,'CANCEL_CLOCK_OUT',p_actor,code,rsn,jsonb_build_object('in',a.clock_in,'out',a.clock_out),jsonb_build_object('in',a.clock_in,'out',''));
  else
    if a.clock_out<>'' then raise exception 'Cancel the clock-out first.'; end if;
    if exists(select 1 from attendance_breaks where attendance_id=a.id) then raise exception 'This entry has break records. Submit an attendance correction request instead.'; end if;
    update attendance set voided_at=now(),voided_by=p_actor,void_reason=rsn,updated_at=now() where id=a.id;
    insert into attendance_audit(attendance_id,employee_id,work_date,action,actor,actor_code,reason,prev,next)
      values(a.id,e,p_date,'CANCEL_CLOCK_IN',p_actor,code,rsn,jsonb_build_object('in',a.clock_in,'out',a.clock_out),jsonb_build_object('cancelled',true));
  end if;
  perform bp_log(p_actor,'Cancelled clock-'||p_what||' '||p_date||case when e<>p_actor then ' for '||coalesce(p_emp,'') else '' end,'Attendance');
end $$;

-- ============================================================ 5. existing functions that must know about cancelled entries
-- Marking Leave/Absent on a day whose clock-in was cancelled is allowed (0005 refused because clock_in was still filled in).
create or replace function public.bp_mark_att(p_actor uuid,p_emp text,p_date date,p_status text) returns void language plpgsql security definer set search_path=public as $$
declare e uuid:=_bp_emp(p_emp);a attendance;
begin
  perform bp_require(p_actor,'attendance.mark');
  if e is null then raise exception 'Choose an employee.'; end if; if p_date is null then raise exception 'Choose a date.'; end if;
  if p_status not in('Leave','Absent') then raise exception 'Invalid status'; end if;
  select * into a from attendance where employee_id=e and work_date=p_date for update;
  if found and a.voided_at is null and a.status is null and coalesce(a.clock_in,'')<>'' then raise exception 'This day already has a clocked attendance record.'; end if;
  if found then update attendance set status=p_status,clock_in='',clock_out='',clock_in_at=null,clock_out_at=null,voided_at=null,voided_by=null,void_reason=null,marked_by=p_actor,updated_at=now() where id=a.id;
  else insert into attendance(employee_id,work_date,clock_in,clock_out,status,marked_by) values(e,p_date,'','',p_status,p_actor); end if;
  perform bp_log(p_actor,'Marked '||p_status||' '||p_emp||' '||p_date,'Attendance');
end $$;
-- Approved correction requests now leave an audit row (before: silently overwrote the times) and reactivate a cancelled day.
create or replace function public.bp_review_att_corr(p_actor uuid,p_id bigint,p_status text) returns void language plpgsql security definer set search_path=public as $$
declare c attendance_corrections;a attendance;pv jsonb;aid uuid;
begin
  perform bp_require(p_actor,'attendance.review');
  if p_status not in('Approved','Rejected') then raise exception 'Invalid status'; end if;
  select * into c from attendance_corrections where id=p_id for update;
  if not found or c.status<>'Pending' then raise exception 'Already reviewed.'; end if;
  update attendance_corrections set status=p_status,reviewed_by=p_actor,reviewed_at=now() where id=p_id;
  if p_status='Approved' then
    select * into a from attendance where employee_id=c.employee_id and work_date=c.work_date for update;
    if found then pv:=jsonb_build_object('in',a.clock_in,'out',a.clock_out,'status',a.status,'cancelled',a.voided_at is not null); end if;
    insert into attendance(employee_id,work_date,clock_in,clock_out) values(c.employee_id,c.work_date,c.clock_in,c.clock_out)
    on conflict(employee_id,work_date) do update set clock_in=excluded.clock_in,clock_out=excluded.clock_out,status=null,clock_in_at=null,clock_out_at=null,voided_at=null,voided_by=null,void_reason=null,updated_at=now()
    returning id into aid;
    insert into attendance_audit(attendance_id,employee_id,work_date,action,actor,actor_code,reason,prev,next)
      values(aid,c.employee_id,c.work_date,'APPROVED_CORRECTION',p_actor,(select user_code from profiles where id=p_actor),c.reason,pv,jsonb_build_object('in',c.clock_in,'out',c.clock_out));
  end if;
  perform bp_log(p_actor,p_status||' attendance correction '||p_id,'Attendance');
end $$;

-- ============================================================ 6. lock down (backend only)
revoke all on function public.bp_clock(uuid,text),public.bp_cancel_attendance(uuid,text,date,text,text),public.bp_mark_att(uuid,text,date,text),public.bp_review_att_corr(uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.bp_clock(uuid,text),public.bp_cancel_attendance(uuid,text,date,text,text),public.bp_mark_att(uuid,text,date,text),public.bp_review_att_corr(uuid,bigint,text) to service_role;
