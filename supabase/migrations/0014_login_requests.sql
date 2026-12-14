-- 0014_login_requests.sql : login help requests reach the Owner. Run after 0001-0013. Safe to re-run. Changes no passwords or accounts.
alter table public.password_recovery_requests add column if not exists request_type text not null default 'FORGOT' check(request_type in('FORGOT','SETUP','RECOVERY_CODE'));

-- Platform admins (platform.recovery) may decide any request; the Owner only those of employees, managers and accountants. Never your own.
create or replace function public.bp_can_decide_recovery(p_actor uuid,p_target uuid) returns boolean language sql stable security definer set search_path=public as $$
  select p_actor is distinct from p_target and bp_is_live(p_actor) and (bp_has_perm(p_actor,'platform.recovery') or exists(
    select 1 from profiles a, profiles t where a.id=p_actor and a.role='OWNER' and t.id=p_target and t.role in('EMPLOYEE','MANAGER','ACCOUNTANT'))) $$;

-- Public request. Silent on any mismatch so nobody can discover which User IDs exist.
create or replace function public.bp_request_login_help(p_code text,p_proof text,p_type text,p_ip text) returns void language plpgsql security definer set search_path=public as $$
declare p profiles; digits text:=regexp_replace(coalesce(p_proof,''),'\D','','g'); phone text; ok boolean;
begin
  select * into p from profiles where lower(user_code)=lower(coalesce(p_code,'')) limit 1;
  if p.id is null or p.status not in('ACTIVE','PENDING_SETUP') then
    perform bp_log_event('recovery_request_unknown','info',null,left(coalesce(p_code,''),20),null,p_ip); return; end if;
  -- identity check: the registered phone number; the full name only when no phone is on file
  phone:=regexp_replace(coalesce(p.phone,''),'\D','','g');
  if length(phone)>=6 then ok:=right(digits,10)=right(phone,10);
  else ok:=lower(regexp_replace(trim(coalesce(p_proof,'')),'\s+',' ','g'))=lower(regexp_replace(trim(p.full_name),'\s+',' ','g')); end if;
  if not ok then perform bp_log_event('recovery_request_unverified','warn',p.id,null,null,p_ip); return; end if;
  perform bp_expire_recovery();
  insert into password_recovery_requests(profile_id,user_code_entered,ip_hash,request_type) values(p.id,p.user_code,p_ip,p_type) on conflict do nothing;
  if found then perform bp_log_event('recovery_requested','info',p.id,null,null,p_ip); end if;
end $$;

create or replace function public.bp_login_requests(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and bp_is_live(id) and (role='OWNER' or bp_has_perm(id,'platform.recovery'))) then raise exception 'Not allowed' using errcode='42501'; end if;
  perform bp_expire_recovery();
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc),'[]') from (
    select r.id,r.user_code_entered,r.status,r.request_type,r.requested_at,r.decided_at,r.completed_at,p.full_name,p.role
    from password_recovery_requests r join profiles p on p.id=r.profile_id
    where bp_can_decide_recovery(p_actor,r.profile_id) order by r.requested_at desc limit 200) x);
end $$;

-- The kind of code follows the account: not yet activated -> setup code, active -> recovery code.
create or replace function public.bp_decide_login_request(p_actor uuid,p_request uuid,p_approve boolean,p_hash text) returns jsonb language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests; t profiles; purpose text; ttl int;
begin
  select * into r from password_recovery_requests where id=p_request for update;
  if not found or not bp_can_decide_recovery(p_actor,r.profile_id) then raise exception 'Permission denied' using errcode='42501'; end if;
  if r.status<>'PENDING' then raise exception 'Request is not pending'; end if;
  select * into t from profiles where id=r.profile_id;
  if p_approve and t.status not in('ACTIVE','PENDING_SETUP') then raise exception 'This account is not active. Reject the request or reactivate the account first.'; end if;
  purpose:=case when t.status='PENDING_SETUP' then 'SETUP' else 'RECOVERY' end; ttl:=case when purpose='SETUP' then 4320 else 60 end;
  update password_recovery_requests set status=case when p_approve then 'APPROVED' else 'REJECTED' end,decided_by=p_actor,decided_at=now() where id=r.id;
  if p_approve then
    update credential_tokens set revoked_at=now() where profile_id=t.id and used_at is null and revoked_at is null;
    perform bp_issue_token(p_actor,t.id,purpose,p_hash,ttl,r.id);
  end if;
  perform bp_account_audit(p_actor,case when p_approve then 'recovery request approved' else 'recovery request rejected' end,t.id,jsonb_build_object('request',r.id));
  perform bp_log_event(case when p_approve then 'recovery_approved' else 'recovery_rejected' end,'warn',t.id,null,p_actor,null);
  return jsonb_build_object('userId',t.user_code,'purpose',purpose,'minutes',ttl);
end $$;

create or replace function public.bp_cancel_recovery(p_actor uuid,p_request uuid) returns void language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests;
begin
  select * into r from password_recovery_requests where id=p_request for update;
  if not found or not bp_can_decide_recovery(p_actor,r.profile_id) then raise exception 'Permission denied' using errcode='42501'; end if;
  if r.status not in('PENDING','APPROVED') then raise exception 'Request is not open'; end if;
  update password_recovery_requests set status='REJECTED',decided_by=p_actor,decided_at=now(),decision_note='approval withdrawn' where id=r.id;
  update credential_tokens set revoked_at=now() where request_id=r.id and used_at is null and revoked_at is null;
  perform bp_account_audit(p_actor,'recovery request cancelled',r.profile_id);
  perform bp_log_event('recovery_cancelled','warn',r.profile_id,null,p_actor,null);
end $$;

-- A disabled or removed account must not be able to redeem an older code.
create or replace function public.bp_redeem_login_code(p_code text,p_hash text) returns table(profile_id uuid,purpose text,ok boolean) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles x where lower(x.user_code)=lower(coalesce(p_code,'')) and x.status in('ACTIVE','PENDING_SETUP')) then
    return query select null::uuid,null::text,false; return; end if;
  return query select * from bp_redeem_token(p_code,p_hash,5);
end $$;

-- Same as before, except open requests are now marked Completed for setup codes too.
create or replace function public.bp_finish_credential(p_profile uuid,p_purpose text) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  perform 1 from profiles where id=p_profile for update;
  if p_purpose='SETUP' then
    update profiles set status='ACTIVE',active=true,must_change_password=false,password_set_at=now(),updated_at=now() where id=p_profile and status in('PENDING_SETUP','ACTIVE');
  else
    update profiles set must_change_password=false,password_set_at=now(),updated_at=now() where id=p_profile;
  end if;
  update password_recovery_requests set status='COMPLETED',completed_at=now() where profile_id=p_profile and status in('PENDING','APPROVED');
  update credential_tokens set revoked_at=now() where profile_id=p_profile and used_at is null and revoked_at is null;
  perform _bp_kill_sessions(p_profile);
  perform bp_account_audit(null,case when p_purpose='SETUP' then 'password setup completed, account activated' else 'password recovered by user' end,p_profile);
  perform bp_log_event(case when p_purpose='SETUP' then 'setup_completed' else 'password_recovered' end,'info',p_profile,null,null,null);
end $$;

do $$ declare f text; begin foreach f in array array['bp_can_decide_recovery(uuid,uuid)','bp_request_login_help(text,text,text,text)','bp_login_requests(uuid)',
  'bp_decide_login_request(uuid,uuid,boolean,text)','bp_cancel_recovery(uuid,uuid)','bp_redeem_login_code(text,text)','bp_finish_credential(uuid,text)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
