-- 0007: safe import of old browser data (preview / dedupe / history) + monitoring view. Never overwrites existing rows.
insert into public.permissions(key,label,locked) values('data.import','Import legacy business data',true) on conflict(key) do update set locked=true;
insert into public.role_permissions(role,permission) values('OWNER','data.import') on conflict do nothing;
create table if not exists public.import_batches(id uuid primary key default gen_random_uuid(), kind text not null, source text, committed boolean not null default false, total int not null, inserted int not null default 0, duplicates int not null default 0, errors int not null default 0, error_detail jsonb, created_by uuid not null, created_at timestamptz not null default now());
create table if not exists public.import_rows(fingerprint text primary key, batch_id uuid not null references public.import_batches(id), kind text not null, created_at timestamptz not null default now());
alter table public.import_batches enable row level security; alter table public.import_rows enable row level security;
revoke all on public.import_batches,public.import_rows from anon,authenticated; grant select on public.import_batches to authenticated;
drop policy if exists ib_read on public.import_batches;
create policy ib_read on public.import_batches for select to authenticated using (has_permission('data.import'));
-- monitoring: failed operations in the last 24h (readable by platform admins through the security tab / SQL editor)
create or replace view public.v_failed_operations with (security_invoker=true) as
 select event,count(*) n,max(created_at) last_at from public.security_events where severity<>'info' and created_at>now()-interval '24 hours' group by event;
revoke all on public.v_failed_operations from anon,authenticated;

create or replace function public.bp_import(p_actor uuid,p_kind text,p_rows jsonb,p_commit boolean,p_source text default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb;i int:=0;fp text;e uuid;errs jsonb:='[]';ins int:=0;dup int:=0;b uuid:=gen_random_uuid();msg text;calc record;k uuid;att uuid;br jsonb;
begin
  perform bp_require(p_actor,'data.import');
  if p_kind not in('tx','attendance','delivery','dip','expense','reading') then raise exception 'Unknown import kind'; end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>5000 then raise exception 'Send an array of at most 5000 rows'; end if;
  insert into import_batches(id,kind,source,committed,total,created_by) values(b,p_kind,left(p_source,80),p_commit,jsonb_array_length(p_rows),p_actor);
  for r in select * from jsonb_array_elements(p_rows) loop
    i:=i+1; msg:=null;
    begin
      if p_kind='tx' then
        e:=(select id from profiles where lower(user_code)=lower(r->>'empId') and role='EMPLOYEE');
        if e is null then raise exception 'Unknown employee %',r->>'empId'; end if;
        if not exists(select 1 from fuel_types where code=r->>'fuel') then raise exception 'Unknown fuel %',r->>'fuel'; end if;
        if (r->>'mode') not in('amount','litres') or coalesce((r->>'rate')::numeric,0)<=0 then raise exception 'Invalid mode or rate'; end if;
        select * into calc from bp_calc(r->>'mode',case when r->>'mode'='amount' then (r->>'amount')::numeric else (r->>'litres')::numeric end,(r->>'rate')::numeric);
        if calc.litres<>(r->>'litres')::numeric or calc.amount<>(r->>'amount')::numeric then raise exception 'Stored litres/amount do not match the exact calculation (kept for review, not imported)'; end if;
        fp:=md5(concat_ws('|','tx',e,r->>'ts',r->>'fuel',r->>'amount',r->>'litres',r->>'rate',r->>'nozzle'));
      elsif p_kind='attendance' then
        e:=(select id from profiles where lower(user_code)=lower(r->>'empId') and role='EMPLOYEE'); if e is null then raise exception 'Unknown employee %',r->>'empId'; end if;
        fp:=md5(concat_ws('|','att',e,r->>'date'));
        if (r->>'date')::date is null then raise exception 'Bad date'; end if;
      elsif p_kind='delivery' then
        if not exists(select 1 from fuel_types where code=r->>'fuel') or coalesce((r->>'qty')::numeric,0)<=0 or coalesce(trim(r->>'supplier'),'')='' then raise exception 'Invalid delivery'; end if;
        fp:=md5(concat_ws('|','del',r->>'ts',r->>'fuel',r->>'qty',r->>'supplier',r->>'ref'));
      elsif p_kind='dip' then
        if not exists(select 1 from fuel_types where code=r->>'fuel') or coalesce((r->>'actual')::numeric,-1)<0 then raise exception 'Invalid dip'; end if;
        fp:=md5(concat_ws('|','dip',r->>'ts',r->>'fuel',r->>'actual'));
      elsif p_kind='expense' then
        if coalesce(trim(r->>'title'),'')='' or coalesce((r->>'amount')::numeric,0)<=0 or (r->>'date')::date is null then raise exception 'Invalid expense'; end if;
        fp:=md5(concat_ws('|','exp',r->>'date',r->>'title',r->>'amount',r->>'category'));
      else
        if not exists(select 1 from nozzles where id=r->>'nozzle') or coalesce((r->>'close')::numeric,-1)<coalesce((r->>'open')::numeric,0) then raise exception 'Invalid reading'; end if;
        fp:=md5(concat_ws('|','rd',r->>'nozzle',r->>'date',r->>'shift',r->>'open',r->>'close'));
      end if;
      if exists(select 1 from import_rows where fingerprint=fp) or (p_kind='attendance' and exists(select 1 from attendance where employee_id=e and work_date=(r->>'date')::date)) then dup:=dup+1; continue; end if;
      if p_commit then
        if p_kind='tx' then
          k:=case when (r->>'key') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and not exists(select 1 from transactions where idempotency_key=(r->>'key')::uuid) then (r->>'key')::uuid else md5(fp)::uuid end;
          insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method,nozzle_id,dispenser_litres,vehicle_type,registration,notes,created_at)
           values(k,e,r->>'fuel',(r->>'rate')::numeric,r->>'mode',case when r->>'mode'='amount' then (r->>'amount')::numeric else (r->>'litres')::numeric end,(r->>'litres')::numeric,(r->>'amount')::numeric,coalesce(r->>'calcVersion','v1-half-up-litres6-money2'),coalesce(r->>'pay','Cash'),r->>'nozzle',nullif(r->>'dispLitres','')::numeric,r->>'vehicle',r->>'reg',r->>'notes',(r->>'ts')::timestamptz);
        elsif p_kind='attendance' then
          insert into attendance(employee_id,work_date,clock_in,clock_out,status,marked_by) values(e,(r->>'date')::date,coalesce(r->>'in',''),coalesce(r->>'out',''),nullif(r->>'status',''),p_actor) returning id into att;
          for br in select * from jsonb_array_elements(coalesce(r->'breaks','[]')) loop insert into attendance_breaks(attendance_id,started,ended) values(att,br->>'s',nullif(br->>'e','')); end loop;
        elsif p_kind='delivery' then
          insert into fuel_deliveries(fuel_code,supplier,ref,quantity,price,invoice,notes,created_by,created_at) values(r->>'fuel',r->>'supplier',r->>'ref',(r->>'qty')::numeric,coalesce((r->>'price')::numeric,0),r->>'invoice',r->>'notes',p_actor,(r->>'ts')::timestamptz);
        elsif p_kind='dip' then
          insert into tank_dips(fuel_code,expected,actual,created_by,created_at) values(r->>'fuel',coalesce((r->>'expected')::numeric,0),(r->>'actual')::numeric,p_actor,(r->>'ts')::timestamptz);
        elsif p_kind='expense' then
          insert into expenses(title,category,amount,expense_date,payment,description,receipt_name,receipt_data,created_by) values(r->>'title',coalesce(r->>'category','Other Expenses'),(r->>'amount')::numeric,(r->>'date')::date,r->>'pay',r->>'description',r->>'receiptName',r->>'receipt',p_actor);
        else
          insert into nozzle_readings(nozzle_id,read_date,shift,employee_code,opening,closing,litres,created_by) values(r->>'nozzle',(r->>'date')::date,coalesce(r->>'shift','Morning'),r->>'emp',(r->>'open')::numeric,(r->>'close')::numeric,round((r->>'close')::numeric-(r->>'open')::numeric,3),p_actor);
        end if;
        insert into import_rows(fingerprint,batch_id,kind) values(fp,b,p_kind);
      end if;
      ins:=ins+1;
    exception when others then
      errs:=errs||jsonb_build_object('row',i,'error',sqlerrm);
    end;
  end loop;
  update import_batches set inserted=case when p_commit then ins else 0 end,duplicates=dup,errors=jsonb_array_length(errs),error_detail=case when jsonb_array_length(errs)>0 then errs end where id=b;
  perform bp_log(p_actor,(case when p_commit then 'Legacy import committed: ' else 'Legacy import preview: ' end)||p_kind,'Import',null,jsonb_build_object('batch',b,'new',ins,'duplicates',dup,'errors',jsonb_array_length(errs)));
  return jsonb_build_object('batch',b,'committed',p_commit,'total',jsonb_array_length(p_rows),'new',ins,'duplicates',dup,'errors',errs);
end $$;
revoke all on function public.bp_import(uuid,text,jsonb,boolean,text) from public,anon,authenticated; grant execute on function public.bp_import(uuid,text,jsonb,boolean,text) to service_role;
-- bootstrap audit (security log) helper is bp_log_event; bootstrap-admin calls it.
