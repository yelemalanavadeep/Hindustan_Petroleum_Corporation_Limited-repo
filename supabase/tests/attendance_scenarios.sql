-- Attendance scenario checks for 0010_attendance_cancel.sql. Run in the Supabase SQL editor (STAGING first). Everything happens inside one transaction and is ROLLED BACK.
-- Needs two ACTIVE employees with NO attendance row today (EMP003, EMP004 by default) and the manager MGR001. A failed assertion raises an exception and stops the script.
begin;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ilike '%'||expect||'%' then return; end if;
    raise exception 'wrong error for [%]: got "%", expected "%"',q,sqlerrm,expect; end;
  raise exception 'expected failure but it succeeded: [%] (expected "%")',q,expect;
end $$;
do $$
declare e1 uuid:=(select id from profiles where user_code='EMP003');e2 uuid:=(select id from profiles where user_code='EMP004');m uuid:=(select id from profiles where user_code='MGR001');
  d date:=bp_today();a attendance;n int;
begin
  assert e1 is not null and e2 is not null and m is not null,'test accounts missing';
  assert not exists(select 1 from attendance where employee_id in(e1,e2) and work_date=d),'pick employees with no attendance row today';
  -- 1 duplicate clock-in blocked; clock-out without clock-in blocked
  perform bp_clock(e1,'in');
  perform pg_temp.fails(format('select bp_clock(%L,%L)',e1,'in'),'Already clocked in');
  perform pg_temp.fails(format('select bp_clock(%L,%L)',e2,'out'),'Clock in first');
  -- 2 clock-out once only
  perform bp_clock(e1,'out');
  perform pg_temp.fails(format('select bp_clock(%L,%L)',e1,'out'),'Already clocked out');
  select * into a from attendance where employee_id=e1 and work_date=d; assert a.clock_out_at>=a.clock_in_at,'clock-out must not precede clock-in';
  -- 3 reason is mandatory; strangers cannot cancel; unknown action rejected
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'out','  '),'reason');
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,%L,%L,%L,%L)',e2,'EMP003',d,'out','x'),'Permission denied');
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'both','x'),'Bad action');
  -- 4 quick cancel of the clock-out, then clock out again
  perform bp_cancel_attendance(e1,null,d,'out','pressed by mistake');
  select * into a from attendance where employee_id=e1 and work_date=d; assert a.clock_out='' and a.clock_out_at is null and a.clock_in<>'','clock-out not cancelled';
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'out','x'),'no clock-out');
  perform bp_clock(e1,'out');
  -- 5 after the 10-minute window the employee must request a correction; the manager (attendance.review) can still cancel
  update attendance set clock_out_at=now()-interval '11 minutes' where employee_id=e1 and work_date=d;
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'out','late'),'quick-cancel');
  perform bp_cancel_attendance(m,'EMP003',d,'out','manager fixed it');
  -- 6 clock-in can only be cancelled when not clocked out; row is kept (never deleted), hidden by voided_at
  perform bp_clock(e1,'out');
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'in','x'),'Cancel the clock-out first');
  perform bp_cancel_attendance(e1,null,d,'out','undo out');
  perform bp_cancel_attendance(e1,null,d,'in','clocked in by mistake');
  select * into a from attendance where employee_id=e1 and work_date=d; assert a.id is not null and a.voided_at is not null,'row must be kept and flagged';
  perform pg_temp.fails(format('select bp_clock(%L,%L)',e1,'out'),'Clock in first');
  -- 7 clock in again after a cancelled entry reuses the row
  perform bp_clock(e1,'in');
  select * into a from attendance where employee_id=e1 and work_date=d; assert a.voided_at is null and a.clock_out='','re-clock-in failed';
  -- 8 an entry with break records cannot be quick-cancelled (break history preserved)
  perform bp_break(e1,'start'); perform bp_break(e1,'end');
  perform pg_temp.fails(format('select bp_cancel_attendance(%L,null,%L,%L,%L)',e1,d,'in','x'),'break records');
  -- 9 history is never deleted
  perform pg_temp.fails('delete from attendance','append-only');
  perform pg_temp.fails('delete from attendance_audit','append-only');
  perform pg_temp.fails('delete from attendance_breaks','append-only');
  -- 10 audit trail: 3 clock-out cancels, 1 clock-in cancel, 1 re-clock-in
  select count(*) into n from attendance_audit where employee_id=e1 and work_date=d;
  assert n=5,'expected 5 audit rows, got '||n;
  -- 11 leave can be marked on a day whose clock-in was cancelled
  perform bp_clock(e2,'in'); perform bp_cancel_attendance(e2,null,d,'in','oops'); perform bp_mark_att(m,'EMP004',d,'Leave');
  raise notice 'ALL ATTENDANCE SCENARIOS PASSED';
end $$;
rollback;
