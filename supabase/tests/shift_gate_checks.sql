-- Checks 0012_shift_gate.sql. Run in the Supabase SQL editor on STAGING; everything is rolled back.
-- Needs: EMP003 and EMP004 with NO attendance row today, MGR001, an active Petrol nozzle and a Petrol rate. Owner check uses OWN001 if present.
begin;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin begin execute q; exception when others then
    if sqlerrm ilike '%'||expect||'%' then return; end if; raise exception 'wrong error for [%]: got "%", expected "%"',q,sqlerrm,expect; end;
  raise exception 'expected failure but it succeeded: [%]',q; end $$;
do $$
declare e1 uuid:=(select id from profiles where user_code='EMP003');e2 uuid:=(select id from profiles where user_code='EMP004');m uuid:=(select id from profiles where user_code='MGR001');
  o uuid:=(select id from profiles where role='OWNER' and active limit 1);
  noz text:=(select id from nozzles where fuel_code='Petrol' and active limit 1);t transactions;t2 transactions;k uuid:=gen_random_uuid();audits bigint;
begin
  assert e1 is not null and e2 is not null and m is not null and noz is not null,'test accounts / nozzle missing';
  assert not exists(select 1 from attendance where employee_id in(e1,e2) and work_date=bp_today()),'pick employees with no attendance row today';
  -- 1 before clock-out: create + edit work
  perform bp_clock(e1,'in');
  t:=bp_create_transaction(e1,k,'Petrol','amount',100,'Cash',noz,null,'Car','TS09AB1111','gate');
  t:=bp_edit_transaction(e1,gen_random_uuid(),t.txn_no,0,'Petrol','amount',120,'Cash',noz,null,'Car','TS09AB1111','gate','typo');
  -- 2 after clock-out: create blocked, edit still works, retry of an already-saved key still returns the saved row
  perform bp_clock(e1,'out');
  perform pg_temp.fails(format('select bp_create_transaction(%L,%L,%L,%L,100,%L,%L,null,%L,%L,%L)',e1,gen_random_uuid(),'Petrol','amount','Cash',noz,'Car','X','n'),'Your shift has ended');
  t2:=bp_edit_transaction(e1,gen_random_uuid(),t.txn_no,1,'Petrol','amount',130,'UPI',noz,null,'Car','TS09AB1111','gate','correct after clock-out');
  assert t2.amount=130 and t2.edit_count=2,'edit after clock-out failed';
  assert (bp_create_transaction(e1,k,'Petrol','amount',100,'Cash',noz,null,'Car','TS09AB1111','gate')).txn_no=t.txn_no,'idempotent retry broke';
  -- 3 other employee unaffected
  perform bp_clock(e2,'in'); perform bp_create_transaction(e2,gen_random_uuid(),'Petrol','amount',50,'Cash',noz,null,'Bike','','gate');
  -- 4 management is never gated
  perform bp_create_transaction(coalesce(o,m),gen_random_uuid(),'Petrol','amount',50,'Cash',noz,null,'Bike','','mgmt') where bp_has_perm(coalesce(o,m),'tx.create');
  -- 5 manager cancels the accidental clock-out -> entry reopens; history rows remain
  perform bp_cancel_attendance(m,'EMP003',bp_today(),'out','gate test');
  perform bp_create_transaction(e1,gen_random_uuid(),'Petrol','amount',60,'Cash',noz,null,'Bike','','reopened');
  assert (select count(*) from transaction_edits where transaction_id=t.id)=2,'audit rows lost';
  raise notice 'shift gate checks passed';
end $$;
rollback;
