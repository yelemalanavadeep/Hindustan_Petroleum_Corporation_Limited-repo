-- 0006_seed_reference.sql : reference data only (fuel types, default nozzles, default settings). NO rates (none is active until the Owner sets one), NO accounts, NO passwords.
insert into public.fuel_types(code,name) values('Petrol','Petrol'),('Diesel','Diesel') on conflict do nothing;
insert into public.nozzles(id,dispenser,fuel_code) values('P01','PUMP01','Petrol'),('P02','PUMP01','Petrol'),('D01','PUMP02','Diesel'),('D02','PUMP02','Diesel') on conflict do nothing;
insert into public.app_settings(key,value) values
 ('business','{"name":"BHARATH PETROLEUM","owner":"PRATHAP YELIMELA","phone":"","address":"","lowStock":2500}'),
 ('notify','{"stock":true,"mismatch":true,"corrections":true}'),
 ('pageSize','25'),
 ('shiftTimes','{"Morning":"06:00-14:00","Afternoon":"14:00-22:00","Night":"22:00-06:00"}'),
 ('vehicles','["Bike","Scooter","Car","SUV","Auto Rickshaw","Van","Lorry / Truck","Bus","Tractor","Other"]'),
 ('payments','["Cash","UPI","Card","Authorized Credit"]') on conflict do nothing;
-- Admin can withdraw an approved-but-unused recovery approval (audited)
create or replace function public.bp_cancel_recovery(p_actor uuid,p_request uuid) returns void language plpgsql security definer set search_path=public as $$
declare r password_recovery_requests;
begin
  perform bp_require(p_actor,'platform.recovery');
  select * into r from password_recovery_requests where id=p_request for update;
  if not found or r.status not in('PENDING','APPROVED') then raise exception 'Request is not open'; end if;
  update password_recovery_requests set status='REJECTED',decided_by=p_actor,decided_at=now(),decision_note='cancelled by administrator' where id=p_request;
  update credential_tokens set revoked_at=now() where request_id=p_request and used_at is null and revoked_at is null;
  perform bp_account_audit(p_actor,'recovery request cancelled',r.profile_id);
  perform bp_log_event('recovery_cancelled','warn',r.profile_id,null,p_actor,null);
end $$;
revoke all on function public.bp_cancel_recovery(uuid,uuid) from public,anon,authenticated; grant execute on function public.bp_cancel_recovery(uuid,uuid) to service_role;
-- MFA recovery code helpers (service_role only)
create or replace function public.bp_store_mfa_codes(p_actor uuid,p_hashes text[]) returns void language plpgsql security definer set search_path=public as $$
declare h text;
begin
  delete from admin_mfa_recovery_codes where profile_id=p_actor and used_at is null;
  foreach h in array p_hashes loop insert into admin_mfa_recovery_codes(profile_id,code_hash) values(p_actor,h); end loop;
  perform bp_account_audit(p_actor,'MFA recovery codes regenerated',p_actor); perform bp_log_event('mfa_codes_generated','warn',p_actor,null,p_actor,null);
end $$;
create or replace function public.bp_use_mfa_code(p_profile uuid,p_hash text) returns boolean language plpgsql security definer set search_path=public as $$
declare n int;
begin update admin_mfa_recovery_codes set used_at=now() where profile_id=p_profile and code_hash=p_hash and used_at is null; get diagnostics n=row_count; return n=1; end $$;
create or replace function public.bp_mfa_codes_left(p_profile uuid) returns int language sql stable security definer set search_path=public as $$ select count(*)::int from admin_mfa_recovery_codes where profile_id=p_profile and used_at is null $$;
revoke all on function public.bp_store_mfa_codes(uuid,text[]),public.bp_use_mfa_code(uuid,text),public.bp_mfa_codes_left(uuid) from public,anon,authenticated;
grant execute on function public.bp_store_mfa_codes(uuid,text[]),public.bp_use_mfa_code(uuid,text),public.bp_mfa_codes_left(uuid) to service_role;
