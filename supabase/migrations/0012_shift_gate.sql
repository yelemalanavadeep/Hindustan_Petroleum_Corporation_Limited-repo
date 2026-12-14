-- 0012_shift_gate.sql : after clock-out, employees cannot CREATE transactions (enforced in the database). Run AFTER 0001-0011. Safe to re-run.
-- Edits stay allowed (bp_edit_transaction is untouched). A new clock-in (bp_clock 'in') is the only thing that re-opens entry, because the rule reads the latest attendance row.
-- No table, row, audit log or attendance record is changed; only this one function is replaced (same signature/grants).
create or replace function public.bp_create_transaction(p_actor uuid,p_key uuid,p_fuel text,p_mode text,p_value numeric,p_payment text,p_nozzle text,p_disp numeric,p_vehicle text,p_reg text,p_notes text) returns public.transactions language plpgsql security definer set search_path=public as $$
declare r numeric;c record;t transactions;
begin
  perform bp_require(p_actor,'tx.create');
  if p_key is null then raise exception 'Idempotency key required'; end if;
  select * into t from transactions where idempotency_key=p_key;
  if found then if t.employee_id<>p_actor then raise exception 'Duplicate key'; end if; return t; end if;
  -- SHIFT GATE (0012): a non-management user whose latest real attendance entry is clocked out cannot create transactions until a new clock-in.
  -- Owner/Manager (anyone holding tx.edit_all) are exempt. Editing (bp_edit_transaction) is deliberately NOT gated.
  if not bp_has_perm(p_actor,'tx.edit_all') and exists(
      select 1 from (select clock_out from attendance where employee_id=p_actor and voided_at is null and status is null and clock_in<>''
                     order by work_date desc,coalesce(clock_in_at,created_at) desc limit 1) l where l.clock_out<>'') then
    raise exception 'Your shift has ended. New transactions are disabled. You can still edit existing transactions.';
  end if;
  if p_value is null or p_value<=0 or p_value>10000000 then raise exception 'Enter a value greater than zero.'; end if;
  if not exists(select 1 from nozzles where id=p_nozzle and fuel_code=p_fuel and active) then raise exception 'Nozzle does not match the fuel type.'; end if;
  if not (p_vehicle=any(_bp_list('vehicles',array['Bike','Scooter','Car','SUV','Auto Rickshaw','Van','Lorry / Truck','Bus','Tractor','Other']))) then raise exception 'Invalid vehicle or payment method.'; end if;
  if not (p_payment=any(_bp_list('payments',array['Cash','UPI','Card','Authorized Credit']))) then raise exception 'Invalid vehicle or payment method.'; end if;
  -- AUTHORITATIVE rate: latest effective server-side rate. A browser-supplied rate does not exist in this signature.
  select rate into r from fuel_rates where fuel_code=p_fuel and effective_from<=now() order by effective_from desc,id desc limit 1;
  if r is null or r<=0 then raise exception 'No verified fuel rate is available for %. Transaction rejected.',p_fuel; end if;
  select * into c from bp_calc(p_mode,p_value,r);
  insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method,nozzle_id,dispenser_litres,vehicle_type,registration,notes)
   values(p_key,p_actor,p_fuel,r,p_mode,p_value,c.litres,c.amount,'v1-half-up-litres6-money2',p_payment,p_nozzle,p_disp,p_vehicle,upper(left(coalesce(p_reg,''),20)),left(coalesce(p_notes,''),500))
   on conflict(idempotency_key) do nothing returning * into t;
  if t.id is null then select * into t from transactions where idempotency_key=p_key and employee_id=p_actor; end if;
  if t.id is null then raise exception 'Duplicate key'; end if;
  perform bp_log(p_actor,'New fuel transaction TXN-'||lpad(t.txn_no::text,6,'0'),'Transactions');
  return t;
end $$;

revoke all on function public.bp_create_transaction(uuid,uuid,text,text,numeric,text,text,numeric,text,text,text) from public,anon,authenticated;
grant execute on function public.bp_create_transaction(uuid,uuid,text,text,numeric,text,text,numeric,text,text,text) to service_role;
