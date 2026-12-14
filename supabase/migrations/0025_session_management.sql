-- 0025_session_management.sql : Advanced session management. Run AFTER 0001-0024. ADDITIVE and safe to re-run. Contains no accounts, passwords or keys.
--
-- Supabase Auth keeps only LIVE sessions (auth.sessions) and, because sign-in goes through the auth-login Edge Function, it records the SERVER's
-- User-Agent and address, not the person's. This migration adds:
--   1. public.user_sessions   : one row per session with the person's real browser / system / masked network, last activity and, once it ends, WHY it ended
--                               (this is the session history). No passwords, tokens or full IP addresses are stored.
--   2. bp_session_start / bp_session_check : record a session; confirm a session still exists (and note activity).
--   3. bp_session_list / _history / _alerts : read functions with permission checks (own sessions; or platform.security; or an account you manage).
--   4. extended REUSED functions : _bp_kill_sessions, bp_revoke_session, bp_revoke_sessions now also close the history row; bp_revoke_session also lets a
--                               person end THEIR OWN session. New: bp_revoke_other_sessions.
--   5. SERVER-SIDE ENFORCEMENT for direct database access: is_session_alive() is added to has_permission(), is_live(), my_permissions() and the three
--                               policies that only checked auth.uid(). A revoked session's unexpired access token therefore stops reading data at once.
-- Every bp_* function is service_role only (called by the Edge Functions with the VERIFIED actor id). Browsers can call only is_session_alive().

-- ============================================================ 1. session metadata + history
create table if not exists public.user_sessions(
  session_id uuid primary key,                                   -- = auth.sessions.id (no foreign key: Auth deletes its row when a session ends, ours stays as history)
  profile_id uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  method text not null default 'password' check(method in('password','password_change')),
  user_agent text, browser text, os text,
  device_type text not null default 'unknown' check(device_type in('desktop','mobile','tablet','bot','unknown')),
  device_label text not null default 'Unknown device', device_key text not null default '',
  ip_hash text, ip_label text, net_hash text,                    -- peppered hashes + a MASKED display form (49.37.x.x); the address itself is never stored
  flags text[] not null default '{}',
  ended_at timestamptz,
  ended_reason text check(ended_reason in('logout','revoked_by_user','revoked_others','revoked_by_admin','revoked_all_by_admin','password_changed','account_security','expired')),
  ended_by uuid);
create index if not exists user_sessions_profile_idx on public.user_sessions(profile_id,started_at desc);
create index if not exists user_sessions_open_idx on public.user_sessions(profile_id) where ended_at is null;
create index if not exists user_sessions_flag_idx on public.user_sessions(started_at desc) where cardinality(flags)>0;
alter table public.user_sessions enable row level security;      -- no policies: only service_role (Edge Functions / SECURITY DEFINER functions) can read or write
revoke all on public.user_sessions from anon,authenticated;

-- how serious a set of flags is (null = nothing to report)
create or replace function public._bp_flag_severity(p_flags text[]) returns text language sql immutable as $$
  select case
    when 'AFTER_FAILED_LOGINS'=any(p_flags) and ('NEW_DEVICE'=any(p_flags) or 'NEW_NETWORK'=any(p_flags)) then 'critical'
    when ('NEW_DEVICE'=any(p_flags) and 'NEW_NETWORK'=any(p_flags)) or 'AFTER_FAILED_LOGINS'=any(p_flags) or 'AUTOMATED_CLIENT'=any(p_flags) or 'MANY_SESSIONS'=any(p_flags) or 'MFA_NOT_COMPLETED'=any(p_flags) then 'warn'
    when cardinality(p_flags)>0 then 'info' else null end $$;

-- ============================================================ 2. record a session / confirm it still exists
-- Called by auth-login and change-password right after Supabase Auth issues the session, and by auth-session for any session that has no record yet
-- (sessions that pre-date this migration, or the admin console's direct sign-in). Idempotent: the first record wins.
create or replace function public.bp_session_start(p_session uuid,p_profile uuid,p_ua text,p_ip_hash text,p_ip_label text,p_net_hash text,p_device jsonb,p_method text default 'password')
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare s record; dtype text; dkey text; prev int; fl text[]:='{}'; fails int; active int; sev text; ev text; lbl text;
begin
  select * into s from auth.sessions where id=p_session and user_id=p_profile;
  if not found then raise exception 'Session not found'; end if;
  if exists(select 1 from user_sessions where session_id=p_session) then
    return jsonb_build_object('new',false,'flags',(select to_jsonb(flags) from user_sessions where session_id=p_session)); end if;
  if p_method is null or p_method not in('password','password_change') then p_method:='password'; end if;
  dtype:=case when (p_device->>'type') in('desktop','mobile','tablet','bot','unknown') then p_device->>'type' else 'unknown' end;
  dkey:=left(coalesce(p_device->>'key',''),80); lbl:=left(coalesce(nullif(p_device->>'label',''),'Unknown device'),80);
  -- housekeeping for this person: sessions that no longer exist were closed by expiry or sign-out; history older than 180 days is dropped
  update user_sessions u set ended_at=u.last_seen_at,ended_reason='expired' where u.profile_id=p_profile and u.ended_at is null and not exists(select 1 from auth.sessions a where a.id=u.session_id);
  delete from user_sessions where profile_id=p_profile and ended_at is not null and ended_at<now()-interval '180 days';
  -- risk flags. "New" only means something once the account has a history, so a first sign-in is never flagged.
  select count(*) into prev from user_sessions where profile_id=p_profile;
  if prev>0 then
    if dkey<>'' and not exists(select 1 from user_sessions where profile_id=p_profile and device_key=dkey) then fl:=fl||'NEW_DEVICE'::text; end if;
    if p_net_hash is not null and not exists(select 1 from user_sessions where profile_id=p_profile and net_hash=p_net_hash) then fl:=fl||'NEW_NETWORK'::text; end if;
  end if;
  select count(*) into fails from security_events where profile_id=p_profile and event='login_failed' and created_at between s.created_at-interval '30 minutes' and s.created_at+interval '1 minute';
  if fails>=4 then fl:=fl||'AFTER_FAILED_LOGINS'::text; end if;
  if dtype='bot' then fl:=fl||'AUTOMATED_CLIENT'::text; end if;
  select count(*) into active from auth.sessions a where a.user_id=p_profile and coalesce((to_jsonb(a)->>'not_after')::timestamptz>now(),true);
  if active>5 then fl:=fl||'MANY_SESSIONS'::text; end if;
  insert into user_sessions(session_id,profile_id,started_at,last_seen_at,method,user_agent,browser,os,device_type,device_label,device_key,ip_hash,ip_label,net_hash,flags)
    values(p_session,p_profile,s.created_at,now(),p_method,left(p_ua,300),left(p_device->>'browser',60),left(p_device->>'os',40),dtype,lbl,dkey,p_ip_hash,left(p_ip_label,60),p_net_hash,fl)
    on conflict(session_id) do nothing;
  sev:=_bp_flag_severity(fl);
  if sev is not null then
    ev:=case when sev='info' then 'session_new_device' else 'suspicious_session' end;
    perform bp_log_event(ev,sev,p_profile,null,p_profile,p_ip_hash,jsonb_build_object('session',p_session,'flags',to_jsonb(fl),'device',lbl,'network',p_ip_label)); end if;
  return jsonb_build_object('new',true,'flags',to_jsonb(fl),'severity',sev);
end $$;

-- TRUE while the session exists (and is not past its hard expiry). Notes activity at most once a minute. Called by every Edge Function request.
create or replace function public.bp_session_check(p_session uuid,p_profile uuid) returns boolean language plpgsql security definer set search_path=public,auth as $$
begin
  if not exists(select 1 from auth.sessions s where s.id=p_session and s.user_id=p_profile and coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true)) then return false; end if;
  update user_sessions set last_seen_at=now() where session_id=p_session and ended_at is null and last_seen_at<now()-interval '60 seconds';
  return true;
end $$;

-- closes history rows with the reason. Called BEFORE the sessions are deleted so the specific reason is kept (_bp_kill_sessions only closes rows still open).
create or replace function public.bp_session_mark(p_profile uuid,p_reason text,p_by uuid,p_session uuid default null,p_except uuid default null) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  if p_reason is null or p_reason not in('logout','revoked_by_user','revoked_others','revoked_by_admin','revoked_all_by_admin','password_changed','account_security','expired') then raise exception 'Invalid reason'; end if;
  update user_sessions set ended_at=now(),ended_reason=p_reason,ended_by=p_by
   where profile_id=p_profile and ended_at is null and (p_session is null or session_id=p_session) and (p_except is null or session_id<>p_except);
end $$;

-- ============================================================ 3. REUSED functions, extended in place (same names and signatures)
-- every way an account's sessions are ended (disable, role change, password reset, MFA reset, recovery, ...) now also closes the history rows
create or replace function public._bp_kill_sessions(p_profile uuid,p_block boolean default false,p_wipe boolean default false) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  update public.user_sessions set ended_at=now(),ended_reason='account_security' where profile_id=p_profile and ended_at is null;
  delete from auth.refresh_tokens where user_id=p_profile::text;
  delete from auth.sessions where user_id=p_profile;
  if p_block then update auth.users set banned_until='infinity' where id=p_profile; end if;
  if p_wipe then update auth.users set encrypted_password='' where id=p_profile; end if;
end $$;

-- who may look at / manage sessions: your own; everyone's with platform.security; an account you are allowed to manage (same rule as the rest of account management)
create or replace function public._bp_session_scope(p_actor uuid,p_target uuid) returns void language plpgsql stable security definer set search_path=public as $$
begin
  if not bp_is_live(p_actor) then raise exception 'Permission denied' using errcode='42501'; end if;
  if p_target is null then
    if not bp_has_perm(p_actor,'platform.security') then raise exception 'Permission denied' using errcode='42501'; end if; return; end if;
  if p_actor=p_target then return; end if;
  if bp_has_perm(p_actor,'platform.security') or bp_can_manage(p_actor,p_target) then return; end if;
  raise exception 'Permission denied for this account' using errcode='42501';
end $$;

-- end ONE session. Your own: always allowed for a live account. Someone else's: only with the same permission as before (bp_can_manage via _bp_manage_target).
create or replace function public.bp_revoke_session(p_actor uuid,p_session uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare u uuid; own boolean;
begin
  select user_id into u from auth.sessions where id=p_session; if u is null then raise exception 'Session not found'; end if;
  own:=(u=p_actor);
  if own then if not bp_is_live(p_actor) then raise exception 'Permission denied' using errcode='42501'; end if;
  else perform _bp_manage_target(p_actor,u,true); end if;
  perform bp_session_mark(u,case when own then 'revoked_by_user' else 'revoked_by_admin' end,p_actor,p_session);
  delete from auth.refresh_tokens where session_id=p_session; delete from auth.sessions where id=p_session;
  perform bp_account_audit(p_actor,'single session revoked',u,jsonb_build_object('session',p_session,'own',own));
  perform bp_log_event('session_revoked','warn',u,null,p_actor,null,jsonb_build_object('session',p_session,'own',own));
end $$;

-- end EVERY session of an account (existing admin action)
create or replace function public.bp_revoke_sessions(p_actor uuid,p_target uuid) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  perform _bp_manage_target(p_actor,p_target,true);
  perform bp_session_mark(p_target,case when p_actor=p_target then 'revoked_by_user' else 'revoked_all_by_admin' end,p_actor);
  perform _bp_kill_sessions(p_target);
  perform bp_account_audit(p_actor,'sessions revoked',p_target); perform bp_log_event('sessions_revoked','warn',p_target,null,p_actor,null);
end $$;

-- NEW: end every session of YOUR account except the one you are using. Returns how many were ended.
create or replace function public.bp_revoke_other_sessions(p_actor uuid,p_keep uuid) returns int language plpgsql security definer set search_path=public,auth as $$
declare n int;
begin
  if not bp_is_live(p_actor) then raise exception 'Permission denied' using errcode='42501'; end if;
  if p_keep is null or not exists(select 1 from auth.sessions where id=p_keep and user_id=p_actor) then raise exception 'Your current session could not be identified. Sign in again.'; end if;
  perform bp_session_mark(p_actor,'revoked_others',p_actor,null,p_keep);
  delete from auth.refresh_tokens where user_id=p_actor::text and session_id is distinct from p_keep;
  with d as (delete from auth.sessions where user_id=p_actor and id<>p_keep returning 1) select count(*) into n from d;
  perform bp_account_audit(p_actor,'other sessions revoked',p_actor,jsonb_build_object('kept',p_keep,'count',n));
  perform bp_log_event('sessions_revoked','warn',p_actor,null,p_actor,null,jsonb_build_object('scope','others','count',n));
  return n;
end $$;

-- ============================================================ 4. read functions
-- Active sessions. p_target NULL = every account (needs platform.security). untracked sessions also return what Auth recorded (authUa/authIp); the Edge Function turns that into a label and masks it.
create or replace function public.bp_session_list(p_actor uuid,p_target uuid,p_current uuid default null) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare r jsonb;
begin
  perform _bp_session_scope(p_actor,p_target);
  with base as (
    select s.id,p.id as pid,p.user_code,p.full_name,p.role,p.mfa_required,s.created_at,greatest(u.last_seen_at,s.updated_at) as la,
           (to_jsonb(s)->>'not_after')::timestamptz as exp,to_jsonb(s)->>'aal' as aal,u.session_id is not null as tracked,
           u.device_label,u.browser,u.os,u.device_type,u.ip_label,u.method,coalesce(u.flags,'{}') as flags,
           left(coalesce(s.user_agent,''),300) as raw_ua,to_jsonb(s)->>'ip' as raw_ip
      from auth.sessions s join profiles p on p.id=s.user_id left join user_sessions u on u.session_id=s.id
     where (p_target is null or s.user_id=p_target) and coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true)),
  fx as (
    select b.*,(case when b.mfa_required and b.aal is not null and b.aal<>'aal2' and b.created_at<now()-interval '15 minutes' then b.flags||'MFA_NOT_COMPLETED'::text else b.flags end) as fl,
           count(*) over (partition by b.pid) as per_user
      from base b)
  select jsonb_build_object(
    'sessions',coalesce((select jsonb_agg(jsonb_build_object(
        'id',f.id,'userId',f.pid,'userCode',f.user_code,'name',f.full_name,'role',f.role,'current',f.id=p_current,
        'startedAt',f.created_at,'lastActiveAt',f.la,'expiresAt',f.exp,'aal',f.aal,'tracked',f.tracked,'method',f.method,
        'device',case when f.tracked then jsonb_build_object('label',f.device_label,'browser',f.browser,'os',f.os,'type',f.device_type) end,
        'network',f.ip_label,'flags',to_jsonb(f.fl),'severity',_bp_flag_severity(f.fl),
        'authUa',case when not f.tracked then f.raw_ua end,'authIp',case when not f.tracked then f.raw_ip end)
        order by (f.id=p_current) desc nulls last,f.la desc nulls last) from (select * from fx order by la desc nulls last limit 500) f),'[]'::jsonb),
    'summary',jsonb_build_object('active',(select count(*) from fx),'flagged',(select count(*) from fx where cardinality(fl)>0),
        'accountsWithManySessions',(select count(distinct pid) from fx where per_user>5),'manySessions',(select coalesce(max(per_user),0)>5 from fx)))
  into r;
  return r;
end $$;

-- Session history (open and ended), newest first. p_target NULL = every account (platform.security).
create or replace function public.bp_session_history(p_actor uuid,p_target uuid,p_limit int default 100) returns jsonb language plpgsql security definer set search_path=public,auth as $$
begin
  perform _bp_session_scope(p_actor,p_target);
  return coalesce((select jsonb_agg(x.j order by x.st desc) from (
    select u.started_at as st,jsonb_build_object(
      'id',u.session_id,'userCode',p.user_code,'name',p.full_name,'role',p.role,'startedAt',u.started_at,'lastActiveAt',u.last_seen_at,
      'endedAt',case when u.ended_at is not null then u.ended_at when a.id is null then u.last_seen_at end,
      'endedReason',coalesce(u.ended_reason,case when a.id is null then 'expired' end),
      'endedBy',(select e.user_code from profiles e where e.id=u.ended_by),
      'status',case when u.ended_at is null and a.id is not null then 'active' else 'ended' end,
      'device',jsonb_build_object('label',u.device_label,'browser',u.browser,'os',u.os,'type',u.device_type),
      'network',u.ip_label,'flags',to_jsonb(u.flags),'severity',_bp_flag_severity(u.flags),'method',u.method) as j
    from user_sessions u join profiles p on p.id=u.profile_id
    left join auth.sessions a on a.id=u.session_id and coalesce((to_jsonb(a)->>'not_after')::timestamptz>now(),true)
    where p_target is null or u.profile_id=p_target
    order by u.started_at desc limit least(greatest(coalesce(p_limit,100),1),300)) x),'[]'::jsonb);
end $$;

-- Suspicious activity: flagged sessions and the security events around sessions. Only a short allow-list of event details is returned (never hashes or addresses).
create or replace function public.bp_session_alerts(p_actor uuid,p_target uuid,p_days int default 30) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare d int:=least(greatest(coalesce(p_days,30),1),90);
begin
  perform _bp_session_scope(p_actor,p_target);
  return jsonb_build_object(
    'days',d,
    'failedLogins24h',(select count(*) from security_events e where e.event in('login_failed','login_throttled') and e.created_at>now()-interval '24 hours' and (p_target is null or e.profile_id=p_target)),
    'flagged',coalesce((select jsonb_agg(x.j order by x.st desc) from (
      select u.started_at as st,jsonb_build_object('id',u.session_id,'userCode',p.user_code,'name',p.full_name,'role',p.role,'startedAt',u.started_at,
        'device',jsonb_build_object('label',u.device_label,'type',u.device_type),'network',u.ip_label,'flags',to_jsonb(u.flags),'severity',_bp_flag_severity(u.flags),
        'status',case when u.ended_at is null and a.id is not null then 'active' else 'ended' end) as j
      from user_sessions u join profiles p on p.id=u.profile_id left join auth.sessions a on a.id=u.session_id and coalesce((to_jsonb(a)->>'not_after')::timestamptz>now(),true)
      where cardinality(u.flags)>0 and u.started_at>now()-make_interval(days=>d) and (p_target is null or u.profile_id=p_target)
      order by u.started_at desc limit 100) x),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(y.j order by y.id desc) from (
      select e.id,jsonb_build_object('id',e.id,'at',e.created_at,'event',e.event,'severity',e.severity,'userCode',e.user_code,
        'detail',case when jsonb_typeof(e.detail)='object' then coalesce((select jsonb_object_agg(k,v) from jsonb_each(e.detail) t(k,v) where k in('session','flags','device','network','scope','count','reason','own')),'{}'::jsonb) else '{}'::jsonb end) as j
      from security_events e
      where e.event in('suspicious_session','session_new_device','session_revoked','sessions_revoked','login_failed','login_throttled','password_changed','mfa_reset_by_admin','mfa_recovered','session_stepup_failed')
        and e.created_at>now()-make_interval(days=>d) and (p_target is null or e.profile_id=p_target)
      order by e.id desc limit 200) y),'[]'::jsonb));
end $$;

-- ============================================================ 5. server-side enforcement for DIRECT database access
-- The Edge Functions refuse a revoked session's token (Supabase Auth + bp_session_check). Direct reads through the data API are checked by Postgres row-level
-- security instead, and an access token stays cryptographically valid until it expires. So the policies' own helpers now require the token's session to still exist.
-- A token without a session_id claim (service / anon keys) is not a user session and is unaffected: it carries no auth.uid() and so no permissions anyway.
create or replace function public.is_session_alive() returns boolean language sql stable security definer set search_path=public,auth as $$
  select case when coalesce(auth.jwt()->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then true
    else exists(select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid and s.user_id=auth.uid() and coalesce((to_jsonb(s)->>'not_after')::timestamptz>now(),true)) end $$;
revoke all on function public.is_session_alive() from public,anon; grant execute on function public.is_session_alive() to authenticated,service_role;

create or replace function public.is_live() returns boolean language sql stable security definer set search_path=public as $$ select bp_is_live(auth.uid()) and is_session_alive() $$;
create or replace function public.has_permission(p_key text) returns boolean language sql stable security definer set search_path=public as $$ select bp_has_perm(auth.uid(),p_key) and is_session_alive() $$;
create or replace function public.my_permissions() returns text[] language sql stable security definer set search_path=public as $$
  select coalesce(array_agg(key order by key),'{}') from permissions where is_session_alive() and bp_has_perm(auth.uid(),key) $$;
-- the three policies that trusted auth.uid() alone (own profile, own employee record, own permission overrides)
alter policy p_self on public.profiles using ((id=(select auth.uid()) and status in('ACTIVE','PENDING_SETUP') and (select is_session_alive())) or ((select is_live()) and ((select has_permission('platform.accounts')) or (((select has_permission('staff.read')) or (select has_permission('accounts.manage_staff'))) and role<>'ADMIN'))));
alter policy ep_read on public.employee_profiles using ((profile_id=(select auth.uid()) and (select is_session_alive())) or (select has_permission('staff.read')) or (select has_permission('platform.accounts')) or (select has_permission('accounts.manage_staff')));
alter policy upo_read on public.user_permission_overrides using ((profile_id=(select auth.uid()) and (select is_session_alive())) or (select has_permission('platform.permissions')));

-- ============================================================ 6. health monitor: the new table and functions are required
create or replace function public.bp_health_probe() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare t text; miss text[]:='{}'; norls text[];
begin
  foreach t in array array['profiles','permissions','role_permissions','security_events','transactions','fuel_rates','attendance','audit_log','app_settings',
    'data_erase_jobs','data_backups','system_health_checks','system_errors','user_sessions'] loop
    if to_regclass('public.'||t) is null then miss:=miss||t; end if; end loop;
  foreach t in array array['bp_has_perm(uuid,text)','bp_log_event(text,text,uuid,text,uuid,text,jsonb)','bp_rate_check(text,text,text,int,int,int)','bp_session_check(uuid,uuid)','bp_revoke_other_sessions(uuid,uuid)'] loop
    if to_regprocedure('public.'||t) is null then miss:=miss||(split_part(t,'(',1)||'()'); end if; end loop;
  select coalesce(array_agg(c.relname::text order by c.relname),'{}') into norls from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in('r','p') and not c.relrowsecurity;
  return jsonb_build_object('time',now(),'missing',to_jsonb(miss),'noRls',to_jsonb(norls));
end $$;

-- ============================================================ 7. lock down: every new bp_* helper is service_role only
do $$ declare f text; begin foreach f in array array[
  'bp_session_start(uuid,uuid,text,text,text,text,jsonb,text)','bp_session_check(uuid,uuid)','bp_session_mark(uuid,text,uuid,uuid,uuid)','_bp_session_scope(uuid,uuid)','_bp_flag_severity(text[])',
  'bp_revoke_session(uuid,uuid)','bp_revoke_sessions(uuid,uuid)','bp_revoke_other_sessions(uuid,uuid)','_bp_kill_sessions(uuid,boolean,boolean)',
  'bp_session_list(uuid,uuid,uuid)','bp_session_history(uuid,uuid,int)','bp_session_alerts(uuid,uuid,int)','bp_health_probe()'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
