-- 0011_daily_summary.sql : daily employee-wise transaction summaries. READ-ONLY. Run AFTER 0001-0010. Safe to re-run.
-- Computed on the server, at request time, from the live `transactions` and `attendance` tables (so edited transactions are always included, nothing is stored or cached).
-- Business timezone: Asia/Kolkata. A sale belongs to the IST calendar date of its created_at. One transaction row = counted once (no joins multiply it).
-- Access (checked here, not in the browser): tx.read_all (Owner/Manager/Accountant) = any employee; tx.read_own = own rows only. Attendance fields need attendance.read_all (or own rows).
-- Vehicles = number of sales (the same definition the dashboard uses for "Vehicles Served").
create or replace function public.bp_daily_summary(p_actor uuid,p_from date,p_to date,p_emp text) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_mgr boolean;v_emp uuid;v_att boolean;v_res jsonb;v_lo timestamptz;v_hi timestamptz;v_pay text[];
begin
  if p_from is null or p_to is null or p_to<p_from then raise exception 'Choose a valid date range.'; end if;
  if p_to-p_from>61 then raise exception 'Choose 62 days or fewer.'; end if;
  v_mgr:=bp_has_perm(p_actor,'tx.read_all');
  if coalesce(trim(p_emp),'')<>'' then
    select id into v_emp from profiles where lower(user_code)=lower(trim(p_emp)) and role<>'ADMIN';
    if v_emp is null then raise exception 'Choose an employee.'; end if;
  end if;
  if not v_mgr then                                   -- employees: own records only, whatever was asked for
    if not bp_has_perm(p_actor,'tx.read_own') or (v_emp is not null and v_emp<>p_actor) then raise exception 'Permission denied: summary' using errcode='42501'; end if;
    v_emp:=p_actor;
  end if;
  v_att:=(not v_mgr) or bp_has_perm(p_actor,'attendance.read_all');
  v_lo:=p_from::timestamp at time zone 'Asia/Kolkata'; v_hi:=(p_to+1)::timestamp at time zone 'Asia/Kolkata';
  v_pay:=_bp_list('payments',array['Cash','UPI','Card','Authorized Credit']);
  with tx as (
    select t.id,t.employee_id,(t.created_at at time zone 'Asia/Kolkata')::date d,t.fuel_code,t.litres,t.amount,t.payment_method,coalesce(t.vehicle_type,'Unknown') vehicle_type,t.edit_count
    from transactions t where t.status='COMPLETED' and t.created_at>=v_lo and t.created_at<v_hi and (v_emp is null or t.employee_id=v_emp)),
  agg as (select employee_id,d,count(*) n,sum(amount) amt,sum(litres) lt,count(*) filter(where edit_count>0) ed from tx group by employee_id,d),
  fl as (select employee_id,d,jsonb_object_agg(k,s) j from (select employee_id,d,fuel_code k,sum(litres) s from tx group by 1,2,3) x group by 1,2),
  py as (select employee_id,d,jsonb_object_agg(k,s) j from (select employee_id,d,payment_method k,sum(amount) s from tx group by 1,2,3) x group by 1,2),
  vh as (select employee_id,d,jsonb_object_agg(k,s) j from (select employee_id,d,vehicle_type k,count(*) s from tx group by 1,2,3) x group by 1,2),
  pairs as (
    select employee_id,d from agg
    union select a.employee_id,a.work_date from attendance a where v_att and a.work_date between p_from and p_to and a.voided_at is null and (v_emp is null or a.employee_id=v_emp)
    union select p.id,g::date from profiles p,generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') g
      where v_att and p_from=p_to and p.role='EMPLOYEE' and p.status='ACTIVE' and (v_emp is null or p.id=v_emp)),   -- one-day view lists every active employee, even with no activity
  rq as (
    select pr.employee_id,pr.d,p.user_code,p.full_name,p.role,coalesce(ag.n,0) n,coalesce(ag.amt,0) amt,coalesce(ag.lt,0) lt,coalesce(ag.ed,0) ed,
      coalesce(fl.j,'{}'::jsonb) fj,coalesce(py.j,'{}'::jsonb) pj,coalesce(vh.j,'{}'::jsonb) vj,
      coalesce((select h.to_shift from shift_history h where h.employee_id=pr.employee_id and (h.created_at at time zone 'Asia/Kolkata')::date<=pr.d order by h.id desc limit 1),
               (select h.from_shift from shift_history h where h.employee_id=pr.employee_id order by h.id limit 1),ep.shift) shift,
      att.id aid,att.work_date aw,att.clock_in ci,att.clock_out co,att.status ast
    from pairs pr join profiles p on p.id=pr.employee_id and p.role<>'ADMIN'
    left join employee_profiles ep on ep.profile_id=pr.employee_id
    left join agg ag on ag.employee_id=pr.employee_id and ag.d=pr.d
    left join fl on fl.employee_id=pr.employee_id and fl.d=pr.d
    left join py on py.employee_id=pr.employee_id and py.d=pr.d
    left join vh on vh.employee_id=pr.employee_id and vh.d=pr.d
    -- the attendance entry of that date; a night shift that ended after midnight is shown on the date it ended too
    left join lateral (select a.* from attendance a where a.employee_id=pr.employee_id and a.voided_at is null
        and (a.work_date=pr.d or (a.work_date=pr.d-1 and a.clock_out_at is not null and (a.clock_out_at at time zone 'Asia/Kolkata')::date=pr.d))
        order by a.work_date desc limit 1) att on v_att)
  select jsonb_build_object(
    'timezone','Asia/Kolkata','from',p_from,'to',p_to,'payments',to_jsonb(v_pay),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('date',rq.d,'empId',rq.user_code,'name',rq.full_name,'role',rq.role,'shift',rq.shift,
        'clockIn',nullif(rq.ci,''),'clockOut',nullif(rq.co,''),'attDate',rq.aw,
        'clockStatus',case when not v_att then null when rq.aid is null then 'No clock-in' when rq.ast is not null then rq.ast when coalesce(rq.ci,'')='' then 'No clock-in' when rq.co='' then 'Not clocked out' else 'Clocked out' end,
        'txns',rq.n,'vehicles',rq.n,'litres',rq.lt,'petrol',coalesce((rq.fj->>'Petrol')::numeric,0),'diesel',coalesce((rq.fj->>'Diesel')::numeric,0),'amount',rq.amt,'edited',rq.ed,
        'byFuel',rq.fj,'byPayment',rq.pj,'byVehicle',rq.vj) order by rq.d desc,rq.full_name) from rq),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(jsonb_build_object('date',x.d,'txns',x.n,'vehicles',x.n,'litres',x.lt,'petrol',x.pl,'diesel',x.dl,'amount',x.amt,
        'byPayment',(select jsonb_object_agg(q.k,q.s) from (select payment_method k,sum(amount) s from tx where tx.d=x.d group by 1) q)) order by x.d desc)
      from (select d,count(*) n,sum(litres) lt,coalesce(sum(litres) filter(where fuel_code='Petrol'),0) pl,coalesce(sum(litres) filter(where fuel_code='Diesel'),0) dl,sum(amount) amt from tx group by d) x),'[]'::jsonb),
    'totals',(select jsonb_build_object('txns',count(*),'vehicles',count(*),'litres',coalesce(sum(litres),0),'petrol',coalesce(sum(litres) filter(where fuel_code='Petrol'),0),
        'diesel',coalesce(sum(litres) filter(where fuel_code='Diesel'),0),'amount',coalesce(sum(amount),0),'edited',count(*) filter(where edit_count>0),
        'byFuel',coalesce((select jsonb_object_agg(k,s) from (select fuel_code k,sum(litres) s from tx group by 1) q),'{}'::jsonb),
        'byPayment',coalesce((select jsonb_object_agg(k,s) from (select payment_method k,sum(amount) s from tx group by 1) q),'{}'::jsonb),
        'byVehicle',coalesce((select jsonb_object_agg(k,s) from (select vehicle_type k,count(*) s from tx group by 1) q),'{}'::jsonb)) from tx))
  into v_res;
  return v_res;
end $$;
revoke all on function public.bp_daily_summary(uuid,date,date,text) from public,anon,authenticated;
grant execute on function public.bp_daily_summary(uuid,date,date,text) to service_role;
