-- 0013_export_erase.sql : "Export & Erase All Data". Run AFTER 0001-0012. Safe to re-run. Adds objects only; running it deletes nothing.
-- Access: the OWNER, plus platform ADMIN accounts the owner has explicitly authorized. Everything below is callable by service_role only (Edge Function data-erase).
create table if not exists public.data_erase_admins(profile_id uuid primary key references public.profiles(id) on delete restrict, authorized_by uuid not null, authorized_at timestamptz not null default now());
create table if not exists public.data_erase_jobs(id uuid primary key default gen_random_uuid(), actor uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'BACKUP' check(status in('BACKUP','DOWNLOADED','DONE')), fingerprint text not null, counts jsonb not null, file_sha256 text,
  created_at timestamptz not null default now(), downloaded_at timestamptz, done_at timestamptz);
alter table public.data_erase_admins enable row level security; alter table public.data_erase_jobs enable row level security;
revoke all on public.data_erase_admins,public.data_erase_jobs from anon,authenticated;

create or replace function public.bp_can_erase(p uuid) returns boolean language sql stable security definer set search_path=public as $$
  select bp_is_live(p) and exists(select 1 from profiles x where x.id=p and (x.role='OWNER' or (x.role='ADMIN' and exists(select 1 from data_erase_admins a where a.profile_id=p)))) $$;
create or replace function public.bp_require_erase(p uuid) returns void language plpgsql stable security definer set search_path=public as $$
begin if not coalesce(bp_can_erase(p),false) then raise exception 'Permission denied: data erase' using errcode='42501'; end if; end $$;

-- Everything that gets erased (fuel_rates: older history only). The same output is the backup and the "has anything changed?" fingerprint.
create or replace function public.bp_erase_records() returns jsonb language plpgsql stable security definer set search_path=public set timezone='UTC' as $$
declare t text; rows jsonb; res jsonb:='{}';
begin
  foreach t in array array['transactions','transaction_edits','corrections','attendance','attendance_breaks','attendance_audit','attendance_corrections','shift_history',
      'fuel_deliveries','tank_dips','nozzle_readings','shift_reconciliations','expenses','audit_log','import_batches','import_rows','fuel_rates'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text),''[]''::jsonb) from public.%I x',t) into rows;
    res:=res||jsonb_build_object(t,rows);
  end loop;
  return res;
end $$;

create or replace function public.bp_erase_export(p_actor uuid) returns jsonb language plpgsql stable security definer set search_path=public set timezone='UTC' as $$
declare rec jsonb; ref jsonb;
begin
  perform bp_require_erase(p_actor);
  rec:=bp_erase_records();
  if (select sum(jsonb_array_length(value)) from jsonb_each(rec))>200000 then raise exception 'Too many records for an in-app backup. Nothing was deleted. Use a Supabase database backup.'; end if;
  select jsonb_build_object(
    'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'user_code',user_code,'full_name',full_name,'role',role,'status',status,'phone',phone,'created_at',created_at) order by user_code),'[]') from profiles where role<>'ADMIN'),
    'employee_profiles',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from employee_profiles x),
    'user_code_history',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from user_code_history x),
    'account_audit',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from account_audit x),
    'fuel_types',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from fuel_types x),
    'nozzles',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from nozzles x),
    'app_settings',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from app_settings x)) into ref;
  return jsonb_build_object('records',rec,'reference',ref,'fingerprint',md5(rec::text),'generatedAt',now(),
    'counts',(select jsonb_object_agg(key,jsonb_array_length(value)) from jsonb_each(rec)));
end $$;

create or replace function public.bp_erase_begin(p_actor uuid,p_fingerprint text,p_counts jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare j uuid;
begin
  perform bp_require_erase(p_actor);
  insert into data_erase_jobs(actor,fingerprint,counts) values(p_actor,p_fingerprint,p_counts) returning id into j;
  perform bp_log_event('data_backup_created','warn',null,null,p_actor,null,p_counts);
  return j;
end $$;

create or replace function public.bp_erase_downloaded(p_actor uuid,p_job uuid,p_sha text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require_erase(p_actor);
  update data_erase_jobs set status='DOWNLOADED',file_sha256=p_sha,downloaded_at=now() where id=p_job and actor=p_actor and status<>'DONE' and created_at>now()-interval '15 minutes';
  if not found then raise exception 'This backup has expired. Create a new backup.'; end if;
end $$;

-- One transaction: any error rolls the whole thing back, so there is no partial erase.
create or replace function public.bp_erase_execute(p_actor uuid,p_job uuid,p_phrase text) returns jsonb language plpgsql security definer set search_path=public set timezone='UTC' set lock_timeout='10s' as $$
declare j data_erase_jobs;
begin
  perform bp_require_erase(p_actor);
  select * into j from data_erase_jobs where id=p_job and actor=p_actor for update;
  if not found then raise exception 'Create a backup first.'; end if;
  if j.status='DONE' then return j.counts; end if;                       -- repeated request: nothing is deleted twice
  if j.status<>'DOWNLOADED' then raise exception 'Download the backup first.'; end if;
  if j.created_at<now()-interval '15 minutes' then raise exception 'This backup has expired. Create a new backup.'; end if;
  if p_phrase is distinct from 'ERASE ALL DATA' then raise exception 'Type ERASE ALL DATA exactly to confirm.'; end if;
  lock table transactions,transaction_edits,corrections,attendance,attendance_breaks,attendance_audit,attendance_corrections,shift_history,
    fuel_deliveries,tank_dips,nozzle_readings,shift_reconciliations,expenses,audit_log,import_batches,import_rows,fuel_rates in access exclusive mode;
  -- locked above, so nothing can be written between this check and the delete
  if md5(bp_erase_records()::text)<>j.fingerprint then raise exception 'Records changed after the backup was made. Nothing was deleted. Create a new backup.'; end if;
  create temp table _keep_rates on commit drop as
    select * from fuel_rates where effective_from>now()
    union all select * from (select distinct on (fuel_code) * from fuel_rates where effective_from<=now() order by fuel_code,effective_from desc,id desc) c;
  -- TRUNCATE without CASCADE: if some other table depends on these, it fails and nothing is removed
  truncate table transactions,transaction_edits,corrections,attendance,attendance_breaks,attendance_audit,attendance_corrections,shift_history,
    fuel_deliveries,tank_dips,nozzle_readings,shift_reconciliations,expenses,audit_log,import_batches,import_rows,fuel_rates;
  insert into fuel_rates select * from _keep_rates;
  update data_erase_jobs set status='DONE',done_at=now() where id=j.id;
  insert into audit_log(user_id,user_code,action,module,next) select p_actor,user_code,'All business data erased','data',j.counts from profiles where id=p_actor;
  perform bp_log_event('business_data_erased','critical',null,null,p_actor,null,jsonb_build_object('job',j.id,'counts',j.counts,'backup_sha256',j.file_sha256));
  return j.counts;
end $$;

create or replace function public.bp_erase_admins(p_actor uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and role='OWNER' and bp_is_live(id)) then raise exception 'Owner only' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'userId',p.user_code,'name',p.full_name,'allowed',exists(select 1 from data_erase_admins a where a.profile_id=p.id)) order by p.user_code),'[]')
    from profiles p where p.role='ADMIN' and p.status='ACTIVE');
end $$;
create or replace function public.bp_erase_set_admin(p_actor uuid,p_target uuid,p_allow boolean) returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and role='OWNER' and bp_is_live(id)) then raise exception 'Owner only' using errcode='42501'; end if;
  if not exists(select 1 from profiles where id=p_target and role='ADMIN') then raise exception 'Only Admin accounts can be authorized.'; end if;
  if p_allow then insert into data_erase_admins(profile_id,authorized_by) values(p_target,p_actor) on conflict do nothing;
  else delete from data_erase_admins where profile_id=p_target; end if;
  perform bp_log_event('data_erase_access_changed','warn',p_target,null,p_actor,null,jsonb_build_object('allow',p_allow));
end $$;

do $$ declare f text; begin foreach f in array array['bp_can_erase(uuid)','bp_require_erase(uuid)','bp_erase_records()','bp_erase_export(uuid)','bp_erase_begin(uuid,text,jsonb)',
  'bp_erase_downloaded(uuid,uuid,text)','bp_erase_execute(uuid,uuid,text)','bp_erase_admins(uuid)','bp_erase_set_admin(uuid,uuid,boolean)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
