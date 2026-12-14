-- 0021_approval_center.sql : Central Approval Center. Run after 0001-0020. Safe to re-run. Changes no passwords or accounts.
-- Reuses password_recovery_requests (the existing approval queue) and adds a saved admin comment and rejection reason.
alter table public.password_recovery_requests add column if not exists admin_comment text check(admin_comment is null or length(admin_comment)<=500);
alter table public.password_recovery_requests add column if not exists rejection_reason text check(rejection_reason is null or length(rejection_reason)<=500);

-- Full list with who decided, comment, reason and a history timeline per request. Same visibility rule as bp_login_requests.
create or replace function public.bp_approval_center(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and bp_is_live(id) and (role='OWNER' or bp_has_perm(id,'platform.recovery'))) then raise exception 'Not allowed' using errcode='42501'; end if;
  perform bp_expire_recovery();
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc),'[]') from (
    select r.id,r.user_code_entered,r.status,r.request_type,r.requested_at,r.decided_at,r.completed_at,p.full_name,p.role,p.phone,p.status as account_status,
           (select user_code from profiles d where d.id=r.decided_by) as decided_by,
           r.admin_comment,r.rejection_reason,r.decision_note,
           (r.decision_note='approval withdrawn') as withdrawn,
           (select coalesce(jsonb_agg(h order by h->>'at'),'[]'::jsonb) from (
              select jsonb_build_object('event','Requested','at',r.requested_at,'by',r.user_code_entered) h
              union all select jsonb_build_object('event',case when r.status='REJECTED' and r.decision_note='approval withdrawn' then 'Approval withdrawn' when r.status='REJECTED' then 'Rejected' else 'Approved' end,
                     'at',r.decided_at,'by',(select user_code from profiles d where d.id=r.decided_by),'comment',r.admin_comment,'reason',r.rejection_reason) where r.decided_at is not null
              union all select jsonb_build_object('event','Completed by user','at',r.completed_at,'by',r.user_code_entered) where r.completed_at is not null
              union all select jsonb_build_object('event','Expired','at',r.requested_at,'by','system') where r.status='EXPIRED'
           ) t) as history
    from password_recovery_requests r join profiles p on p.id=r.profile_id
    where bp_can_decide_recovery(p_actor,r.profile_id) order by r.requested_at desc limit 500) x);
end $$;

-- Decide with comment / reason. Wraps the existing decision function so every existing rule (permission, not-your-own, pending only) still applies, in one transaction.
create or replace function public.bp_decide_approval(p_actor uuid,p_request uuid,p_approve boolean,p_hash text,p_comment text,p_reason text) returns jsonb language plpgsql security definer set search_path=public as $$
declare res jsonb;
begin
  if not p_approve and length(trim(coalesce(p_reason,'')))<5 then raise exception 'A rejection reason of at least 5 characters is required'; end if;
  res:=bp_decide_login_request(p_actor,p_request,p_approve,p_hash);
  update password_recovery_requests set admin_comment=nullif(left(trim(coalesce(p_comment,'')),500),''),rejection_reason=case when p_approve then null else left(trim(p_reason),500) end where id=p_request;
  return res;
end $$;

-- Withdraw an approved (not yet used) request, with a reason.
create or replace function public.bp_withdraw_approval(p_actor uuid,p_request uuid,p_reason text) returns void language plpgsql security definer set search_path=public as $$
begin
  if length(trim(coalesce(p_reason,'')))<5 then raise exception 'A reason of at least 5 characters is required'; end if;
  perform bp_cancel_recovery(p_actor,p_request);
  update password_recovery_requests set rejection_reason=left(trim(p_reason),500) where id=p_request;
end $$;

do $$ declare f text; begin foreach f in array array['bp_approval_center(uuid)','bp_decide_approval(uuid,uuid,boolean,text,text,text)','bp_withdraw_approval(uuid,uuid,text)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
