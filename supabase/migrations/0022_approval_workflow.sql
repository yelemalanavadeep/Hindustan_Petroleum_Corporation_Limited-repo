-- 0022_approval_workflow.sql : Central Approval Center backend (Part 2). Run after 0001-0021. Safe to re-run.
-- No new tables: the approval record stays in password_recovery_requests, the immutable history stays in account_audit.
-- Adds (1) a database guard so a decided record can never be altered or re-decided, (2) decision functions that lock the row,
-- reject conflicting decisions, save comment/reason and write one rich audit entry, (3) history + statistics for the Approval Center.

-- ============================================================ 1. integrity guard (applies to every writer, service_role included)
create or replace function public.bp_guard_approval_request() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'Approval records cannot be deleted' using errcode='42501'; end if;
  if new.id is distinct from old.id or new.profile_id is distinct from old.profile_id or new.user_code_entered is distinct from old.user_code_entered
     or new.requested_at is distinct from old.requested_at or new.request_type is distinct from old.request_type or new.ip_hash is distinct from old.ip_hash then
    raise exception 'The identity of an approval request cannot be changed' using errcode='42501'; end if;
  if old.status in('COMPLETED','EXPIRED') then
    if to_jsonb(new) is distinct from to_jsonb(old) then raise exception 'This request is closed and can no longer change' using errcode='40001'; end if;
    return new; end if;
  if new.status is distinct from old.status and not (
       (old.status='PENDING'  and new.status in('APPROVED','REJECTED','EXPIRED','COMPLETED'))
    or (old.status='APPROVED' and new.status in('REJECTED','COMPLETED','EXPIRED'))) then
    raise exception 'Invalid status change % -> %',old.status,new.status using errcode='40001'; end if;
  if old.status='PENDING' and new.status in('APPROVED','REJECTED') then
    if new.decided_by is null or new.decided_at is null then raise exception 'A decision must record who decided and when' using errcode='42501'; end if;
    if new.decided_by=new.profile_id then raise exception 'Nobody can decide their own request' using errcode='42501'; end if; end if;
  if old.status=new.status then
    if (new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at) then raise exception 'The decision cannot be altered' using errcode='40001'; end if;
    -- comment / reason may only be written in the same transaction as the decision itself
    if (new.admin_comment is distinct from old.admin_comment or new.rejection_reason is distinct from old.rejection_reason or new.decision_note is distinct from old.decision_note)
       and (old.decided_at is null or old.decided_at<>now()) then raise exception 'Comments and reasons cannot be edited after the decision' using errcode='40001'; end if; end if;
  return new;
end $$;
drop trigger if exists approval_request_guard on public.password_recovery_requests;
create trigger approval_request_guard before update or delete on public.password_recovery_requests for each row execute function public.bp_guard_approval_request();
-- browsers can only read (RLS select policies from 0004 stay); make that explicit
revoke insert,update,delete,truncate on public.password_recovery_requests from anon,authenticated;

-- ============================================================ 2. decisions
create or replace function public.bp_decide_approval(p_actor uuid,p_request uuid,p_approve boolean,p_hash text,p_comment text,p_reason text) returns jsonb language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests; res jsonb; who text; c text:=nullif(left(trim(coalesce(p_comment,'')),500),''); why text:=nullif(left(trim(coalesce(p_reason,'')),500),'');
begin
  select * into r from password_recovery_requests where id=p_request for update;                -- row lock: two admins cannot decide at once
  if not found or not bp_can_decide_recovery(p_actor,r.profile_id) then raise exception 'Permission denied' using errcode='42501'; end if;
  if r.status<>'PENDING' then
    select user_code into who from profiles where id=r.decided_by;
    raise exception 'This request is already % %. Refresh the list.',lower(r.status),case when who is not null then 'by '||who else '' end using errcode='40001'; end if;
  if not p_approve and length(coalesce(why,''))<5 then raise exception 'A rejection reason of at least 5 characters is required'; end if;
  res:=bp_decide_login_request(p_actor,p_request,p_approve,p_hash);                              -- existing rules, status change, token issue, standard audit
  update password_recovery_requests set admin_comment=c,rejection_reason=case when p_approve then null else why end where id=p_request;
  perform bp_account_audit(p_actor,case when p_approve then 'approval approved' else 'approval rejected' end,r.profile_id,
    jsonb_build_object('step','decision','request',r.id,'request_type',r.request_type,'decision',case when p_approve then 'APPROVED' else 'REJECTED' end,'comment',c,'reason',case when p_approve then null else why end));
  return res;
end $$;

create or replace function public.bp_withdraw_approval(p_actor uuid,p_request uuid,p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests; why text:=nullif(left(trim(coalesce(p_reason,'')),500),'');
begin
  select * into r from password_recovery_requests where id=p_request for update;
  if not found or not bp_can_decide_recovery(p_actor,r.profile_id) then raise exception 'Permission denied' using errcode='42501'; end if;
  if r.status<>'APPROVED' then raise exception 'Only an approved, unused request can be withdrawn (this one is %)',lower(r.status) using errcode='40001'; end if;
  if length(coalesce(why,''))<5 then raise exception 'A reason of at least 5 characters is required'; end if;
  perform bp_cancel_recovery(p_actor,p_request);
  update password_recovery_requests set rejection_reason=why where id=p_request;
  perform bp_account_audit(p_actor,'approval withdrawn',r.profile_id,jsonb_build_object('step','withdrawn','request',r.id,'request_type',r.request_type,'decision','WITHDRAWN','reason',why));
end $$;

-- ============================================================ 3. list with complete history (from the append-only audit log)
create or replace function public.bp_approval_center(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and bp_is_live(id) and (role='OWNER' or bp_has_perm(id,'platform.recovery'))) then raise exception 'Not allowed' using errcode='42501'; end if;
  perform bp_expire_recovery();
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc),'[]') from (
    select r.id,r.user_code_entered,r.status,r.request_type,r.requested_at,r.decided_at,r.completed_at,p.full_name,p.role,p.phone,p.status as account_status,
           (select user_code from profiles d where d.id=r.decided_by) as decided_by,
           r.admin_comment,r.rejection_reason,r.decision_note,(r.decision_note='approval withdrawn') as withdrawn,
           (select coalesce(jsonb_agg(h order by (h->>'at')::timestamptz nulls last),'[]'::jsonb) from (
              select jsonb_build_object('event','Requested','at',r.requested_at,'by',r.user_code_entered) h
              union all
              select jsonb_build_object('event',case a.detail->>'decision' when 'APPROVED' then 'Approved' when 'REJECTED' then 'Rejected' else 'Approval withdrawn' end,
                     'at',a.created_at,'by',a.actor_code,'comment',a.detail->>'comment','reason',a.detail->>'reason')
                from account_audit a where a.detail->>'request'=r.id::text and a.detail->>'step' in('decision','withdrawn')
              union all   -- decisions made before this migration have no step entry: fall back to the record itself
              select jsonb_build_object('event',case when r.status='REJECTED' then 'Rejected' else 'Approved' end,'at',r.decided_at,'by',(select user_code from profiles d where d.id=r.decided_by),'comment',r.admin_comment,'reason',r.rejection_reason)
                where r.decided_at is not null and not exists(select 1 from account_audit a where a.detail->>'request'=r.id::text and a.detail->>'step' in('decision','withdrawn'))
              union all select jsonb_build_object('event','Completed by user','at',r.completed_at,'by',r.user_code_entered) where r.completed_at is not null
              union all select jsonb_build_object('event','Expired','at',case when r.decided_at is null then r.requested_at+interval '7 days' end,'by','system') where r.status='EXPIRED'
           ) t) as history
    from password_recovery_requests r join profiles p on p.id=r.profile_id
    where bp_can_decide_recovery(p_actor,r.profile_id) order by r.requested_at desc limit 500) x);
end $$;

-- ============================================================ 4. statistics (same visibility as the list)
create or replace function public.bp_approval_stats(p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from profiles where id=p_actor and bp_is_live(id) and (role='OWNER' or bp_has_perm(id,'platform.recovery'))) then raise exception 'Not allowed' using errcode='42501'; end if;
  perform bp_expire_recovery();
  return (select jsonb_build_object('serverTime',now(),'pending',count(*) filter(where status='PENDING'),'approved',count(*) filter(where status in('APPROVED','COMPLETED')),
     'rejected',count(*) filter(where status='REJECTED'),'expired',count(*) filter(where status='EXPIRED'),'total',count(*),
     'decidedToday',count(*) filter(where decided_at>=date_trunc('day',now())),'oldestPending',min(requested_at) filter(where status='PENDING'))
    from password_recovery_requests r where bp_can_decide_recovery(p_actor,r.profile_id));
end $$;

do $$ declare f text; begin foreach f in array array['bp_approval_center(uuid)','bp_decide_approval(uuid,uuid,boolean,text,text,text)','bp_withdraw_approval(uuid,uuid,text)','bp_approval_stats(uuid)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop; end $$;
