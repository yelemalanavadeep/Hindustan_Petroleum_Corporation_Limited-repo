-- 0020: Admin Overview data layer. Reuses profiles, security_events, account_audit, password_recovery_requests and auth.sessions.
-- No new tables. Adds (1) realtime for the four tables the overview watches, (2) a "valid session" definition shared by every session
-- count/list, (3) two read-only, permission- and MFA-gated aggregate functions. Existing RLS policies are unchanged and still apply to realtime.

-- 1. realtime (RLS still filters what each subscriber receives)
do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['profiles','security_events','account_audit','password_recovery_requests'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I',t); end if; end loop; end if; end $$;

-- 2. a session is valid only if it has not passed its hard expiry. auth.sessions.not_after is read defensively (to_jsonb) because older GoTrue versions lack the column.
create or replace function public.admin_list_sessions() returns table(session_id uuid,profile_id uuid,user_code text,role text,created_at timestamptz,refreshed_at timestamptz,user_agent text) language plpgsql security definer set search_path=public,auth as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return query select s.id,p.id,p.user_code,p.role,s.created_at,s.updated_at,left(coalesce(s.user_agent,''),90) from auth.sessions s join profiles p on p.id=s.user_id where coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true) order by s.updated_at desc nulls last limit 300; end $$;

-- same keys as before (Security tab unchanged); only the session count now ignores expired sessions
create or replace function public.admin_security_summary() returns jsonb language plpgsql security definer set search_path=public,auth as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return jsonb_build_object(
   'logins24h',(select count(*) from security_events where event='login_success' and created_at>now()-interval '24 hours'),
   'failed24h',(select count(*) from security_events where event in('login_failed','login_throttled') and created_at>now()-interval '24 hours'),
   'activeSessions',(select count(*) from auth.sessions s join profiles p on p.id=s.user_id where coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true)),
   'disabledAccounts',(select count(*) from profiles where status='DISABLED'),
   'deletedAccounts',(select count(*) from profiles where status in('LOGIN_DELETED','REMOVED')),
   'pendingSetup',(select count(*) from profiles where status='PENDING_SETUP'),
   'pendingRecovery',(select count(*) from password_recovery_requests where status='PENDING'),
   'critical7d',(select count(*) from security_events where severity='critical' and created_at>now()-interval '7 days'),
   'admins',(select count(*) from profiles where role='ADMIN' and status='ACTIVE'),
   'owners',(select count(*) from profiles where role='OWNER' and status='ACTIVE')); end $$;
revoke all on function public.admin_list_sessions(),public.admin_security_summary() from public,anon;
grant execute on function public.admin_list_sessions(),public.admin_security_summary() to authenticated;

-- 3. one consistent snapshot for the overview cards. A section is omitted (not zeroed) when the caller lacks its permission.
create or replace function public.admin_overview_stats() returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare pa boolean:=has_permission('platform.accounts'); ps boolean:=has_permission('platform.security'); pr boolean:=has_permission('platform.recovery'); r jsonb:=jsonb_build_object('serverTime',now());
begin
  if not bp_is_aal2() or not (pa or ps or pr) then raise exception 'Permission denied' using errcode='42501'; end if;
  if pa then r:=r||jsonb_build_object('accounts',(select jsonb_build_object(
     'total',count(*),'active',count(*) filter(where status='ACTIVE'),'disabled',count(*) filter(where status='DISABLED'),
     'pendingSetup',count(*) filter(where status='PENDING_SETUP'),'removed',count(*) filter(where status in('LOGIN_DELETED','REMOVED')),
     'created7d',count(*) filter(where created_at>now()-interval '7 days'),
     'byRole',(select coalesce(jsonb_object_agg(role,n),'{}'::jsonb) from (select role,count(*) n from profiles where status='ACTIVE' group by role) x)) from profiles)); end if;
  if pr then r:=r||jsonb_build_object('approvals',(select jsonb_build_object('pending',count(*),'oldestAt',min(requested_at)) from password_recovery_requests where status='PENDING')); end if;
  if ps then r:=r||jsonb_build_object('security',jsonb_build_object(
     'validSessions',(select count(*) from auth.sessions s join profiles p on p.id=s.user_id where coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true)),
     'logins24h',(select count(*) from security_events where event='login_success' and created_at>now()-interval '24 hours'),
     'failed24h',(select count(*) from security_events where event in('login_failed','login_throttled') and created_at>now()-interval '24 hours'),
     'alerts7d',(select count(*) from security_events where severity in('warn','critical') and created_at>now()-interval '7 days'),
     'critical7d',(select count(*) from security_events where severity='critical' and created_at>now()-interval '7 days'),
     'lastEventAt',(select max(created_at) from security_events),
     'admins',(select count(*) from profiles where role='ADMIN' and status='ACTIVE'),
     'owners',(select count(*) from profiles where role='OWNER' and status='ACTIVE'))); end if;
  return r; end $$;

-- per-day buckets (calendar days in India time, matching the site's en-IN display). Only permitted series are included.
create or replace function public.admin_overview_activity(p_days int default 7) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare pa boolean:=has_permission('platform.accounts'); ps boolean:=has_permission('platform.security'); n int:=least(greatest(coalesce(p_days,7),1),31);
begin
  if not bp_is_aal2() or not (pa or ps) then raise exception 'Permission denied' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(obj order by day) from (
    select d.day, jsonb_strip_nulls(jsonb_build_object('day',to_char(d.day,'YYYY-MM-DD'),
      'logins',case when ps then (select count(*) from security_events e where e.event='login_success' and (e.created_at at time zone 'Asia/Kolkata')::date=d.day) end,
      'failed',case when ps then (select count(*) from security_events e where e.event in('login_failed','login_throttled') and (e.created_at at time zone 'Asia/Kolkata')::date=d.day) end,
      'alerts',case when ps then (select count(*) from security_events e where e.severity in('warn','critical') and (e.created_at at time zone 'Asia/Kolkata')::date=d.day) end,
      'adminActions',case when pa then (select count(*) from account_audit a where (a.created_at at time zone 'Asia/Kolkata')::date=d.day) end,
      'newAccounts',case when pa then (select count(*) from profiles p where (p.created_at at time zone 'Asia/Kolkata')::date=d.day) end)) as obj
    from (select ((now() at time zone 'Asia/Kolkata')::date-(n-1-i)) as day from generate_series(0,n-1) i) d) t),'[]'::jsonb); end $$;

revoke all on function public.admin_overview_stats(),public.admin_overview_activity(int) from public,anon;
grant execute on function public.admin_overview_stats(),public.admin_overview_activity(int) to authenticated;
