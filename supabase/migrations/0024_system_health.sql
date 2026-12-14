-- 0024_system_health.sql : System Health Monitor. Run AFTER 0001-0023. Safe to re-run. Adds objects only; running it changes no existing data.
-- Two small tables: system_health_checks (one row per health check run, last 500 kept) and system_errors (one row per server-side
-- failure of an Edge Function, HTTP 5xx only, last 30 days kept). Neither stores messages, request bodies, tokens, keys or user data:
-- only the function name, an error code and the HTTP status.
-- Access = permission platform.security (Admins). All functions are service_role only (Edge Function system-health / _shared/core.ts).

create table if not exists public.system_health_checks(
  id bigserial primary key,
  created_at timestamptz not null default now(),
  run_by uuid references public.profiles(id) on delete set null,
  status text not null check(status in('OK','DEGRADED','DOWN')),
  duration_ms int not null check(duration_ms>=0),
  checks jsonb not null);                                   -- [{key,group,label,status,ms,note,critical}] : no secrets, no URLs
create index if not exists system_health_checks_created_idx on public.system_health_checks(created_at desc);
create index if not exists system_health_checks_status_idx on public.system_health_checks(status,id desc);
create table if not exists public.system_errors(
  id bigserial primary key,
  created_at timestamptz not null default now(),
  source text not null check(source ~ '^[a-z0-9-]{1,40}$'),  -- Edge Function name
  code text not null check(code ~ '^[A-Z_]{1,30}$'),         -- our own error code, e.g. INTERNAL
  http_status int not null check(http_status between 500 and 599));
create index if not exists system_errors_created_idx on public.system_errors(created_at desc);
alter table public.system_health_checks enable row level security; alter table public.system_errors enable row level security;
revoke all on public.system_health_checks,public.system_errors from anon,authenticated;

-- Called by every Edge Function when it answers with a server error. Never raises: monitoring must not break a request.
create or replace function public.bp_error_log(p_source text,p_code text,p_status int) returns void language plpgsql security definer set search_path=public as $$
begin
  if coalesce(p_source,'')!~'^[a-z0-9-]{1,40}$' or coalesce(p_code,'')!~'^[A-Z_]{1,30}$' or p_status is null or p_status not between 500 and 599 then return; end if;
  if (select count(*) from system_errors where created_at>now()-interval '1 minute')>=100 then return; end if;   -- flood guard
  insert into system_errors(source,code,http_status) values(p_source,p_code,p_status);
  delete from system_errors where created_at<now()-interval '30 days';
  delete from system_errors where id in (select id from system_errors order by id desc offset 5000);
exception when others then return;
end $$;

-- What the database itself can tell us: it answers, which required tables exist, which tables lack row-level security.
create or replace function public.bp_health_probe() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare t text; miss text[]:='{}'; norls text[];
begin
  foreach t in array array['profiles','permissions','role_permissions','security_events','transactions','fuel_rates','attendance','audit_log','app_settings',
    'data_erase_jobs','data_backups','system_health_checks','system_errors'] loop
    if to_regclass('public.'||t) is null then miss:=miss||t; end if; end loop;
  foreach t in array array['bp_has_perm(uuid,text)','bp_log_event(text,text,uuid,text,uuid,text,jsonb)','bp_rate_check(text,text,text,int,int,int)'] loop
    if to_regprocedure('public.'||t) is null then miss:=miss||(split_part(t,'(',1)||'()'); end if; end loop;
  select coalesce(array_agg(c.relname::text order by c.relname),'{}') into norls from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in('r','p') and not c.relrowsecurity;
  return jsonb_build_object('time',now(),'missing',to_jsonb(miss),'noRls',to_jsonb(norls));
end $$;

-- Saves one health check run and trims old ones.
create or replace function public.bp_health_record(p_actor uuid,p_status text,p_ms int,p_checks jsonb) returns bigint language plpgsql security definer set search_path=public as $$
declare i bigint;
begin
  if not coalesce(bp_has_perm(p_actor,'platform.security'),false) then raise exception 'Permission denied' using errcode='42501'; end if;
  if p_status is null or p_status not in('OK','DEGRADED','DOWN') or p_ms is null or p_ms<0 or jsonb_typeof(p_checks) is distinct from 'array'
     or jsonb_array_length(p_checks)>100 or octet_length(p_checks::text)>60000 then raise exception 'Invalid health result.'; end if;
  insert into system_health_checks(run_by,status,duration_ms,checks) values(p_actor,p_status,p_ms,p_checks) returning id into i;
  delete from system_health_checks where id in (select id from system_health_checks order by id desc offset 500);
  return i;
end $$;

-- Everything the screen shows besides the live checks. Counts and event NAMES only: no user IDs, IP hashes, details or messages.
create or replace function public.bp_health_summary(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare dbsize bigint; bcount bigint:=0; bbytes bigint:=0;
begin
  if not coalesce(bp_has_perm(p_actor,'platform.security'),false) then raise exception 'Permission denied' using errcode='42501'; end if;
  begin dbsize:=pg_database_size(current_database()); exception when others then dbsize:=null; end;
  if to_regclass('public.data_backups') is not null then execute 'select count(*),coalesce(sum(size_bytes),0) from public.data_backups' into bcount,bbytes; end if;
  return jsonb_build_object(
   'serverTime',now(),
   'lastCheck',(select jsonb_build_object('id',h.id,'at',h.created_at,'status',h.status,'ms',h.duration_ms,'by',(select user_code from profiles where id=h.run_by)) from system_health_checks h order by h.id desc limit 1),
   'lastHealthy',(select jsonb_build_object('id',h.id,'at',h.created_at,'ms',h.duration_ms,'by',(select user_code from profiles where id=h.run_by)) from system_health_checks h where h.status='OK' order by h.id desc limit 1),
   'history',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'at',x.created_at,'status',x.status,'ms',x.duration_ms) order by x.id desc),'[]'::jsonb)
              from (select id,created_at,status,duration_ms from system_health_checks order by id desc limit 15) x),
   'errors',jsonb_build_object(
     'last24h',(select count(*) from system_errors where created_at>now()-interval '24 hours'),
     'last7d',(select count(*) from system_errors where created_at>now()-interval '7 days'),
     'bySource',(select coalesce(jsonb_agg(jsonb_build_object('source',s.source,'count',s.n) order by s.n desc,s.source),'[]'::jsonb)
                 from (select source,count(*) n from system_errors where created_at>now()-interval '7 days' group by source order by count(*) desc,source limit 5) s),
     'recent',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.created_at,'source',e.source,'code',e.code,'status',e.http_status) order by e.id desc),'[]'::jsonb)
               from (select * from system_errors order by id desc limit 20) e)),
   'security',jsonb_build_object(
     'failedSignIns24h',(select count(*) from security_events where event in('login_failed','login_throttled') and created_at>now()-interval '24 hours'),
     'alerts7d',(select count(*) from security_events where severity in('warn','critical') and created_at>now()-interval '7 days'),
     'critical7d',(select count(*) from security_events where severity='critical' and created_at>now()-interval '7 days'),
     'recent',(select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'at',v.created_at,'event',v.event,'severity',v.severity) order by v.id desc),'[]'::jsonb)
               from (select id,created_at,event,severity from security_events where severity in('warn','critical') and created_at>now()-interval '7 days' order by id desc limit 10) v)),
   'storage',jsonb_build_object('databaseBytes',dbsize,'backupCopies',bcount,'backupBytes',bbytes));
end $$;

do $$ declare f text; begin foreach f in array array['bp_error_log(text,text,int)','bp_health_probe()','bp_health_record(uuid,text,int,jsonb)','bp_health_summary(uuid)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
