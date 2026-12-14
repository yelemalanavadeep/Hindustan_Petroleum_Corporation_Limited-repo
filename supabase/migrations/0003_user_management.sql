-- 0003_user_management.sql  -- run AFTER 0001_schema.sql and 0002_role_accounts.sql, in the Supabase SQL Editor.
-- Contains NO accounts, NO passwords, NO keys. Accounts are created by scripts/supabase-admin.mjs (service-role key, your own machine).
-- Safe to re-run. NOT executed against a live Supabase project by the author: run it in a staging project first.

-- ---------------------------------------------------------------- profiles: status model
alter table public.profiles add column if not exists status text not null default 'ACTIVE';
alter table public.profiles add column if not exists login_alias text;           -- internal sign-in alias (never changes, even when the User ID changes)
alter table public.profiles add column if not exists created_by uuid;
alter table public.profiles add column if not exists login_deleted_at timestamptz;
alter table public.profiles add column if not exists removed_at timestamptz;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
do $$ begin
  if not exists (select 1 from pg_constraint where conname='profiles_status_chk') then
    alter table public.profiles add constraint profiles_status_chk check (status in ('ACTIVE','DISABLED','LOGIN_DELETED','REMOVED'));
  end if;
end $$;
create unique index if not exists profiles_user_code_lower_uq on public.profiles (lower(user_code));
create unique index if not exists profiles_login_alias_uq on public.profiles (login_alias) where login_alias is not null;
create index if not exists profiles_status_idx on public.profiles (status);
create index if not exists profiles_role_idx on public.profiles (role);

-- Profiles are never physically deleted (transactions, corrections and audit point at them).
drop trigger if exists profiles_no_delete on public.profiles;
create trigger profiles_no_delete before delete on public.profiles for each row execute function public.block_mutation();

-- ---------------------------------------------------------------- employee profiles (ONE dashboard template; data differs per row)
create table if not exists public.employee_profiles(
  profile_id uuid primary key references public.profiles(id) on delete restrict,
  phone text, shift text not null default 'Morning', nozzle text,
  on_active_roster boolean not null default true,
  joined_at timestamptz not null default now());
create index if not exists employee_profiles_roster_idx on public.employee_profiles (on_active_roster);

-- ---------------------------------------------------------------- User ID history + account audit (append-only)
create table if not exists public.user_code_history(
  id bigserial primary key, profile_id uuid not null references public.profiles(id) on delete restrict,
  old_code text not null, new_code text not null, changed_by uuid, changed_at timestamptz not null default now());
create index if not exists user_code_history_profile_idx on public.user_code_history (profile_id);
create index if not exists user_code_history_old_idx on public.user_code_history (lower(old_code));

create table if not exists public.account_audit(
  id bigserial primary key, actor uuid, actor_code text, action text not null,
  target_profile uuid references public.profiles(id) on delete restrict, target_code text, detail jsonb,
  created_at timestamptz not null default now());
create index if not exists account_audit_created_idx on public.account_audit (created_at desc);
create index if not exists account_audit_target_idx on public.account_audit (target_profile);
drop trigger if exists account_audit_immutable on public.account_audit;
create trigger account_audit_immutable before update or delete on public.account_audit for each row execute function public.block_mutation();

-- ---------------------------------------------------------------- the single source of truth for "who is this caller"
-- NULL for: anonymous, disabled, login-deleted, removed, and anyone still holding a temporary password.
-- Every RLS policy and every write function goes through this, so a valid-but-old JWT is useless the moment the status changes.
create or replace function public.app_role() returns text language sql stable security definer set search_path=public as $$
  select role from public.profiles where id=auth.uid() and active and status='ACTIVE' and not must_change_password $$;

-- ---------------------------------------------------------------- RLS
alter table public.employee_profiles enable row level security;
alter table public.user_code_history enable row level security;
alter table public.account_audit enable row level security;

drop policy if exists p_self on public.profiles;
create policy p_self on public.profiles for select to authenticated
  using ((id=auth.uid() and status='ACTIVE') or app_role() in ('OWNER','MANAGER'));
drop policy if exists ep_read on public.employee_profiles;
create policy ep_read on public.employee_profiles for select to authenticated
  using (app_role() in ('OWNER','MANAGER') or (profile_id=auth.uid() and app_role() is not null));
drop policy if exists uch_read on public.user_code_history;
create policy uch_read on public.user_code_history for select to authenticated using (app_role()='OWNER');
drop policy if exists aa_read on public.account_audit;
create policy aa_read on public.account_audit for select to authenticated using (app_role()='OWNER');

-- tighten the 0001 policies: a disabled/removed user's own rows are no longer readable
drop policy if exists tx_read on public.transactions;
create policy tx_read on public.transactions for select to authenticated
  using (app_role() is not null and (employee_id=auth.uid() or app_role() in ('OWNER','MANAGER','ACCOUNTANT')));
drop policy if exists co_read on public.corrections;
create policy co_read on public.corrections for select to authenticated
  using (app_role() is not null and (requested_by=auth.uid() or app_role() in ('OWNER','MANAGER')));
drop policy if exists ft_read on public.fuel_types;
create policy ft_read on public.fuel_types for select to authenticated using (app_role() is not null);
drop policy if exists fr_read on public.fuel_rates;
create policy fr_read on public.fuel_rates for select to authenticated using (app_role() is not null);
-- no INSERT/UPDATE/DELETE policy and no table grants exist for clients: all writes go through the functions below.
revoke all on public.employee_profiles, public.user_code_history, public.account_audit from anon, authenticated;
grant select on public.employee_profiles, public.user_code_history, public.account_audit to authenticated;

-- ---------------------------------------------------------------- internal helpers (not callable by clients)
create or replace function public._bp_audit(p_action text,p_target uuid,p_detail jsonb default null) returns void
language plpgsql security definer set search_path=public as $$
begin
  insert into account_audit(actor,actor_code,action,target_profile,target_code,detail)
  values(auth.uid(),(select user_code from profiles where id=auth.uid()),p_action,p_target,(select user_code from profiles where id=p_target),p_detail);
end $$;

-- Ends every session of a user and (optionally) blocks sign-in at the Auth layer.
create or replace function public._bp_kill_login(p_profile uuid,p_block boolean,p_wipe_credential boolean default false) returns void
language plpgsql security definer set search_path=public,auth as $$
begin
  delete from auth.refresh_tokens where user_id=p_profile::text;
  delete from auth.sessions where user_id=p_profile;
  if p_block then update auth.users set banned_until='infinity' where id=p_profile; end if;
  if p_wipe_credential then update auth.users set encrypted_password='' where id=p_profile; end if;
end $$;
revoke all on function public._bp_audit(text,uuid,jsonb), public._bp_kill_login(uuid,boolean,boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- pre-login lookup (User ID -> internal alias). Reveals nothing secret.
create or replace function public.login_alias(p_code text) returns text language sql stable security definer set search_path=public as $$
  select coalesce(
    (select coalesce(login_alias, lower(user_code)||'@login.bharath-petroleum.invalid') from profiles where lower(user_code)=lower(coalesce(p_code,'')) and status='ACTIVE'),
    'x-'||md5(coalesce(p_code,''))||'@login.bharath-petroleum.invalid') $$;
revoke all on function public.login_alias(text) from public;
grant execute on function public.login_alias(text) to anon, authenticated;

-- ---------------------------------------------------------------- next employee ID (EMP001, EMP002, ... EMP1000 ...). Never reuses an ID.
create or replace function public.next_employee_code() returns text language plpgsql security definer set search_path=public as $$
declare m int;
begin
  perform pg_advisory_xact_lock(hashtext('bp_next_employee_code'));
  select coalesce(max(substring(c from 4)::int),0) into m from (
    select user_code c from profiles union select old_code from user_code_history union select new_code from user_code_history) x
  where upper(c) ~ '^EMP[0-9]+$';
  return 'EMP'||lpad((m+1)::text,3,'0');
end $$;
revoke all on function public.next_employee_code() from public, anon, authenticated;
grant execute on function public.next_employee_code() to service_role;

-- ---------------------------------------------------------------- SERVICE-ROLE ONLY: provisioning (called by scripts/supabase-admin.mjs after it creates the Auth user)
create or replace function public.bp_provision_profile(p_auth_id uuid,p_code text,p_name text,p_role text,p_alias text,p_actor uuid default null)
returns text language plpgsql security definer set search_path=public as $$
declare c text:=p_code;
begin
  if p_role not in ('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE') then raise exception 'Invalid role'; end if;
  if coalesce(trim(p_name),'')='' or length(p_name)>60 then raise exception 'Name required (max 60)'; end if;
  perform pg_advisory_xact_lock(hashtext('bp_next_employee_code'));
  if c is null then
    if p_role<>'EMPLOYEE' then raise exception 'User ID required for this role'; end if;
    c:=public.next_employee_code();
  end if;
  if c !~ '^[A-Za-z0-9_-]{4,20}$' then raise exception 'User ID must be 4-20 letters, digits, - or _'; end if;
  if exists(select 1 from profiles where lower(user_code)=lower(c))
     or exists(select 1 from user_code_history where lower(old_code)=lower(c) or lower(new_code)=lower(c)) then
    raise exception 'User ID already exists or was used before'; end if;
  insert into profiles(id,user_code,full_name,role,active,status,must_change_password,login_alias,created_by)
  values(p_auth_id,c,trim(p_name),p_role,true,'ACTIVE',true,p_alias,p_actor);
  if p_role='EMPLOYEE' then insert into employee_profiles(profile_id) values(p_auth_id); end if;
  insert into account_audit(actor,action,target_profile,target_code,detail) values(p_actor,'account created',p_auth_id,c,jsonb_build_object('role',p_role));
  return c;
end $$;

create or replace function public.bp_find_profile(p_code text) returns uuid language sql stable security definer set search_path=public as $$
  select id from profiles where lower(user_code)=lower(p_code) $$;

-- After the script sets a new temporary password through the Admin API: force change, end all sessions, restore a login-deleted account.
create or replace function public.bp_mark_password_reset(p_profile uuid,p_actor uuid default null) returns text
language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  select * into t from profiles where id=p_profile for update;
  if not found then raise exception 'Account not found'; end if;
  if t.status='REMOVED' then raise exception 'A removed account cannot be reset'; end if;
  update profiles set must_change_password=true, updated_at=now(),
    status=case when status='LOGIN_DELETED' then 'ACTIVE' else status end,
    active=case when status in ('LOGIN_DELETED','ACTIVE') then true else active end,
    login_deleted_at=null where id=p_profile;
  perform public._bp_kill_login(p_profile,false);
  if t.status in ('LOGIN_DELETED','ACTIVE') then update auth.users set banned_until=null where id=p_profile; end if;
  insert into account_audit(actor,action,target_profile,target_code,detail)
  values(p_actor,case when t.status='LOGIN_DELETED' then 'login restored with temporary password' else 'password reset (temporary password, change forced)' end,p_profile,t.user_code,null);
  return t.status;
end $$;
revoke all on function public.bp_provision_profile(uuid,text,text,text,text,uuid), public.bp_find_profile(text), public.bp_mark_password_reset(uuid,uuid) from public, anon, authenticated;
grant execute on function public.bp_provision_profile(uuid,text,text,text,text,uuid), public.bp_find_profile(text), public.bp_mark_password_reset(uuid,uuid) to service_role;

-- ---------------------------------------------------------------- OWNER-ONLY (callable from the Owner's signed-in session; every function re-checks app_role())
create or replace function public._bp_owner_target(p_profile uuid,out t public.profiles) language plpgsql security definer set search_path=public as $$
begin
  if app_role() is distinct from 'OWNER' then raise exception 'Only the owner can do this'; end if;
  select * into t from profiles where id=p_profile for update;
  if not found then raise exception 'Account not found'; end if;
  if t.id=auth.uid() then raise exception 'You cannot do this to your own account'; end if;
end $$;
revoke all on function public._bp_owner_target(uuid) from public, anon, authenticated;

create or replace function public.owner_set_status(p_profile uuid,p_status text) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  if p_status not in ('ACTIVE','DISABLED') then raise exception 'Status must be ACTIVE or DISABLED'; end if;
  t:=public._bp_owner_target(p_profile);
  if t.status in ('LOGIN_DELETED','REMOVED') then raise exception 'This account has been deleted'; end if;
  update profiles set status=p_status,active=(p_status='ACTIVE'),updated_at=now() where id=p_profile;
  if p_status='DISABLED' then perform public._bp_kill_login(p_profile,true); else update auth.users set banned_until=null where id=p_profile; end if;
  perform public._bp_audit(case when p_status='DISABLED' then 'account disabled' else 'account enabled' end,p_profile);
end $$;

create or replace function public.owner_revoke_sessions(p_profile uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin t:=public._bp_owner_target(p_profile); perform public._bp_kill_login(p_profile,false); perform public._bp_audit('sessions revoked',p_profile); end $$;

create or replace function public.owner_change_user_code(p_profile uuid,p_new text) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  if p_new is null or p_new !~ '^[A-Za-z0-9_-]{4,20}$' then raise exception 'New User ID must be 4-20 letters, digits, - or _'; end if;
  t:=public._bp_owner_target(p_profile);
  if t.status='REMOVED' then raise exception 'A removed account cannot be renamed'; end if;
  if lower(t.user_code)=lower(p_new) then raise exception 'The new User ID is the same as the current one'; end if;
  if exists(select 1 from profiles where lower(user_code)=lower(p_new))
     or exists(select 1 from user_code_history where lower(old_code)=lower(p_new) or lower(new_code)=lower(p_new)) then
    raise exception 'That User ID already exists or was used before'; end if;
  insert into user_code_history(profile_id,old_code,new_code,changed_by) values(p_profile,t.user_code,p_new,auth.uid());
  update profiles set user_code=p_new,updated_at=now() where id=p_profile;   -- uuid id, so transactions/attendance/history keep pointing at the same person
  perform public._bp_kill_login(p_profile,false);
  perform public._bp_audit('user id changed',p_profile,jsonb_build_object('old',t.user_code,'new',p_new));
end $$;

-- DELETE OPTION 1: user ID & password only. Profile, roster entry and all records stay.
create or replace function public.owner_delete_login(p_profile uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  t:=public._bp_owner_target(p_profile);
  if t.role='OWNER' then raise exception 'The owner account cannot be deleted'; end if;
  if t.status in ('LOGIN_DELETED','REMOVED') then raise exception 'Already deleted'; end if;
  update profiles set status='LOGIN_DELETED',active=false,login_deleted_at=now(),updated_at=now() where id=p_profile;
  perform public._bp_kill_login(p_profile,true,true);
  perform public._bp_audit('DELETE OPTION 1: user id & password (login removed, profile and records kept)',p_profile);
end $$;

-- DELETE OPTION 2: user ID, password AND dashboard access. Leaves active listings; history, transactions and audit stay.
create or replace function public.owner_delete_access(p_profile uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare t profiles;
begin
  t:=public._bp_owner_target(p_profile);
  if t.role='OWNER' then raise exception 'The owner account cannot be deleted'; end if;
  if t.status='REMOVED' then raise exception 'Already removed'; end if;
  update profiles set status='REMOVED',active=false,removed_at=now(),updated_at=now() where id=p_profile;
  update employee_profiles set on_active_roster=false where profile_id=p_profile;
  perform public._bp_kill_login(p_profile,true,true);
  perform public._bp_audit('DELETE OPTION 2: user id, password & dashboard access (removed from active listings, records kept)',p_profile);
end $$;
revoke all on function public.owner_set_status(uuid,text), public.owner_revoke_sessions(uuid), public.owner_change_user_code(uuid,text), public.owner_delete_login(uuid), public.owner_delete_access(uuid) from public, anon;
grant execute on function public.owner_set_status(uuid,text), public.owner_revoke_sessions(uuid), public.owner_change_user_code(uuid,text), public.owner_delete_login(uuid), public.owner_delete_access(uuid) to authenticated;

-- A user who just changed their own password (supabase.auth.updateUser) clears the force-change flag. Replaces the 0002 version (it must keep working while app_role() is NULL).
create or replace function public.complete_password_change() returns void language sql security definer set search_path=public as $$
  update profiles set must_change_password=false,updated_at=now() where id=auth.uid() and status='ACTIVE' $$;
revoke all on function public.complete_password_change() from public, anon;
grant execute on function public.complete_password_change() to authenticated;
