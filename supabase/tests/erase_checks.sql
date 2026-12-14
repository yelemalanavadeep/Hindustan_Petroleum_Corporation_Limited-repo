-- Run in STAGING after 0013 (SQL editor). Needs an active OWNER and some data. Everything is rolled back at the end.
begin;
do $$ declare o uuid; m uuid; x jsonb; j uuid; n bigint;
begin
  select id into o from profiles where role='OWNER' and bp_is_live(id) limit 1;
  if o is null then raise exception 'No active owner'; end if;
  for m in select id from profiles where role<>'OWNER' loop
    if bp_can_erase(m) and not exists(select 1 from data_erase_admins where profile_id=m) then raise exception 'FAIL: unauthorized account allowed'; end if;
  end loop;
  x:=bp_erase_export(o); j:=bp_erase_begin(o,x->>'fingerprint',x->'counts');
  begin perform bp_erase_execute(o,j,'ERASE ALL DATA'); raise exception 'FAIL: erased before download'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform bp_erase_downloaded(o,j,'test');
  begin perform bp_erase_execute(o,j,'erase'); raise exception 'FAIL: wrong phrase accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform bp_erase_execute(o,j,'ERASE ALL DATA');
  select count(*) into n from transactions; if n<>0 then raise exception 'FAIL: transactions remain'; end if;
  perform bp_erase_execute(o,j,'ERASE ALL DATA');   -- repeat is harmless
  select count(*) into n from audit_log; if n<>1 then raise exception 'FAIL: repeat erased again'; end if;
  raise notice 'ALL ERASE CHECKS PASSED';
end $$;
rollback;
