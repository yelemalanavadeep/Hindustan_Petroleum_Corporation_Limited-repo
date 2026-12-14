-- Checks bp_daily_summary (0011) against the ACTUAL tables. Run in the Supabase SQL editor on STAGING; everything is rolled back.
-- Needs: EMP003 (with at least one other sale on record), EMP004, MGR001, an active Petrol nozzle and a Petrol rate. A failed assert stops the script with a message.
begin;
create or replace function pg_temp.fails(q text, expect text) returns void language plpgsql as $$
begin begin execute q; exception when others then
    if sqlerrm ilike '%'||expect||'%' then return; end if; raise exception 'wrong error for [%]: got "%", expected "%"',q,sqlerrm,expect; end;
  raise exception 'expected failure but it succeeded: [%]',q; end $$;
do $$
declare m uuid:=(select id from profiles where user_code='MGR001');e1 uuid:=(select id from profiles where user_code='EMP003');e2 uuid:=(select id from profiles where user_code='EMP004');
  d date:=bp_today();r jsonb;n bigint;a numeric;l numeric;noz text:=(select id from nozzles where fuel_code='Petrol' and active limit 1);t transactions;t2 transactions;base_n bigint;base_a numeric;
begin
  assert m is not null and e1 is not null and e2 is not null and noz is not null,'test accounts / nozzle missing';
  -- 1. totals equal an independent aggregate of the real rows (30 days, India dates); rows and days add up to the totals (nothing counted twice)
  r:=bp_daily_summary(m,d-30,d,null);
  select count(*),coalesce(sum(amount),0),coalesce(sum(litres),0) into n,a,l from transactions where status='COMPLETED' and (created_at at time zone 'Asia/Kolkata')::date between d-30 and d;
  assert (r->'totals'->>'txns')::bigint=n and (r->'totals'->>'amount')::numeric=a and (r->'totals'->>'litres')::numeric=l,'totals differ from the transactions table';
  assert (select coalesce(sum((x->>'txns')::bigint),0) from jsonb_array_elements(r->'rows') x)=n,'rows do not add up (double counting?)';
  assert (select coalesce(sum((x->>'amount')::numeric),0) from jsonb_array_elements(r->'rows') x)=a,'row amounts do not add up';
  assert (select coalesce(sum((x->>'txns')::bigint),0) from jsonb_array_elements(r->'days') x)=n,'daily totals do not add up';
  assert (select coalesce(sum(v::numeric),0) from jsonb_each_text(r->'totals'->'byPayment') j(k,v))=a,'payment methods do not add up to sales';
  -- 2. employees: own records only
  perform pg_temp.fails(format('select bp_daily_summary(%L,%L,%L,%L)',e1,d,d,'EMP004'),'Permission denied');
  r:=bp_daily_summary(e1,d-30,d,null); assert (select bool_and(x->>'empId'='EMP003') from jsonb_array_elements(r->'rows') x),'employee saw someone else';
  r:=bp_daily_summary(e1,d-30,d,'EMP003'); assert jsonb_array_length(r->'rows')>=0,'own request failed';
  perform pg_temp.fails(format('select bp_daily_summary(%L,%L,%L,null)',e1,d,d-1),'valid date range');
  -- 3. a new sale shows up once; an edit changes the summary (no stale copy)
  r:=bp_daily_summary(m,d,d,'EMP003'); base_n:=(r->'totals'->>'txns')::bigint; base_a:=(r->'totals'->>'amount')::numeric;
  t:=bp_create_transaction(e1,gen_random_uuid(),'Petrol','amount',500,'Cash',noz,null,'Car','TS09AB1234','summary test');
  r:=bp_daily_summary(m,d,d,'EMP003'); assert (r->'totals'->>'txns')::bigint=base_n+1 and (r->'totals'->>'amount')::numeric=base_a+500,'new sale not counted exactly once';
  assert (r->'rows'->0->>'vehicles')::int=(r->'rows'->0->>'txns')::int,'vehicles <> sales';
  t2:=bp_edit_transaction(e1,gen_random_uuid(),t.txn_no,0,'Petrol','amount',800,'UPI',noz,null,'Car','TS09AB1234','summary test','test edit');
  r:=bp_daily_summary(m,d,d,'EMP003'); assert (r->'totals'->>'txns')::bigint=base_n+1,'edit created a duplicate';
  assert (r->'totals'->>'amount')::numeric=base_a+800,'edit not reflected in amount';
  assert (r->'totals'->'byPayment'->>'UPI')::numeric>=800 and (r->'totals'->>'edited')::int>=1,'edit not reflected in payment split / edited count';
  -- 4. India-time day boundaries: 23:59:59 IST and 00:00:00 IST land on different dates (UTC would put both on the same date)
  alter table transactions disable trigger tx_immutable;
  update transactions set created_at=((d-3)::timestamp+time '23:59:59') at time zone 'Asia/Kolkata' where id=t.id;
  update transactions set created_at=((d-2)::timestamp+time '00:00:00') at time zone 'Asia/Kolkata' where id=(select id from transactions where employee_id=e1 and id<>t.id order by created_at desc limit 1);
  r:=bp_daily_summary(m,d-3,d-3,'EMP003'); assert exists(select 1 from jsonb_array_elements(r->'rows') x where (x->>'txns')::int>=1),'23:59:59 IST sale is not on its own date';
  r:=bp_daily_summary(m,d-2,d-2,'EMP003'); assert exists(select 1 from jsonb_array_elements(r->'rows') x where (x->>'txns')::int>=1),'00:00:00 IST sale is not on the next date';
  -- 5. attendance status is included for management and for the employee's own rows
  perform bp_clock(e2,'in'); r:=bp_daily_summary(m,d,d,'EMP004');
  assert r->'rows'->0->>'clockStatus' in('Not clocked out','Clocked out'),'attendance status missing';
  raise notice 'ALL DAILY SUMMARY CHECKS PASSED';
end $$;
rollback;
