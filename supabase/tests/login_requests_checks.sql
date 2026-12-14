-- Run in STAGING after 0014. Needs an active OWNER and active EMPLOYEE, MANAGER and ACCOUNTANT accounts. Everything is rolled back.
begin;
do $$ declare o uuid; p profiles; roles text[]:=array['EMPLOYEE','MANAGER','ACCOUNTANT']; x text; req uuid; res jsonb; proof text; typ text; n int; good boolean;
begin
  select id into o from profiles where role='OWNER' and bp_is_live(id) limit 1; if o is null then raise exception 'No active owner'; end if;
  foreach x in array roles loop
    select * into p from profiles where role=x and bp_is_live(id) limit 1; if p.id is null then raise exception 'No active %',x; end if;
    proof:=case when length(regexp_replace(coalesce(p.phone,''),'\D','','g'))>=6 then p.phone else p.full_name end;
    foreach typ in array array['FORGOT','SETUP','RECOVERY_CODE'] loop
      update password_recovery_requests set status='EXPIRED' where profile_id=p.id and status in('PENDING','APPROVED');
      perform bp_request_login_help(p.user_code,'wrong proof',typ,'t');
      select count(*) into n from password_recovery_requests where profile_id=p.id and status='PENDING'; if n<>0 then raise exception 'FAIL: unverified request accepted'; end if;
      perform bp_request_login_help(p.user_code,proof,typ,'t'); perform bp_request_login_help(p.user_code,proof,typ,'t');
      select count(*) into n from password_recovery_requests where profile_id=p.id and status='PENDING'; if n<>1 then raise exception 'FAIL: expected one request, got %',n; end if;
      select id into req from password_recovery_requests where profile_id=p.id and status='PENDING';
      if bp_can_decide_recovery(p.id,p.id) then raise exception 'FAIL: self approval'; end if;
      res:=bp_decide_login_request(o,req,true,'hash-'||x||typ);
      select ok into good from bp_redeem_login_code(p.user_code,'wrong'); if good then raise exception 'FAIL: wrong code accepted'; end if;
      select ok into good from bp_redeem_login_code(p.user_code,'hash-'||x||typ); if not good then raise exception 'FAIL: right code refused'; end if;
      select ok into good from bp_redeem_login_code(p.user_code,'hash-'||x||typ); if good then raise exception 'FAIL: code reused'; end if;
      perform bp_finish_credential(p.id,res->>'purpose');
      select count(*) into n from password_recovery_requests where id=req and status='COMPLETED'; if n<>1 then raise exception 'FAIL: not completed'; end if;
    end loop;
  end loop;
  -- the owner's own request is not visible to or decidable by the owner (a platform admin handles it)
  if bp_can_decide_recovery(o,o) then raise exception 'FAIL: owner self approval'; end if;
  raise notice 'ALL LOGIN REQUEST CHECKS PASSED';
end $$;
rollback;
