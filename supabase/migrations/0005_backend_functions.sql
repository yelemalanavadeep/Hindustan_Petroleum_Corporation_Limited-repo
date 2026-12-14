-- 0005_backend_functions.sql : privileged SQL functions. ALL are service_role-only (called by Edge Functions, which pass the VERIFIED actor id).
-- Browsers can never call these, so a spoofed actor id is impossible. Each function re-checks the actor's live status and permission.
alter table public.profiles add column if not exists password_set_at timestamptz;

-- ------------------------------------------------------------------ logging / throttling
create or replace function public.bp_log(p_actor uuid,p_action text,p_module text,p_prev jsonb default null,p_next jsonb default null) returns void language sql security definer set search_path=public as $$
  insert into audit_log(user_id,user_code,action,module,prev,next) values(p_actor,(select user_code from profiles where id=p_actor),p_action,p_module,p_prev,p_next) $$;
create or replace function public.bp_account_audit(p_actor uuid,p_action text,p_target uuid,p_detail jsonb default null) returns void language sql security definer set search_path=public as $$
  insert into account_audit(actor,actor_code,action,target_profile,target_code,detail) values(p_actor,(select user_code from profiles where id=p_actor),p_action,p_target,(select user_code from profiles where id=p_target),p_detail) $$;
create or replace function public.bp_log_event(p_event text,p_severity text,p_profile uuid,p_code text,p_actor uuid,p_ip text,p_detail jsonb default null) returns void language sql security definer set search_path=public as $$
  insert into security_events(event,severity,profile_id,user_code,actor,ip_hash,detail) values(p_event,coalesce(p_severity,'info'),p_profile,coalesce(p_code,(select user_code from profiles where id=p_profile)),p_actor,p_ip,p_detail) $$;
-- Records one attempt and returns TRUE when the caller is over the per-subject OR per-IP limit inside the window.
create or replace function public.bp_rate_check(p_kind text,p_subject text,p_ip text,p_window_s int,p_max_subject int,p_max_ip int) returns boolean language plpgsql security definer set search_path=public as $$
declare ns int;ni int;w timestamptz:=now()-make_interval(secs=>p_window_s);
begin
  select count(*) into ns from auth_attempts where kind=p_kind and subject=lower(p_subject) and created_at>w;
  select count(*) into ni from auth_attempts where kind=p_kind and p_ip is not null and ip_hash=p_ip and created_at>w;
  insert into auth_attempts(kind,subject,ip_hash,success) values(p_kind,lower(p_subject),p_ip,false);
  return ns>=p_max_subject or ni>=p_max_ip;
end $$;
create or replace function public.bp_mark_attempt(p_kind text,p_subject text,p_success boolean) returns void language sql security definer set search_path=public as $$
  update auth_attempts set success=p_success where id=(select max(id) from auth_attempts where kind=p_kind and subject=lower(p_subject)) $$;
-- count of failed attempts for a subject inside a window (lockout check that does not add an attempt)
create or replace function public.bp_failed_count(p_kind text,p_subject text,p_window_s int) returns int language sql stable security definer set search_path=public as $$
  select count(*)::int from auth_attempts where kind=p_kind and subject=lower(p_subject) and not success and created_at>now()-make_interval(secs=>p_window_s) $$;
create or replace function public.bp_clear_failures(p_kind text,p_subject text) returns void language sql security definer set search_path=public as $$
  update auth_attempts set success=true where kind=p_kind and subject=lower(p_subject) and not success $$;

-- ------------------------------------------------------------------ account helpers
create or replace function public.bp_profile_by_code(p_code text) returns public.profiles language sql stable security definer set search_path=public as $$
  select * from profiles where lower(user_code)=lower(coalesce(p_code,'')) limit 1 $$;
create or replace function public.bp_can_manage(p_actor uuid,p_target uuid) returns boolean language plpgsql stable security definer set search_path=public as $$
declare r text;
begin select role into r from profiles where id=p_target; if r is null then return false; end if;
  return bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and r in('EMPLOYEE','MANAGER','ACCOUNTANT')); end $$;
create or replace function public._bp_manage_target(p_actor uuid,p_target uuid,p_allow_self boolean default false) returns public.profiles language plpgsql security definer set search_path=public as $$
declare t profiles;
begin select * into t from profiles where id=p_target for update;
  if not found then raise exception 'Account not found'; end if;
  if not bp_can_manage(p_actor,p_target) then raise exception 'Permission denied for this account' using errcode='42501'; end if;
  if p_actor=p_target and not p_allow_self then raise exception 'You cannot do this to your own account'; end if;
  return t; end $$;
create or replace function public._bp_guard_last(p_target uuid) returns void language plpgsql security definer set search_path=public as $$
declare t profiles;
begin select * into t from profiles where id=p_target;
  if t.role in('ADMIN','OWNER') and t.status='ACTIVE' and not exists(select 1 from profiles where role=t.role and status='ACTIVE' and id<>p_target) then
    raise exception 'The last active % account cannot be disabled, removed or demoted',t.role; end if; end $$;
create or replace function public._bp_kill_sessions(p_profile uuid,p_block boolean default false,p_wipe boolean default false) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  delete from auth.refresh_tokens where user_id=p_profile::text;
  delete from auth.sessions where user_id=p_profile;
  if p_block then update auth.users set banned_until='infinity' where id=p_profile; end if;
  if p_wipe then update auth.users set encrypted_password='' where id=p_profile; end if;
end $$;
create or replace function public.bp_revoke_sessions(p_actor uuid,p_target uuid) returns void language plpgsql security definer set search_path=public,auth as $$
begin perform _bp_manage_target(p_actor,p_target,true); perform _bp_kill_sessions(p_target); perform bp_account_audit(p_actor,'sessions revoked',p_target); perform bp_log_event('sessions_revoked','warn',p_target,null,p_actor,null); end $$;

create or replace function public.bp_create_account(p_actor uuid,p_auth_id uuid,p_code text,p_name text,p_role text,p_alias text,p_phone text default null,p_shift text default 'Morning') returns text language plpgsql security definer set search_path=public as $$
declare c text:=nullif(trim(coalesce(p_code,'')),'');
begin
  if p_role not in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN') then raise exception 'Invalid role'; end if;
  if not (bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and p_role in('EMPLOYEE','MANAGER','ACCOUNTANT'))) then raise exception 'Permission denied to create this role' using errcode='42501'; end if;
  if coalesce(trim(p_name),'')='' or length(p_name)>60 then raise exception 'Name required (max 60 characters)'; end if;
  perform pg_advisory_xact_lock(hashtext('bp_next_employee_code'));
  if c is null then if p_role<>'EMPLOYEE' then raise exception 'User ID required for this role'; end if; c:=next_employee_code(); end if;
  if c !~ '^[A-Za-z0-9_-]{4,20}$' then raise exception 'User ID must be 4-20 letters, digits, - or _'; end if;
  if exists(select 1 from profiles where lower(user_code)=lower(c)) or exists(select 1 from user_code_history where lower(old_code)=lower(c) or lower(new_code)=lower(c)) then raise exception 'User ID already exists or was used before'; end if;
  insert into profiles(id,user_code,full_name,role,active,status,must_change_password,login_alias,created_by,phone,mfa_required)
    values(p_auth_id,c,trim(p_name),p_role,false,'PENDING_SETUP',false,p_alias,p_actor,nullif(trim(coalesce(p_phone,'')),''),p_role='ADMIN');
  if p_role='EMPLOYEE' then insert into employee_profiles(profile_id,phone,shift) values(p_auth_id,nullif(trim(coalesce(p_phone,'')),''),coalesce(p_shift,'Morning')); end if;
  perform bp_account_audit(p_actor,'account created (setup pending)',p_auth_id,jsonb_build_object('role',p_role));
  perform bp_log_event('account_created','info',p_auth_id,c,p_actor,null,jsonb_build_object('role',p_role));
  return c;
end $$;

create or replace function public.bp_update_account(p_actor uuid,p_target uuid,p_name text,p_phone text,p_shift text,p_role text) returns void language plpgsql security definer set search_path=public as $$
declare t profiles;
begin
  t:=_bp_manage_target(p_actor,p_target,true);
  if p_name is not null and (trim(p_name)='' or length(p_name)>60) then raise exception 'Invalid name'; end if;
  if p_role is not null and p_role<>t.role then
    if p_actor=p_target then raise exception 'You cannot change your own role'; end if;
    if p_role not in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN') then raise exception 'Invalid role'; end if;
    if not (bp_has_perm(p_actor,'platform.accounts') or (bp_has_perm(p_actor,'accounts.manage_staff') and p_role in('EMPLOYEE','MANAGER','ACCOUNTANT'))) then raise exception 'Permission denied for that role' using errcode='42501'; end if;
    perform _bp_guard_last(p_target);
    update profiles set role=p_role,mfa_required=(p_role='ADMIN'),updated_at=now() where id=p_target;
    if p_role='EMPLOYEE' then insert into employee_profiles(profile_id) values(p_target) on conflict do nothing; end if;
    delete from user_permission_overrides where profile_id=p_target;   -- overrides never survive a role change
    perform _bp_kill_sessions(p_target);
    perform bp_account_audit(p_actor,'role changed',p_target,jsonb_build_object('from',t.role,'to',p_role));
    perform bp_log_event('role_changed','warn',p_target,null,p_actor,null,jsonb_build_object('from',t.role,'to',p_role));
  end if;
  update profiles set full_name=coalesce(trim(p_name),full_name),phone=coalesce(nullif(trim(p_phone),''),phone),updated_at=now() where id=p_target;
  if p_shift is not null then update employee_profiles set shift=p_shift,phone=coalesce(nullif(trim(p_phone),''),phone) where profile_id=p_target; end if;
  perform bp_account_audit(p_actor,'account details edited',p_target,jsonb_build_object('name',p_name,'shift',p_shift));
end $$;

create or replace function public.bp_set_status(p_actor uuid,p_target uuid,p_status text) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  if p_status not in('ACTIVE','DISABLED') then raise exception 'Status must be ACTIVE or DISABLED'; end if;
  t:=_bp_manage_target(p_actor,p_target);
  if t.status in('LOGIN_DELETED','REMOVED') then raise exception 'This account has been deleted'; end if;
  if p_status='ACTIVE' and t.password_set_at is null then raise exception 'Account becomes active only after the user completes password setup'; end if;
  if p_status='DISABLED' then perform _bp_guard_last(p_target); end if;
  update profiles set status=p_status,active=(p_status='ACTIVE'),updated_at=now() where id=p_target;
  if p_status='DISABLED' then perform _bp_kill_sessions(p_target,true); else update auth.users set banned_until=null where id=p_target; end if;
  perform bp_account_audit(p_actor,case when p_status='DISABLED' then 'account deactivated' else 'account activated' end,p_target);
  perform bp_log_event(case when p_status='DISABLED' then 'account_deactivated' else 'account_activated' end,'warn',p_target,null,p_actor,null);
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
  return t.user_code;
end $$;

create or replace function public.bp_delete_login(p_actor uuid,p_target uuid,p_remove_access boolean) returns void language plpgsql security definer set search_path=public as $$
declare t profiles;
begin
  t:=_bp_manage_target(p_actor,p_target);
  if t.role in('OWNER','ADMIN') and not bp_has_perm(p_actor,'platform.accounts') then raise exception 'Permission denied' using errcode='42501'; end if;
  if t.status='REMOVED' or (t.status='LOGIN_DELETED' and not p_remove_access) then raise exception 'Already deleted'; end if;
  perform _bp_guard_last(p_target);
  if p_remove_access then
    update profiles set status='REMOVED',active=false,removed_at=now(),updated_at=now() where id=p_target;
    update employee_profiles set on_active_roster=false where profile_id=p_target;
  else update profiles set status='LOGIN_DELETED',active=false,login_deleted_at=now(),updated_at=now() where id=p_target; end if;
  perform _bp_kill_sessions(p_target,true,true);
  update credential_tokens set revoked_at=now() where profile_id=p_target and used_at is null and revoked_at is null;
  perform bp_account_audit(p_actor,case when p_remove_access then 'DELETE OPTION 2: login and dashboard access removed (records kept)' else 'DELETE OPTION 1: login removed (profile and records kept)' end,p_target);
  perform bp_log_event('account_deleted','critical',p_target,null,p_actor,null,jsonb_build_object('access_removed',p_remove_access));
end $$;

-- ------------------------------------------------------------------ permissions administration
create or replace function public.bp_set_role_permission(p_actor uuid,p_role text,p_perm text,p_allow boolean) returns void language plpgsql security definer set search_path=public as $$
declare lk boolean;
begin
  perform bp_require(p_actor,'platform.permissions');
  select locked into lk from permissions where key=p_perm; if lk is null then raise exception 'Unknown permission'; end if;
  if lk then raise exception 'This permission is locked and cannot be edited'; end if;
  if p_role not in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE') then raise exception 'Only business roles can be edited'; end if;
  if p_allow then insert into role_permissions(role,permission,granted_by) values(p_role,p_perm,p_actor) on conflict do nothing;
  else delete from role_permissions where role=p_role and permission=p_perm; end if;
  perform bp_account_audit(p_actor,'role permission '||case when p_allow then 'granted' else 'revoked' end,null,jsonb_build_object('role',p_role,'permission',p_perm));
  perform bp_log_event('permission_changed','warn',null,null,p_actor,null,jsonb_build_object('role',p_role,'permission',p_perm,'allow',p_allow));
end $$;
-- p_changes: {"perm.key": true|false|null}  (null removes the override). Immediate effect: permissions are read live; sessions are revoked.
create or replace function public.bp_set_overrides(p_actor uuid,p_target uuid,p_changes jsonb) returns void language plpgsql security definer set search_path=public as $$
declare k text;v jsonb;lk boolean;t profiles;
begin
  perform bp_require(p_actor,'platform.permissions');
  t:=_bp_manage_target(p_actor,p_target,false);
  for k,v in select * from jsonb_each(p_changes) loop
    select locked into lk from permissions where key=k; if lk is null then raise exception 'Unknown permission %',k; end if;
    if lk then raise exception 'Permission % is locked', k; end if;
    if jsonb_typeof(v)='null' then delete from user_permission_overrides where profile_id=p_target and permission=k;
    else insert into user_permission_overrides(profile_id,permission,allow,set_by) values(p_target,k,(v#>>'{}')::boolean,p_actor) on conflict(profile_id,permission) do update set allow=excluded.allow,set_by=excluded.set_by,set_at=now(); end if;
  end loop;
  perform _bp_kill_sessions(p_target);
  perform bp_account_audit(p_actor,'permission overrides changed',p_target,p_changes);
  perform bp_log_event('permission_override_changed','warn',p_target,null,p_actor,null,p_changes);
end $$;

-- ------------------------------------------------------------------ credential tokens (SETUP and RECOVERY)
create or replace function public.bp_issue_token(p_actor uuid,p_target uuid,p_purpose text,p_hash text,p_ttl_min int,p_request uuid default null) returns void language plpgsql security definer set search_path=public as $$
declare t profiles;
begin
  if p_purpose not in('SETUP','RECOVERY') then raise exception 'Invalid purpose'; end if;
  if p_ttl_min<5 or p_ttl_min>10080 then raise exception 'Invalid expiry'; end if;
  if p_request is null then t:=_bp_manage_target(p_actor,p_target,false); else select * into t from profiles where id=p_target; end if;
  if t.status in('LOGIN_DELETED','REMOVED') and p_purpose='RECOVERY' then raise exception 'Account has been deleted'; end if;
  if p_purpose='SETUP' and t.status<>'PENDING_SETUP' then raise exception 'Account is not awaiting setup; re-initiate setup first'; end if;
  update credential_tokens set revoked_at=now() where profile_id=p_target and purpose=p_purpose and used_at is null and revoked_at is null;
  insert into credential_tokens(profile_id,purpose,token_hash,expires_at,issued_by,request_id) values(p_target,p_purpose,p_hash,now()+make_interval(mins=>p_ttl_min),p_actor,p_request);
  perform bp_account_audit(p_actor,case when p_purpose='SETUP' then 'one-time password setup code issued' else 'one-time recovery code issued' end,p_target,jsonb_build_object('expires_minutes',p_ttl_min));
  perform bp_log_event('token_issued','info',p_target,null,p_actor,null,jsonb_build_object('purpose',p_purpose));
end $$;
-- Admin re-issues setup for an existing account: returns it to PENDING_SETUP (blocks login until a new password is set)
create or replace function public.bp_reset_to_setup(p_actor uuid,p_target uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  t:=_bp_manage_target(p_actor,p_target);
  if t.status='REMOVED' then raise exception 'A removed account cannot be set up again'; end if;
  perform _bp_guard_last(p_target);
  update profiles set status='PENDING_SETUP',active=false,password_set_at=null,login_deleted_at=null,updated_at=now() where id=p_target;
  perform _bp_kill_sessions(p_target,false); update auth.users set banned_until=null where id=p_target;
  perform bp_account_audit(p_actor,'password setup re-initiated',p_target);
end $$;
-- Redeems a token. Wrong guesses are counted per token and the token dies after p_max failures. Success marks it used (single use).
create or replace function public.bp_redeem_token(p_code text,p_hash text,p_max int default 5) returns table(profile_id uuid,purpose text,ok boolean) language plpgsql security definer set search_path=public as $$
declare p profiles;k credential_tokens;
begin
  select * into p from profiles where lower(user_code)=lower(coalesce(p_code,'')) limit 1;
  if p.id is null then return query select null::uuid,null::text,false; return; end if;
  select * into k from credential_tokens where credential_tokens.profile_id=p.id and used_at is null and revoked_at is null and expires_at>now() order by created_at desc limit 1 for update;
  if k.id is null then return query select p.id,null::text,false; return; end if;
  if k.failed_attempts>=p_max then update credential_tokens set revoked_at=now() where id=k.id; return query select p.id,null::text,false; return; end if;
  if k.token_hash<>p_hash then
    update credential_tokens set failed_attempts=failed_attempts+1,revoked_at=case when failed_attempts+1>=p_max then now() end where id=k.id;
    perform bp_log_event('token_wrong_code','warn',p.id,null,null,null,jsonb_build_object('purpose',k.purpose));
    return query select p.id,k.purpose,false; return; end if;
  update credential_tokens set used_at=now() where id=k.id;
  return query select p.id,k.purpose,true;
end $$;
create or replace function public.bp_restore_token(p_profile uuid,p_hash text) returns void language sql security definer set search_path=public as $$
  update credential_tokens set used_at=null where profile_id=p_profile and token_hash=p_hash and revoked_at is null $$;
create or replace function public.bp_finish_credential(p_profile uuid,p_purpose text) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  select * into t from profiles where id=p_profile for update;
  if p_purpose='SETUP' then
    update profiles set status='ACTIVE',active=true,must_change_password=false,password_set_at=now(),updated_at=now() where id=p_profile and status in('PENDING_SETUP','ACTIVE');
  else
    update profiles set must_change_password=false,password_set_at=now(),updated_at=now() where id=p_profile;
    update password_recovery_requests set status='COMPLETED',completed_at=now() where profile_id=p_profile and status='APPROVED';
  end if;
  update credential_tokens set revoked_at=now() where profile_id=p_profile and used_at is null and revoked_at is null;
  perform _bp_kill_sessions(p_profile);      -- every old session dies
  perform bp_account_audit(null,case when p_purpose='SETUP' then 'password setup completed, account activated' else 'password recovered by user' end,p_profile);
  perform bp_log_event(case when p_purpose='SETUP' then 'setup_completed' else 'password_recovered' end,'info',p_profile,null,null,null);
end $$;
create or replace function public.bp_record_login(p_profile uuid) returns void language sql security definer set search_path=public as $$ update profiles set last_login_at=now() where id=p_profile $$;

-- ------------------------------------------------------------------ password recovery workflow
-- Always returns normally. Unknown / inactive IDs create nothing, so visitors learn nothing.
create or replace function public.bp_recovery_request(p_code text,p_ip text) returns void language plpgsql security definer set search_path=public as $$
declare p profiles;
begin
  select * into p from profiles where lower(user_code)=lower(coalesce(p_code,'')) limit 1;
  if p.id is null or p.status not in('ACTIVE','DISABLED') then
    perform bp_log_event('recovery_request_unknown','info',null,left(coalesce(p_code,''),20),null,p_ip); return; end if;
  if exists(select 1 from password_recovery_requests where profile_id=p.id and status in('PENDING','APPROVED')) then return; end if;
  insert into password_recovery_requests(profile_id,user_code_entered,ip_hash) values(p.id,p.user_code,p_ip);
  perform bp_log_event('recovery_requested','info',p.id,null,null,p_ip);
end $$;
create or replace function public.bp_expire_recovery() returns void language sql security definer set search_path=public as $$
  update password_recovery_requests r set status='EXPIRED' where (status='PENDING' and requested_at<now()-interval '7 days')
   or (status='APPROVED' and not exists(select 1 from credential_tokens k where k.request_id=r.id and k.used_at is null and k.revoked_at is null and k.expires_at>now())) $$;
create or replace function public.bp_decide_recovery(p_actor uuid,p_request uuid,p_approve boolean,p_note text,p_hash text,p_ttl_min int) returns text language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests;
begin
  perform bp_require(p_actor,'platform.recovery');
  select * into r from password_recovery_requests where id=p_request for update;
  if not found or r.status<>'PENDING' then raise exception 'Request is not pending'; end if;
  if r.profile_id=p_actor then raise exception 'Another administrator must decide your own recovery request'; end if;
  update password_recovery_requests set status=case when p_approve then 'APPROVED' else 'REJECTED' end,decided_by=p_actor,decided_at=now(),decision_note=left(p_note,300) where id=p_request;
  if p_approve then perform bp_issue_token(p_actor,r.profile_id,'RECOVERY',p_hash,p_ttl_min,p_request); end if;
  perform bp_account_audit(p_actor,case when p_approve then 'recovery request approved' else 'recovery request rejected' end,r.profile_id,jsonb_build_object('request',p_request));
  perform bp_log_event(case when p_approve then 'recovery_approved' else 'recovery_rejected' end,'warn',r.profile_id,null,p_actor,null);
  return (select user_code from profiles where id=r.profile_id);
end $$;

-- ------------------------------------------------------------------ admin-readable monitoring (callable by signed-in admins; aal2 + permission enforced here)
create or replace function public.admin_list_sessions() returns table(session_id uuid,user_code text,role text,created_at timestamptz,refreshed_at timestamptz,user_agent text) language plpgsql security definer set search_path=public,auth as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return query select s.id,p.user_code,p.role,s.created_at,s.updated_at,left(coalesce(s.user_agent,''),90) from auth.sessions s join profiles p on p.id=s.user_id order by s.updated_at desc nulls last limit 300; end $$;
create or replace function public.admin_login_activity(p_limit int default 200) returns table(at timestamptz,kind text,user_code text,success boolean,ip_hash text) language plpgsql security definer set search_path=public as $$
begin if not (has_permission('platform.security') and bp_is_aal2()) then raise exception 'Permission denied' using errcode='42501'; end if;
  return query select a.created_at,a.kind,a.subject,a.success,left(coalesce(a.ip_hash,''),8) from auth_attempts a where a.kind in('login','recovery','setup','mfa') order by a.created_at desc limit least(greatest(p_limit,1),500); end $$;

-- ================================================================== BUSINESS OPERATIONS
create or replace function public._bp_emp(p_code text) returns uuid language sql stable security definer set search_path=public as $$
  select id from profiles where lower(user_code)=lower(coalesce(p_code,'')) and role='EMPLOYEE' and status='ACTIVE' $$;
create or replace function public._bp_list(p_key text,p_default text[]) returns text[] language sql stable security definer set search_path=public as $$
  select coalesce((select array(select jsonb_array_elements_text(value)) from app_settings where key=p_key),p_default) $$;

-- Money: exact numeric, half-up (numeric round = half away from zero; all inputs positive). Mirrors src/money.js policy v1-half-up-litres6-money2.
create or replace function public.bp_calc(p_mode text,p_value numeric,p_rate numeric,out litres numeric,out amount numeric) language plpgsql immutable as $$
declare r numeric:=round(p_rate,2);
begin
  if r<=0 then raise exception 'Invalid rate'; end if;
  if p_mode='amount' then amount:=round(p_value,2); if amount<=0 then raise exception 'Value must be greater than zero'; end if; litres:=round(amount/r,6);
  elsif p_mode='litres' then litres:=round(p_value,6); if litres<=0 then raise exception 'Value must be greater than zero'; end if; amount:=round(litres*r,2);
  else raise exception 'Bad mode'; end if;
end $$;

create or replace function public.bp_create_transaction(p_actor uuid,p_key uuid,p_fuel text,p_mode text,p_value numeric,p_payment text,p_nozzle text,p_disp numeric,p_vehicle text,p_reg text,p_notes text) returns public.transactions language plpgsql security definer set search_path=public as $$
declare r numeric;c record;t transactions;
begin
  perform bp_require(p_actor,'tx.create');
  if p_key is null then raise exception 'Idempotency key required'; end if;
  select * into t from transactions where idempotency_key=p_key;
  if found then if t.employee_id<>p_actor then raise exception 'Duplicate key'; end if; return t; end if;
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

create or replace function public.bp_set_fuel_rate(p_actor uuid,p_fuel text,p_rate numeric) returns void language plpgsql security definer set search_path=public as $$
declare prev numeric;
begin
  perform bp_require(p_actor,'rate.change');
  if p_rate is null or not (p_rate>0 and p_rate<1000) then raise exception 'Enter a valid rate between 0 and 1000.'; end if;
  if not exists(select 1 from fuel_types where code=p_fuel) then raise exception 'Unknown fuel'; end if;
  perform pg_advisory_xact_lock(hashtext('rate:'||p_fuel));
  select rate into prev from fuel_rates where fuel_code=p_fuel and effective_from<=now() order by effective_from desc,id desc limit 1;
  if prev=round(p_rate,2) then raise exception 'New rate equals the current rate.'; end if;
  insert into fuel_rates(fuel_code,rate,prev_rate,effective_from,updated_by) values(p_fuel,round(p_rate,2),prev,now(),p_actor);   -- history is append-only; old transactions keep their own rate snapshot
  perform bp_log(p_actor,'Fuel rate changed: '||p_fuel,'Rates',to_jsonb(prev),to_jsonb(round(p_rate,2)));
end $$;
create or replace function public.bp_add_fuel(p_actor uuid,p_name text,p_rate numeric,p_nozzle text,p_disp text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'settings.manage'); p_name:=trim(p_name);
  if p_name='' or length(p_name)>30 or exists(select 1 from fuel_types where lower(code)=lower(p_name)) then raise exception 'Enter a new, unique fuel name.'; end if;
  if not(p_rate>0 and p_rate<1000) or coalesce(trim(p_nozzle),'')='' or coalesce(trim(p_disp),'')='' then raise exception 'Rate, nozzle ID and dispenser ID are required.'; end if;
  if exists(select 1 from nozzles where id=trim(p_nozzle)) then raise exception 'Nozzle ID already used.'; end if;
  insert into fuel_types(code,name) values(p_name,p_name); insert into nozzles(id,dispenser,fuel_code) values(trim(p_nozzle),trim(p_disp),p_name);
  insert into fuel_rates(fuel_code,rate,prev_rate,updated_by) values(p_name,round(p_rate,2),0,p_actor);
  perform bp_log(p_actor,'Fuel added '||p_name,'Settings');
end $$;
create or replace function public.bp_add_nozzle(p_actor uuid,p_id text,p_disp text,p_fuel text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'settings.manage'); p_id:=trim(p_id);
  if p_id='' or coalesce(trim(p_disp),'')='' or not exists(select 1 from fuel_types where code=p_fuel) then raise exception 'Nozzle ID, dispenser ID and fuel are required.'; end if;
  if exists(select 1 from nozzles where id=p_id) then raise exception 'Nozzle ID already used.'; end if;
  insert into nozzles(id,dispenser,fuel_code) values(p_id,trim(p_disp),p_fuel); perform bp_log(p_actor,'Nozzle added '||p_id,'Settings');
end $$;
create or replace function public.bp_save_settings(p_actor uuid,p_values jsonb) returns void language plpgsql security definer set search_path=public as $$
declare k text;v jsonb;
begin
  perform bp_require(p_actor,'settings.manage');
  for k,v in select * from jsonb_each(p_values) loop
    if k not in('business','notify','pageSize','shiftTimes','vehicles','payments') then raise exception 'Unknown setting %',k; end if;
    if k='business' and (coalesce(trim(v->>'name'),'')='' or coalesce(trim(v->>'owner'),'')='' or coalesce((v->>'lowStock')::numeric,-1)<0) then raise exception 'Name, owner and a valid low-stock level are required.'; end if;
    if k='pageSize' and not((v#>>'{}')::int between 5 and 200) then raise exception 'Rows per page must be between 5 and 200.'; end if;
    if k in('vehicles','payments') and (jsonb_typeof(v)<>'array' or jsonb_array_length(v)=0) then raise exception 'Lists cannot be empty.'; end if;
    insert into app_settings(key,value,updated_by) values(k,v,p_actor) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now();
  end loop;
  perform bp_log(p_actor,'Settings updated','Settings',null,p_values);
end $$;

create or replace function public.bp_clock(p_actor uuid,p_kind text) returns void language plpgsql security definer set search_path=public as $$
declare a attendance;d date:=bp_today();
begin
  perform bp_require(p_actor,'attendance.clock');
  select * into a from attendance where employee_id=p_actor and work_date=d for update;
  if p_kind='in' then
    if found then raise exception 'Already clocked in today.'; end if;
    insert into attendance(employee_id,work_date,clock_in,clock_out) values(p_actor,d,bp_hhmm(),'');
  elsif p_kind='out' then
    if not found or a.status is not null then raise exception 'Clock in first.'; end if;
    if a.clock_out<>'' then raise exception 'Already clocked out.'; end if;
    update attendance set clock_out=bp_hhmm(),updated_at=now() where id=a.id;
  else raise exception 'Bad action'; end if;
  perform bp_log(p_actor,'Clock '||p_kind,'Attendance');
end $$;
create or replace function public.bp_break(p_actor uuid,p_kind text) returns void language plpgsql security definer set search_path=public as $$
declare a attendance;b attendance_breaks;
begin
  perform bp_require(p_actor,'attendance.clock');
  select * into a from attendance where employee_id=p_actor and work_date=bp_today() for update;
  select * into b from attendance_breaks where attendance_id=a.id order by id desc limit 1;
  if p_kind='start' then
    if a.id is null or coalesce(a.clock_in,'')='' or a.clock_out<>'' then raise exception 'Clock in first (and not after clock-out).'; end if;
    if b.id is not null and b.ended is null then raise exception 'A break is already running.'; end if;
    insert into attendance_breaks(attendance_id,started) values(a.id,bp_hhmm()); perform bp_log(p_actor,'Break started','Attendance');
  else
    if b.id is null or b.ended is not null then raise exception 'No running break.'; end if;
    update attendance_breaks set ended=bp_hhmm() where id=b.id; perform bp_log(p_actor,'Break ended','Attendance');
  end if;
end $$;
create or replace function public.bp_mark_att(p_actor uuid,p_emp text,p_date date,p_status text) returns void language plpgsql security definer set search_path=public as $$
declare e uuid:=_bp_emp(p_emp);a attendance;
begin
  perform bp_require(p_actor,'attendance.mark');
  if e is null then raise exception 'Choose an employee.'; end if; if p_date is null then raise exception 'Choose a date.'; end if;
  if p_status not in('Leave','Absent') then raise exception 'Invalid status'; end if;
  select * into a from attendance where employee_id=e and work_date=p_date for update;
  if found and a.status is null and coalesce(a.clock_in,'')<>'' then raise exception 'This day already has a clocked attendance record.'; end if;
  if found then update attendance set status=p_status,clock_in='',clock_out='',marked_by=p_actor,updated_at=now() where id=a.id;
  else insert into attendance(employee_id,work_date,clock_in,clock_out,status,marked_by) values(e,p_date,'','',p_status,p_actor); end if;
  perform bp_log(p_actor,'Marked '||p_status||' '||p_emp||' '||p_date,'Attendance');
end $$;
create or replace function public.bp_request_att_corr(p_actor uuid,p_date date,p_in text,p_out text,p_reason text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'attendance.request');
  if p_date is null or coalesce(p_in,'')='' or coalesce(trim(p_reason),'')='' then raise exception 'Date, in-time and reason are required.'; end if;
  if p_in !~ '^[0-2][0-9]:[0-5][0-9]$' or (coalesce(p_out,'')<>'' and p_out !~ '^[0-2][0-9]:[0-5][0-9]$') then raise exception 'Invalid time'; end if;
  if coalesce(p_out,'')<>'' and p_out<p_in then raise exception 'Out-time must be after in-time.'; end if;
  insert into attendance_corrections(employee_id,work_date,clock_in,clock_out,reason) values(p_actor,p_date,p_in,coalesce(p_out,''),left(p_reason,500));
  perform bp_log(p_actor,'Attendance correction requested '||p_date,'Attendance');
end $$;
create or replace function public.bp_review_att_corr(p_actor uuid,p_id bigint,p_status text) returns void language plpgsql security definer set search_path=public as $$
declare c attendance_corrections;
begin
  perform bp_require(p_actor,'attendance.review');
  if p_status not in('Approved','Rejected') then raise exception 'Invalid status'; end if;
  select * into c from attendance_corrections where id=p_id for update;
  if not found or c.status<>'Pending' then raise exception 'Already reviewed.'; end if;
  update attendance_corrections set status=p_status,reviewed_by=p_actor,reviewed_at=now() where id=p_id;
  if p_status='Approved' then
    insert into attendance(employee_id,work_date,clock_in,clock_out) values(c.employee_id,c.work_date,c.clock_in,c.clock_out)
    on conflict(employee_id,work_date) do update set clock_in=excluded.clock_in,clock_out=excluded.clock_out,status=null,updated_at=now(); end if;
  perform bp_log(p_actor,p_status||' attendance correction '||p_id,'Attendance');
end $$;
create or replace function public.bp_assign(p_actor uuid,p_emp text,p_shift text,p_nozzle text) returns void language plpgsql security definer set search_path=public as $$
declare e uuid:=_bp_emp(p_emp);old text;
begin
  perform bp_require(p_actor,'shift.assign');
  if e is null then raise exception 'Employee not found.'; end if;
  if p_shift not in('Morning','Afternoon','Night') or (p_nozzle is not null and not exists(select 1 from nozzles where id=p_nozzle)) then raise exception 'Invalid shift or nozzle'; end if;
  select shift into old from employee_profiles where profile_id=e;
  insert into shift_history(employee_id,from_shift,to_shift,nozzle,assigned_by) values(e,old,p_shift,p_nozzle,p_actor);
  insert into employee_profiles(profile_id,shift,nozzle) values(e,p_shift,p_nozzle) on conflict(profile_id) do update set shift=excluded.shift,nozzle=excluded.nozzle;
  perform bp_log(p_actor,'Assigned '||p_emp||' to '||p_shift||' / '||coalesce(p_nozzle,'-'),'Employees');
end $$;

create or replace function public._bp_expected(p_fuel text) returns numeric language sql stable security definer set search_path=public as $$
  select (select opening_litres from fuel_types where code=p_fuel)+coalesce((select sum(quantity) from fuel_deliveries where fuel_code=p_fuel),0)-coalesce((select sum(litres) from transactions where fuel_code=p_fuel),0) $$;
create or replace function public.bp_add_delivery(p_actor uuid,p_fuel text,p_supplier text,p_ref text,p_qty numeric,p_price numeric,p_invoice text,p_notes text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'stock.delivery');
  if not(p_qty>0) or coalesce(trim(p_supplier),'')='' then raise exception 'Supplier and quantity are required.'; end if;
  if p_price is null or p_price<0 or not exists(select 1 from fuel_types where code=p_fuel) then raise exception 'Invalid fuel or price'; end if;
  insert into fuel_deliveries(fuel_code,supplier,ref,quantity,price,invoice,notes,created_by) values(p_fuel,trim(p_supplier),left(p_ref,60),p_qty,p_price,left(p_invoice,60),left(p_notes,300),p_actor);
  perform bp_log(p_actor,'Fuel delivery '||p_qty||' L '||p_fuel,'Stock');
end $$;
create or replace function public.bp_add_dip(p_actor uuid,p_fuel text,p_actual numeric) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'stock.dip');
  if not(p_actual>=0) or not exists(select 1 from fuel_types where code=p_fuel) then raise exception 'Enter the measured litres.'; end if;
  insert into tank_dips(fuel_code,expected,actual,created_by) values(p_fuel,_bp_expected(p_fuel),p_actual,p_actor);   -- expected is computed here, never taken from the browser
  perform bp_log(p_actor,'Tank reconciliation '||p_fuel,'Stock');
end $$;
create or replace function public.bp_add_reading(p_actor uuid,p_nozzle text,p_date date,p_shift text,p_open numeric,p_close numeric,p_emp text) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require(p_actor,'nozzle.reading');
  if not exists(select 1 from nozzles where id=p_nozzle) then raise exception 'Choose a nozzle.'; end if;
  if not(p_open>=0) or not(p_close>=p_open) then raise exception 'Closing reading must be at least the opening reading.'; end if;
  if p_shift not in('Morning','Afternoon','Night') or p_date is null then raise exception 'Invalid shift or date'; end if;
  insert into nozzle_readings(nozzle_id,read_date,shift,employee_code,opening,closing,litres,created_by) values(p_nozzle,p_date,p_shift,p_emp,p_open,p_close,round(p_close-p_open,3),p_actor);
  perform bp_log(p_actor,'Nozzle reading '||p_nozzle,'Nozzles');
end $$;
create or replace function public.bp_submit_shift(p_actor uuid,p_cash numeric,p_upi numeric,p_card numeric,p_notes text) returns void language plpgsql security definer set search_path=public as $$
declare d date:=bp_today();ec numeric;eu numeric;ed numeric;ek numeric;diff numeric;
begin
  perform bp_require(p_actor,'shift.close');
  if p_cash is null or p_upi is null or p_card is null or p_cash<0 or p_upi<0 or p_card<0 then raise exception 'Enter all actual amounts (0 or more).'; end if;
  if exists(select 1 from shift_reconciliations where employee_id=p_actor and shift_date=d) then raise exception 'Shift already submitted today.'; end if;
  -- expected figures come from the recorded transactions, not from the browser
  select coalesce(sum(amount) filter(where payment_method='Cash'),0),coalesce(sum(amount) filter(where payment_method='UPI'),0),coalesce(sum(amount) filter(where payment_method='Card'),0),coalesce(sum(amount) filter(where payment_method='Authorized Credit'),0)
   into ec,eu,ed,ek from transactions where employee_id=p_actor and (created_at at time zone 'Asia/Kolkata')::date=d;
  diff:=round((p_cash+p_upi+p_card)-(ec+eu+ed),2);
  insert into shift_reconciliations(employee_id,shift_date,expected,actual,diff,notes) values(p_actor,d,jsonb_build_object('Cash',ec,'UPI',eu,'Card',ed,'Credit',ek),jsonb_build_object('Cash',p_cash,'UPI',p_upi,'Card',p_card),diff,left(p_notes,500));
  perform bp_log(p_actor,case when diff<>0 then 'Shift closed with mismatch '||diff else 'Shift closed' end,'Reconciliation');
end $$;
create or replace function public.bp_review_recon(p_actor uuid,p_id bigint,p_status text,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare r shift_reconciliations;
begin
  perform bp_require(p_actor,'recon.review');
  if p_status not in('Approved','Rejected') then raise exception 'Invalid status'; end if;
  select * into r from shift_reconciliations where id=p_id for update;
  if not found or r.status<>'Pending' then raise exception 'Already reviewed.'; end if;
  update shift_reconciliations set status=p_status,review_note=left(p_note,300),reviewed_by=p_actor,reviewed_at=now() where id=p_id;
  perform bp_log(p_actor,p_status||' REC-'||lpad(p_id::text,3,'0'),'Reconciliation');
end $$;
create or replace function public.bp_save_expense(p_actor uuid,p_id bigint,p_title text,p_cat text,p_amount numeric,p_date date,p_pay text,p_desc text,p_rname text,p_rdata text) returns void language plpgsql security definer set search_path=public as $$
declare old expenses;
begin
  if coalesce(trim(p_title),'')='' or not(p_amount>0) or p_date is null then raise exception 'Title, amount and date are required.'; end if;
  if p_id is not null then
    perform bp_require(p_actor,'expense.edit'); select * into old from expenses where id=p_id for update; if not found then raise exception 'Expense not found'; end if;
    update expenses set title=trim(p_title),category=p_cat,amount=round(p_amount,2),expense_date=p_date,payment=p_pay,description=left(p_desc,300),receipt_name=coalesce(p_rname,old.receipt_name),receipt_data=coalesce(p_rdata,old.receipt_data),updated_by=p_actor,updated_at=now() where id=p_id;
    perform bp_log(p_actor,'Edited EXP-'||lpad(p_id::text,3,'0'),'Expenses',to_jsonb(old)-'receipt_data',jsonb_build_object('title',p_title,'amount',p_amount));
  else
    perform bp_require(p_actor,'expense.add');
    insert into expenses(title,category,amount,expense_date,payment,description,receipt_name,receipt_data,created_by) values(trim(p_title),p_cat,round(p_amount,2),p_date,p_pay,left(p_desc,300),p_rname,p_rdata,p_actor);
    perform bp_log(p_actor,'Expense ₹'||p_amount,'Expenses');
  end if;
end $$;
create or replace function public.bp_request_correction(p_actor uuid,p_txn_no bigint,p_reason text,p_requested text) returns void language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  perform bp_require(p_actor,'correction.request');
  select id into t from transactions where txn_no=p_txn_no and employee_id=p_actor;   -- only the caller's OWN transactions
  if t is null then raise exception 'Pick one of your own transactions.'; end if;
  if coalesce(trim(p_reason),'')='' or coalesce(trim(p_requested),'')='' then raise exception 'Reason and requested correction are required.'; end if;
  insert into corrections(transaction_id,requested_by,reason,requested_change) values(t,p_actor,left(p_reason,500),left(p_requested,500));
  perform bp_log(p_actor,'Correction requested for TXN-'||lpad(p_txn_no::text,6,'0'),'Corrections');
end $$;
create or replace function public.bp_review_correction(p_actor uuid,p_id bigint,p_status text,p_note text) returns void language plpgsql security definer set search_path=public as $$
declare c corrections;
begin
  perform bp_require(p_actor,'correction.review');
  if p_status not in('APPROVED','REJECTED') then raise exception 'Invalid status'; end if;
  select * into c from corrections where id=p_id for update;
  if not found or c.status<>'PENDING' then raise exception 'Already reviewed.'; end if;
  update corrections set status=p_status,note=left(p_note,300),reviewed_by=p_actor,reviewed_at=now() where id=p_id;   -- the original transaction is never modified
  perform bp_log(p_actor,p_status||' correction COR-'||lpad(p_id::text,3,'0'),'Corrections');
end $$;

-- ------------------------------------------------------------------ lock down: every bp_* / _bp_* function is service_role only
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and (p.proname like 'bp\_%' or p.proname like '\_bp\_%') and p.proname not in('bp_today','bp_hhmm','bp_is_aal2') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
    execute format('grant execute on function %s to service_role',f.sig);
  end loop;
end $$;
revoke all on function public.admin_list_sessions(),public.admin_login_activity(int) from public,anon;
grant execute on function public.admin_list_sessions(),public.admin_login_activity(int) to authenticated;
grant execute on function public.bp_today(),public.bp_hhmm(),public.bp_is_aal2() to authenticated,service_role;
