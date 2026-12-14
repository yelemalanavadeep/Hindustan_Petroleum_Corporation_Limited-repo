-- 0019_account_security_mgmt.sql : Part 2 completion (accounts, multiple Admins, permissions, security monitoring).
-- ADDITIVE: extends 0004/0005/0014 functions in place (same names/signatures, no duplicate tables, no duplicate auth). Safe to re-run. Contains no accounts, passwords or keys.
-- Run after 0001-0018.

-- ============================================================ 1. platform.admins: who may create / manage ADMIN accounts
insert into public.permissions(key,label,locked) values ('platform.admins','Platform: create and manage administrator accounts and their access',true)
on conflict(key) do update set label=excluded.label, locked=true;
insert into public.role_permissions(role,permission) values ('ADMIN','platform.admins') on conflict do nothing;

-- Individual overrides: business permissions as before (never locked ones) PLUS platform.* permissions, but ONLY on ADMIN-role accounts.
-- An Owner / Manager / Accountant / Employee can never receive a platform.* permission, whatever is in the table.
create or replace function public.bp_has_perm(p_id uuid,p_key text) returns boolean language sql stable security definer set search_path=public as $$
  select bp_is_live(p_id) and coalesce(
    (select o.allow from user_permission_overrides o join permissions pm on pm.key=o.permission join profiles pr on pr.id=o.profile_id
      where o.profile_id=p_id and o.permission=p_key and (not pm.locked or (p_key like 'platform.%' and pr.role='ADMIN'))),
    exists(select 1 from profiles p join role_permissions rp on rp.role=p.role where p.id=p_id and rp.permission=p_key), false) $$;

-- ============================================================ 2. who may manage whom
-- ADMIN targets need platform.admins (so Owners and ordinary staff-managers can never touch them).
create or replace function public.bp_can_manage(p_actor uuid,p_target uuid) returns boolean language plpgsql stable security definer set search_path=public as $$
declare r text;
begin select role into r from profiles where id=p_target; if r is null then return false; end if;
  if r='ADMIN' then return bp_has_perm(p_actor,'platform.accounts') and bp_has_perm(p_actor,'platform.admins'); end if;
  return bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and r in('EMPLOYEE','MANAGER','ACCOUNTANT')); end $$;

-- serialised so two administrators cannot disable / demote each other at the same instant and leave no active Admin or Owner
create or replace function public._bp_guard_last(p_target uuid) returns void language plpgsql security definer set search_path=public as $$
declare t profiles;
begin
  perform pg_advisory_xact_lock(hashtext('bp_guard_last'));
  select * into t from profiles where id=p_target;
  if t.role in('ADMIN','OWNER') and t.status='ACTIVE' and not exists(select 1 from profiles where role=t.role and status='ACTIVE' and id<>p_target) then
    raise exception 'The last active % account cannot be disabled, removed or demoted',t.role; end if; end $$;

-- an Admin may always be left able to manage Admins and permissions: at least one live ADMIN keeps both
create or replace function public._bp_guard_admin_caps() returns void language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock(hashtext('bp_guard_last'));
  if not exists(select 1 from profiles where role='ADMIN' and bp_has_perm(id,'platform.admins') and bp_has_perm(id,'platform.permissions') and bp_has_perm(id,'platform.accounts')) then
    raise exception 'At least one active Admin must keep permission to manage accounts, Admins and permissions'; end if; end $$;

-- ============================================================ 3. suggested / generated User IDs for every role
create or replace function public.bp_suggest_code(p_role text) returns text language plpgsql security definer set search_path=public as $$
declare pre text; m int;
begin
  pre:=case p_role when 'OWNER' then 'OWN' when 'MANAGER' then 'MGR' when 'ACCOUNTANT' then 'ACC' when 'EMPLOYEE' then 'EMP' when 'ADMIN' then 'ADMIN' else null end;
  if pre is null then raise exception 'Invalid role'; end if;
  perform pg_advisory_xact_lock(hashtext('bp_next_employee_code'));
  select coalesce(max(substring(c from length(pre)+1)::int),0) into m from (
    select user_code c from profiles union select old_code from user_code_history union select new_code from user_code_history) x
   where upper(c) ~ ('^'||pre||'[0-9]{1,9}$');
  return pre||lpad((m+1)::text,3,'0');
end $$;

-- ============================================================ 4. create / edit accounts
create or replace function public.bp_create_account(p_actor uuid,p_auth_id uuid,p_code text,p_name text,p_role text,p_alias text,p_phone text default null,p_shift text default 'Morning') returns text language plpgsql security definer set search_path=public as $$
declare c text:=nullif(trim(coalesce(p_code,'')),'');
begin
  if p_role not in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN') then raise exception 'Invalid role'; end if;
  if p_role='ADMIN' then
    if not (bp_has_perm(p_actor,'platform.accounts') and bp_has_perm(p_actor,'platform.admins')) then raise exception 'Only a platform administrator may create Admin accounts' using errcode='42501'; end if;
  elsif not (bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and p_role in('EMPLOYEE','MANAGER','ACCOUNTANT'))) then
    raise exception 'Permission denied to create this role' using errcode='42501'; end if;
  if coalesce(trim(p_name),'')='' or length(p_name)>60 then raise exception 'Name required (max 60 characters)'; end if;
  perform pg_advisory_xact_lock(hashtext('bp_next_employee_code'));
  if c is null then c:=bp_suggest_code(p_role); end if;
  if c !~ '^[A-Za-z0-9_-]{4,20}$' then raise exception 'User ID must be 4-20 letters, digits, - or _'; end if;
  if exists(select 1 from profiles where lower(user_code)=lower(c)) or exists(select 1 from user_code_history where lower(old_code)=lower(c) or lower(new_code)=lower(c)) then raise exception 'User ID already exists or was used before'; end if;
  insert into profiles(id,user_code,full_name,role,active,status,must_change_password,login_alias,created_by,phone,mfa_required)
    values(p_auth_id,c,trim(p_name),p_role,false,'PENDING_SETUP',false,p_alias,p_actor,nullif(trim(coalesce(p_phone,'')),''),p_role='ADMIN');
  if p_role='EMPLOYEE' then insert into employee_profiles(profile_id,phone,shift) values(p_auth_id,nullif(trim(coalesce(p_phone,'')),''),coalesce(p_shift,'Morning')); end if;
  perform bp_account_audit(p_actor,'account created (setup pending)',p_auth_id,jsonb_build_object('role',p_role));
  perform bp_log_event('account_created',case when p_role='ADMIN' then 'critical' else 'info' end,p_auth_id,c,p_actor,null,jsonb_build_object('role',p_role));
  return c;
end $$;

-- p_phone: null = leave unchanged, '' = clear
create or replace function public.bp_update_account(p_actor uuid,p_target uuid,p_name text,p_phone text,p_shift text,p_role text) returns void language plpgsql security definer set search_path=public as $$
declare t profiles; ph text;
begin
  t:=_bp_manage_target(p_actor,p_target,true);
  if p_name is not null and (trim(p_name)='' or length(p_name)>60) then raise exception 'Invalid name'; end if;
  if p_shift is not null and p_shift not in('Morning','Afternoon','Night') then raise exception 'Invalid shift'; end if;
  if p_phone is not null and length(p_phone)>20 then raise exception 'Invalid phone'; end if;
  if p_role is not null and p_role<>t.role then
    if p_actor=p_target then raise exception 'You cannot change your own role'; end if;
    if p_role not in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN') then raise exception 'Invalid role'; end if;
    if p_role='ADMIN' then
      if not (bp_has_perm(p_actor,'platform.accounts') and bp_has_perm(p_actor,'platform.admins')) then raise exception 'Only a platform administrator may make someone an Admin' using errcode='42501'; end if;
    elsif not (bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and p_role in('EMPLOYEE','MANAGER','ACCOUNTANT'))) then raise exception 'Permission denied for that role' using errcode='42501'; end if;
    perform _bp_guard_last(p_target);
    update profiles set role=p_role,mfa_required=(p_role='ADMIN'),updated_at=now() where id=p_target;
    if p_role='EMPLOYEE' then insert into employee_profiles(profile_id) values(p_target) on conflict do nothing; end if;
    delete from user_permission_overrides where profile_id=p_target;   -- overrides never survive a role change
    perform _bp_kill_sessions(p_target);
    perform bp_account_audit(p_actor,'role changed',p_target,jsonb_build_object('from',t.role,'to',p_role));
    perform bp_log_event('role_changed','warn',p_target,null,p_actor,null,jsonb_build_object('from',t.role,'to',p_role));
  end if;
  ph:=case when p_phone is null then null else nullif(trim(p_phone),'') end;
  update profiles set full_name=coalesce(trim(p_name),full_name),phone=case when p_phone is null then phone else ph end,updated_at=now() where id=p_target;
  if p_shift is not null or p_phone is not null then
    update employee_profiles set shift=coalesce(p_shift,shift),phone=case when p_phone is null then phone else ph end where profile_id=p_target; end if;
  perform bp_account_audit(p_actor,'account details edited',p_target,jsonb_build_object('name',p_name,'shift',p_shift,'phone_changed',p_phone is not null));
  perform bp_log_event('account_edited','info',p_target,null,p_actor,null);
end $$;

create or replace function public.bp_change_user_code(p_actor uuid,p_target uuid,p_new text) returns text language plpgsql security definer set search_path=public as $$
declare t profiles;
begin
  if p_new is null or p_new !~ '^[A-Za-z0-9_-]{4,20}$' then raise exception 'New User ID must be 4-20 letters, digits, - or _'; end if;
  t:=_bp_manage_target(p_actor,p_target);
  if t.status='REMOVED' then raise exception 'A removed account cannot be renamed'; end if;
  if lower(t.user_code)=lower(p_new) then raise exception 'The new User ID is the same as the current one'; end if;
  if exists(select 1 from profiles where lower(user_code)=lower(p_new)) or exists(select 1 from user_code_history where lower(old_code)=lower(p_new) or lower(new_code)=lower(p_new)) then raise exception 'That User ID already exists or was used before'; end if;
  insert into user_code_history(profile_id,old_code,new_code,changed_by) values(p_target,t.user_code,p_new,p_actor);
  update profiles set user_code=p_new,updated_at=now() where id=p_target;
  perform _bp_kill_sessions(p_target);
  perform bp_account_audit(p_actor,'user id changed',p_target,jsonb_build_object('old',t.user_code,'new',p_new));
  perform bp_log_event('user_id_changed','warn',p_target,p_new,p_actor,null,jsonb_build_object('old',t.user_code,'new',p_new));
  return t.user_code;
end $$;

-- ============================================================ 5. restore a deleted / removed account (returns to "setup pending"; a new one-time code is then issued)
create or replace function public.bp_restore_account(p_actor uuid,p_target uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  t:=_bp_manage_target(p_actor,p_target);
  if t.status not in('LOGIN_DELETED','REMOVED') then raise exception 'Only a deleted or removed account can be restored'; end if;
  update profiles set status='PENDING_SETUP',active=false,must_change_password=false,password_set_at=null,login_deleted_at=null,removed_at=null,updated_at=now() where id=p_target;
  update employee_profiles set on_active_roster=true where profile_id=p_target;
  update credential_tokens set revoked_at=now() where profile_id=p_target and used_at is null and revoked_at is null;
  perform _bp_kill_sessions(p_target,false); update auth.users set banned_until=null where id=p_target;
  perform bp_account_audit(p_actor,'account restored (password setup required)',p_target,jsonb_build_object('from',t.status));
  perform bp_log_event('account_restored','warn',p_target,null,p_actor,null,jsonb_build_object('from',t.status));
end $$;

-- ============================================================ 6. individual permissions (business perms for staff; platform perms for ADMIN accounts only)
create or replace function public.bp_set_overrides(p_actor uuid,p_target uuid,p_changes jsonb) returns void language plpgsql security definer set search_path=public as $$
declare k text;v jsonb;lk boolean;t profiles;
begin
  perform bp_require(p_actor,'platform.permissions');
  t:=_bp_manage_target(p_actor,p_target,false);
  for k,v in select * from jsonb_each(p_changes) loop
    select locked into lk from permissions where key=k; if lk is null then raise exception 'Unknown permission %',k; end if;
    if t.role='ADMIN' then
      if k not like 'platform.%' then raise exception 'Administrators only hold platform permissions (%)',k; end if;
    else
      if lk then raise exception 'Permission % is locked', k; end if;
    end if;
    if jsonb_typeof(v)='null' then delete from user_permission_overrides where profile_id=p_target and permission=k;
    else insert into user_permission_overrides(profile_id,permission,allow,set_by) values(p_target,k,(v#>>'{}')::boolean,p_actor) on conflict(profile_id,permission) do update set allow=excluded.allow,set_by=excluded.set_by,set_at=now(); end if;
  end loop;
  if t.role='ADMIN' then perform _bp_guard_admin_caps(); end if;
  perform _bp_kill_sessions(p_target);
  perform bp_account_audit(p_actor,'permission overrides changed',p_target,p_changes);
  perform bp_log_event('permission_override_changed','warn',p_target,null,p_actor,null,p_changes);
end $$;

-- ============================================================ 7. account details (support / security view)
create or replace function public.bp_account_details(p_actor uuid,p_target uuid) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare t profiles; r jsonb;
begin
  select * into t from profiles where id=p_target; if not found then raise exception 'Account not found'; end if;
  if not bp_can_manage(p_actor,p_target) and p_actor<>p_target then raise exception 'Permission denied for this account' using errcode='42501'; end if;
  select jsonb_build_object(
    'id',t.id,'userId',t.user_code,'name',t.full_name,'role',t.role,'status',t.status,'phone',t.phone,'createdAt',t.created_at,'updatedAt',t.updated_at,
    'createdBy',(select user_code from profiles where id=t.created_by),'lastLoginAt',t.last_login_at,'passwordSetAt',t.password_set_at,'mfaRequired',t.mfa_required,
    'lastActivityAt',greatest(t.last_login_at,(select max(s.updated_at) from auth.sessions s where s.user_id=t.id)),
    'activeSessions',(select count(*) from auth.sessions s where s.user_id=t.id),
    'mfaEnrolled',(select count(*) from auth.mfa_factors f where f.user_id=t.id and f.status='verified')>0,
    'failedLogins24h',(select count(*) from security_events e where e.profile_id=t.id and e.event='login_failed' and e.created_at>now()-interval '24 hours'),
    'openRecoveryRequests',(select count(*) from password_recovery_requests q where q.profile_id=t.id and q.status in('PENDING','APPROVED')),
    'pendingSetupCode',exists(select 1 from credential_tokens k where k.profile_id=t.id and k.purpose='SETUP' and k.used_at is null and k.revoked_at is null and k.expires_at>now()),
    'idHistory',coalesce((select jsonb_agg(jsonb_build_object('old',h.old_code,'new',h.new_code,'at',h.changed_at) order by h.changed_at desc) from user_code_history h where h.profile_id=t.id),'[]'),
    'overrides',coalesce((select jsonb_agg(jsonb_build_object('permission',o.permission,'allow',o.allow)) from user_permission_overrides o where o.profile_id=t.id),'[]')
  ) into r;
  return r;
end $$;

-- ============================================================ 8. revoke ONE session
create or replace function public.bp_revoke_session(p_actor uuid,p_session uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare u uuid;
begin
  select user_id into u from auth.sessions where id=p_session; if u is null then raise exception 'Session not found'; end if;
  perform _bp_manage_target(p_actor,u,true);
  delete from auth.refresh_tokens where session_id=p_session; delete from auth.sessions where id=p_session;
  perform bp_account_audit(p_actor,'single session revoked',u,jsonb_build_object('session',p_session));
  perform bp_log_event('session_revoked','warn',u,null,p_actor,null,jsonb_build_object('session',p_session));
end $$;

-- ============================================================ 9. recovery history: show who decided, and the note
create or replace function public.bp_login_requests(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and bp_is_live(id) and (role='OWNER' or bp_has_perm(id,'platform.recovery'))) then raise exception 'Not allowed' using errcode='42501'; end if;
  perform bp_expire_recovery();
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc),'[]') from (
    select r.id,r.user_code_entered,r.status,r.request_type,r.requested_at,r.decided_at,r.completed_at,p.full_name,p.role,
           (select user_code from profiles d where d.id=r.decided_by) as decided_by,r.decision_note
    from password_recovery_requests r join profiles p on p.id=r.profile_id
    where bp_can_decide_recovery(p_actor,r.profile_id) order by r.requested_at desc limit 500) x);
end $$;

-- ============================================================ 10. security dashboard (browser-callable: permission AND MFA session checked inside)
drop function if exists public.admin_list_sessions();
create or replace function public.admin_list_sessions() returns table(session_id uuid,profile_id uuid,user_code text,role text,created_at timestamptz,refreshed_at timestamptz,user_agent text) language plpgsql security definer set search_path=public,auth as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return query select s.id,p.id,p.user_code,p.role,s.created_at,s.updated_at,left(coalesce(s.user_agent,''),90) from auth.sessions s join profiles p on p.id=s.user_id order by s.updated_at desc nulls last limit 300; end $$;
create or replace function public.admin_security_summary() returns jsonb language plpgsql security definer set search_path=public,auth as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return jsonb_build_object(
   'logins24h',(select count(*) from security_events where event='login_success' and created_at>now()-interval '24 hours'),
   'failed24h',(select count(*) from security_events where event in('login_failed','login_throttled') and created_at>now()-interval '24 hours'),
   'activeSessions',(select count(*) from auth.sessions),
   'disabledAccounts',(select count(*) from profiles where status='DISABLED'),
   'deletedAccounts',(select count(*) from profiles where status in('LOGIN_DELETED','REMOVED')),
   'pendingSetup',(select count(*) from profiles where status='PENDING_SETUP'),
   'pendingRecovery',(select count(*) from password_recovery_requests where status='PENDING'),
   'critical7d',(select count(*) from security_events where severity='critical' and created_at>now()-interval '7 days'),
   'admins',(select count(*) from profiles where role='ADMIN' and status='ACTIVE'),
   'owners',(select count(*) from profiles where role='OWNER' and status='ACTIVE')); end $$;
revoke all on function public.admin_list_sessions(),public.admin_security_summary() from public,anon;
grant execute on function public.admin_list_sessions(),public.admin_security_summary() to authenticated;
-- an audit trail of reads is not needed; but nothing here is writable by browsers.

-- ============================================================ 11. lock down the new bp_* helpers (service_role only)
do $$ declare f text; begin foreach f in array array['bp_suggest_code(text)','bp_restore_account(uuid,uuid)','bp_account_details(uuid,uuid)','bp_revoke_session(uuid,uuid)','_bp_guard_admin_caps()',
  'bp_create_account(uuid,uuid,text,text,text,text,text,text)','bp_update_account(uuid,uuid,text,text,text,text)','bp_change_user_code(uuid,uuid,text)','bp_set_overrides(uuid,uuid,jsonb)','bp_login_requests(uuid)','bp_can_manage(uuid,uuid)','_bp_guard_last(uuid)','bp_has_perm(uuid,text)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
