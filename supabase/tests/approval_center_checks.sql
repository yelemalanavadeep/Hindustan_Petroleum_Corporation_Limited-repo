-- Run in STAGING after 0022. Needs an active OWNER and an active EMPLOYEE (an active ADMIN is used when present). Everything is rolled back.
-- Expect: NOTICE "ALL APPROVAL CENTER CHECKS PASSED". Any failure raises "FAIL: ...".
begin;
create or replace function pg_temp.fails(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlstate||': '||sqlerrm; end $$;
do $$ declare o uuid; e profiles; a uuid; req uuid; reqa uuid; res jsonb; r password_recovery_requests; n int; h jsonb; f text; allr jsonb; st jsonb;
begin
  select id into o from profiles where role='OWNER' and bp_is_live(id) limit 1; if o is null then raise exception 'No active owner'; end if;
  select * into e from profiles where role='EMPLOYEE' and bp_is_live(id) limit 1; if e.id is null then raise exception 'No active employee'; end if;
  select id into a from profiles where role='ADMIN' and bp_is_live(id) limit 1;
  update password_recovery_requests set status='EXPIRED' where profile_id=e.id and status in('PENDING','APPROVED');   -- clean slate for this employee
  insert into password_recovery_requests(profile_id,user_code_entered,request_type) values(e.id,e.user_code,'FORGOT') returning id into req;

  -- ---- authorisation
  f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,true,%L,null,null)',e.id,req,repeat('a',64))); if f is null then raise exception 'FAIL: employee decided a request'; end if;
  f:=pg_temp.fails(format('select bp_approval_center(%L)',e.id)); if f is null then raise exception 'FAIL: employee can read the approval list'; end if;
  f:=pg_temp.fails(format('select bp_approval_stats(%L)',e.id)); if f is null then raise exception 'FAIL: employee can read approval statistics'; end if;
  if exists(select 1 from role_permissions where role in('EMPLOYEE','MANAGER','ACCOUNTANT') and permission='platform.recovery') then raise exception 'FAIL: staff role holds platform.recovery'; end if;
  if bp_can_decide_recovery(e.id,e.id) then raise exception 'FAIL: self decision allowed'; end if;

  -- ---- validation
  f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,false,%L,null,%L)',o,req,repeat('a',64),'abc')); if f is null then raise exception 'FAIL: rejection without a proper reason accepted'; end if;
  f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,false,%L,null,null)',o,req,repeat('a',64))); if f is null then raise exception 'FAIL: rejection with no reason accepted'; end if;
  select * into r from password_recovery_requests where id=req; if r.status<>'PENDING' then raise exception 'FAIL: failed decisions changed the request'; end if;
  f:=pg_temp.fails(format('update password_recovery_requests set status=%L where id=%L','APPROVED',req)); if f is null then raise exception 'FAIL: direct approval without decider accepted'; end if;
  f:=pg_temp.fails(format('update password_recovery_requests set status=%L,decided_by=%L,decided_at=now() where id=%L','APPROVED',e.id,req)); if f is null then raise exception 'FAIL: self decision via direct update accepted'; end if;

  -- ---- approve with optional comment
  res:=bp_decide_approval(o,req,true,repeat('a',64),'ID checked in person',null);
  select * into r from password_recovery_requests where id=req;
  if r.status<>'APPROVED' or r.decided_by<>o or r.decided_at is null or r.admin_comment<>'ID checked in person' or r.rejection_reason is not null then raise exception 'FAIL: approval not recorded correctly'; end if;
  if (res->>'purpose') is null then raise exception 'FAIL: approval returned no code purpose'; end if;
  if not exists(select 1 from credential_tokens where request_id=req and used_at is null and revoked_at is null) then raise exception 'FAIL: approval issued no code'; end if;

  -- ---- duplicate / conflicting decisions
  f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,true,%L,null,null)',o,req,repeat('b',64))); if f is null or f not like '40001%' then raise exception 'FAIL: duplicate approval not refused (%)',f; end if;
  f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,false,%L,null,%L)',o,req,repeat('b',64),'changed my mind')); if f is null or f not like '40001%' then raise exception 'FAIL: conflicting rejection not refused (%)',f; end if;
  select * into r from password_recovery_requests where id=req; if r.status<>'APPROVED' or r.decided_by<>o then raise exception 'FAIL: refused decision altered the record'; end if;

  -- ---- tamper protection (writers of any kind)
  f:=pg_temp.fails(format('delete from password_recovery_requests where id=%L',req)); if f is null then raise exception 'FAIL: approval record deleted'; end if;
  f:=pg_temp.fails(format('update password_recovery_requests set profile_id=%L where id=%L',o,req)); if f is null then raise exception 'FAIL: identity of request changed'; end if;
  f:=pg_temp.fails(format('update password_recovery_requests set decided_by=%L where id=%L',e.id,req)); if f is null then raise exception 'FAIL: decider changed'; end if;
  f:=pg_temp.fails(format('update password_recovery_requests set status=%L where id=%L','PENDING',req)); if f is null then raise exception 'FAIL: approved request moved back to pending'; end if;

  -- ---- history, list, statistics
  allr:=bp_approval_center(o);
  select x->'history' into h from jsonb_array_elements(allr) x where x->>'id'=req::text; if h is null then raise exception 'FAIL: request missing from approval list'; end if;
  if not exists(select 1 from jsonb_array_elements(h) y where y->>'event'='Requested') or
     not exists(select 1 from jsonb_array_elements(h) y where y->>'event'='Approved' and y->>'comment'='ID checked in person' and y->>'by'=(select user_code from profiles where id=o) and y->>'at' is not null) then raise exception 'FAIL: history incomplete: %',h; end if;
  st:=bp_approval_stats(o);
  if (st->>'total')::int<>jsonb_array_length(allr) then raise exception 'FAIL: statistics total % <> list %',st->>'total',jsonb_array_length(allr); end if;
  if (st->>'pending')::int<>(select count(*) from jsonb_array_elements(allr) x where x->>'status'='PENDING') then raise exception 'FAIL: pending statistic wrong'; end if;
  if (st->>'decidedToday')::int<1 then raise exception 'FAIL: decidedToday not counted'; end if;

  -- ---- withdraw (reason required, original approval stays in history)
  f:=pg_temp.fails(format('select bp_withdraw_approval(%L,%L,%L)',o,req,'abc')); if f is null then raise exception 'FAIL: withdrawal without reason accepted'; end if;
  perform bp_withdraw_approval(o,req,'Wrong person asked');
  select * into r from password_recovery_requests where id=req;
  if r.status<>'REJECTED' or r.rejection_reason<>'Wrong person asked' or r.decision_note<>'approval withdrawn' then raise exception 'FAIL: withdrawal not recorded'; end if;
  if exists(select 1 from credential_tokens where request_id=req and used_at is null and revoked_at is null) then raise exception 'FAIL: code still valid after withdrawal'; end if;
  select x->'history' into h from jsonb_array_elements(bp_approval_center(o)) x where x->>'id'=req::text;
  if not exists(select 1 from jsonb_array_elements(h) y where y->>'event'='Approved') or not exists(select 1 from jsonb_array_elements(h) y where y->>'event'='Approval withdrawn' and y->>'reason'='Wrong person asked') then raise exception 'FAIL: history lost the approval or the withdrawal: %',h; end if;
  f:=pg_temp.fails(format('select bp_withdraw_approval(%L,%L,%L)',o,req,'second time')); if f is null or f not like '40001%' then raise exception 'FAIL: second withdrawal not refused (%)',f; end if;

  -- ---- reject path
  insert into password_recovery_requests(profile_id,user_code_entered,request_type) values(e.id,e.user_code,'FORGOT') returning id into req;
  perform bp_decide_approval(o,req,false,repeat('c',64),'seen on camera','Not the account holder');
  select * into r from password_recovery_requests where id=req;
  if r.status<>'REJECTED' or r.decided_by<>o or r.decided_at is null or r.rejection_reason<>'Not the account holder' or r.admin_comment<>'seen on camera' then raise exception 'FAIL: rejection not recorded correctly'; end if;
  if exists(select 1 from credential_tokens where request_id=req) then raise exception 'FAIL: rejection issued a code'; end if;

  -- ---- audit log: written for every decision, and cannot be changed or deleted
  select count(*) into n from account_audit where detail->>'request'=req::text and detail->>'step'='decision' and action='approval rejected' and actor=o; if n<>1 then raise exception 'FAIL: rejection audit entry missing'; end if;
  select count(*) into n from account_audit where action in('approval approved','approval withdrawn') and actor=o and detail->>'step' in('decision','withdrawn'); if n<2 then raise exception 'FAIL: approve/withdraw audit entries missing'; end if;
  f:=pg_temp.fails('update account_audit set action=''x'' where detail->>''step''=''decision'''); if f is null then raise exception 'FAIL: audit entry altered'; end if;
  f:=pg_temp.fails('delete from account_audit where detail->>''step''=''decision'''); if f is null then raise exception 'FAIL: audit entry deleted'; end if;

  -- ---- the Owner never decides an Admin request; an Admin may not decide their own
  if a is not null then
    update password_recovery_requests set status='EXPIRED' where profile_id=a and status in('PENDING','APPROVED');
    insert into password_recovery_requests(profile_id,user_code_entered,request_type) values(a,(select user_code from profiles where id=a),'FORGOT') returning id into reqa;
    f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,true,%L,null,null)',o,reqa,repeat('d',64))); if f is null then raise exception 'FAIL: owner decided an admin request'; end if;
    f:=pg_temp.fails(format('select bp_decide_approval(%L,%L,true,%L,null,null)',a,reqa,repeat('d',64))); if f is null then raise exception 'FAIL: admin decided own request'; end if;
  end if;

  -- ---- browsers (role authenticated) have read-only access to the table and no access to the functions
  begin set local role authenticated; update password_recovery_requests set admin_comment='x'; reset role; raise exception 'FAIL: authenticated role can update approvals';
  exception when others then reset role; if sqlerrm like 'FAIL%' then raise; end if; end;
  begin set local role authenticated; delete from password_recovery_requests; reset role; raise exception 'FAIL: authenticated role can delete approvals';
  exception when others then reset role; if sqlerrm like 'FAIL%' then raise; end if; end;
  begin set local role authenticated; perform bp_decide_approval(o,req,true,'h',null,null); reset role; raise exception 'FAIL: authenticated role can call bp_decide_approval';
  exception when others then reset role; if sqlerrm like 'FAIL%' then raise; end if; end;
  begin set local role anon; perform bp_approval_center(o); reset role; raise exception 'FAIL: anon can call bp_approval_center';
  exception when others then reset role; if sqlerrm like 'FAIL%' then raise; end if; end;
  raise notice 'ALL APPROVAL CENTER CHECKS PASSED';
end $$;
rollback;
