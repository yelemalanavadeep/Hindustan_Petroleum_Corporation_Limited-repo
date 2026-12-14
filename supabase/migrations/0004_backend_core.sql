-- 0004_backend_core.sql : Part 2 backend. Run AFTER 0001-0003. Idempotent where practical. Contains NO accounts, passwords or keys.
-- Design: browser READS through RLS (+Realtime). Every WRITE goes browser -> Edge Function -> bp_* SQL function (service_role only, takes the verified actor id).
-- Timezone for business days/attendance is fixed server-side (Asia/Kolkata) so devices cannot skew dates.

-- ============================================================ 1. roles / status
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN'));
alter table public.profiles drop constraint if exists profiles_status_chk;
alter table public.profiles add constraint profiles_status_chk check (status in ('PENDING_SETUP','ACTIVE','DISABLED','LOGIN_DELETED','REMOVED'));
alter table public.profiles add column if not exists last_login_at timestamptz;
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists mfa_required boolean not null default false;
create or replace function public.bp_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function public.bp_hhmm() returns text language sql stable as $$ select to_char(now() at time zone 'Asia/Kolkata','HH24:MI') $$;

-- ============================================================ 2. permissions
create table if not exists public.permissions(key text primary key, label text not null, locked boolean not null default false);
create table if not exists public.role_permissions(role text not null check (role in ('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE','ADMIN')), permission text not null references public.permissions(key) on delete cascade,
  granted_by uuid, granted_at timestamptz not null default now(), primary key(role,permission));
create table if not exists public.user_permission_overrides(profile_id uuid not null references public.profiles(id) on delete restrict, permission text not null references public.permissions(key) on delete cascade,
  allow boolean not null, set_by uuid, set_at timestamptz not null default now(), primary key(profile_id,permission));
-- locked = never editable from any UI (owner-only money/settings, platform administration)
insert into public.permissions(key,label,locked) values
 ('tx.create','Record fuel sale',false),('tx.read_all','Read all transactions',false),('tx.read_own','Read own transactions',false),
 ('attendance.clock','Clock in/out and breaks',false),('attendance.read_all','Read all attendance',false),('attendance.read_own','Read own attendance',false),
 ('attendance.mark','Mark leave/absent',false),('attendance.review','Review attendance corrections',false),('attendance.request','Request attendance correction',false),
 ('stock.read','View stock',false),('stock.delivery','Record fuel delivery',false),('stock.dip','Record tank dip',false),
 ('nozzle.reading','Record nozzle reading',false),('shift.close','Close own shift',false),('shift.assign','Assign shift/nozzle',false),
 ('recon.read_all','Read all shift reconciliations',false),('recon.review','Review shift reconciliation',false),
 ('correction.request','Request transaction correction',false),('correction.review','Review transaction corrections',false),
 ('expense.read','Read expenses',false),('expense.add','Add expense',false),('expense.edit','Edit expense',false),
 ('audit.read_all','Read business audit log',false),('staff.read','Read staff list',false),
 ('rate.change','Change fuel rates',true),('settings.manage','Change business settings',true),
 ('accounts.manage_staff','Manage staff accounts (employee/manager/accountant only)',true),
 ('platform.accounts','Platform: manage all accounts',true),('platform.permissions','Platform: manage roles and permissions',true),
 ('platform.recovery','Platform: approve password recovery',true),('platform.security','Platform: view security logs and sessions',true)
on conflict(key) do update set label=excluded.label, locked=excluded.locked;
insert into public.role_permissions(role,permission)
select r,p from (values
 ('EMPLOYEE','tx.create'),('EMPLOYEE','tx.read_own'),('EMPLOYEE','attendance.clock'),('EMPLOYEE','attendance.read_own'),('EMPLOYEE','attendance.request'),('EMPLOYEE','shift.close'),('EMPLOYEE','correction.request'),
 ('MANAGER','tx.read_all'),('MANAGER','attendance.read_all'),('MANAGER','attendance.mark'),('MANAGER','attendance.review'),('MANAGER','stock.read'),('MANAGER','stock.delivery'),('MANAGER','stock.dip'),('MANAGER','nozzle.reading'),('MANAGER','shift.assign'),('MANAGER','recon.read_all'),('MANAGER','recon.review'),('MANAGER','correction.review'),('MANAGER','expense.read'),('MANAGER','expense.add'),('MANAGER','audit.read_all'),('MANAGER','staff.read'),
 ('ACCOUNTANT','tx.read_all'),('ACCOUNTANT','stock.read'),('ACCOUNTANT','recon.read_all'),('ACCOUNTANT','expense.read'),('ACCOUNTANT','expense.add'),('ACCOUNTANT','expense.edit'),('ACCOUNTANT','audit.read_all'),
 ('OWNER','tx.read_all'),('OWNER','attendance.read_all'),('OWNER','attendance.mark'),('OWNER','attendance.review'),('OWNER','stock.read'),('OWNER','stock.delivery'),('OWNER','stock.dip'),('OWNER','nozzle.reading'),('OWNER','shift.assign'),('OWNER','recon.read_all'),('OWNER','recon.review'),('OWNER','correction.review'),('OWNER','expense.read'),('OWNER','expense.add'),('OWNER','expense.edit'),('OWNER','audit.read_all'),('OWNER','staff.read'),('OWNER','rate.change'),('OWNER','settings.manage'),('OWNER','accounts.manage_staff'),
 ('ADMIN','platform.accounts'),('ADMIN','platform.permissions'),('ADMIN','platform.recovery'),('ADMIN','platform.security')
) v(r,p) on conflict do nothing;

-- Live status of a profile id (used by RLS and by every bp_* function)
create or replace function public.bp_is_live(p_id uuid) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from profiles where id=p_id and active and status='ACTIVE' and not must_change_password) $$;
create or replace function public.bp_has_perm(p_id uuid,p_key text) returns boolean language sql stable security definer set search_path=public as $$
  select bp_is_live(p_id) and coalesce(
    (select allow from user_permission_overrides o join permissions pm on pm.key=o.permission where o.profile_id=p_id and o.permission=p_key and not pm.locked),
    exists(select 1 from profiles p join role_permissions rp on rp.role=p.role where p.id=p_id and rp.permission=p_key), false) $$;
create or replace function public.is_live() returns boolean language sql stable security definer set search_path=public as $$ select bp_is_live(auth.uid()) $$;
revoke all on function public.is_live() from public,anon; grant execute on function public.is_live() to authenticated;
create or replace function public.has_permission(p_key text) returns boolean language sql stable security definer set search_path=public as $$ select bp_has_perm(auth.uid(),p_key) $$;
create or replace function public.bp_require(p_id uuid,p_key text) returns void language plpgsql stable security definer set search_path=public as $$
begin if not bp_has_perm(p_id,p_key) then raise exception 'Permission denied: %',p_key using errcode='42501'; end if; end $$;
create or replace function public.bp_is_aal2() returns boolean language sql stable as $$ select coalesce(auth.jwt()->>'aal','aal1')='aal2' $$;
-- effective permissions of the caller (used by the UI to show/hide; the server re-checks anyway)
create or replace function public.my_permissions() returns text[] language sql stable security definer set search_path=public as $$
  select coalesce(array_agg(key order by key),'{}') from permissions where bp_has_perm(auth.uid(),key) $$;
revoke all on function public.bp_is_live(uuid),public.bp_has_perm(uuid,text),public.bp_require(uuid,text) from public,anon,authenticated;
grant execute on function public.bp_is_live(uuid),public.bp_has_perm(uuid,text),public.bp_require(uuid,text) to service_role;
revoke all on function public.has_permission(text),public.my_permissions() from public,anon;
grant execute on function public.has_permission(text),public.my_permissions() to authenticated;

-- ============================================================ 3. security tables
create table if not exists public.security_events(id bigserial primary key, event text not null, severity text not null default 'info' check(severity in('info','warn','critical')),
  profile_id uuid references public.profiles(id) on delete restrict, user_code text, actor uuid, ip_hash text, detail jsonb, created_at timestamptz not null default now());
create index if not exists security_events_created_idx on public.security_events(created_at desc);
create index if not exists security_events_event_idx on public.security_events(event,created_at desc);
create table if not exists public.auth_attempts(id bigserial primary key, kind text not null, subject text not null, ip_hash text, success boolean not null default false, created_at timestamptz not null default now());
create index if not exists auth_attempts_lookup_idx on public.auth_attempts(kind,subject,created_at desc);
create index if not exists auth_attempts_ip_idx on public.auth_attempts(kind,ip_hash,created_at desc);
-- one table for first-time setup codes AND approved recovery codes. Only the SHA-256 of the token is stored.
create table if not exists public.credential_tokens(id uuid primary key default gen_random_uuid(), profile_id uuid not null references public.profiles(id) on delete restrict,
  purpose text not null check(purpose in('SETUP','RECOVERY')), token_hash text not null unique, expires_at timestamptz not null, used_at timestamptz, revoked_at timestamptz,
  failed_attempts int not null default 0, issued_by uuid, request_id uuid, created_at timestamptz not null default now());
create index if not exists credential_tokens_profile_idx on public.credential_tokens(profile_id,purpose);
create table if not exists public.password_recovery_requests(id uuid primary key default gen_random_uuid(), profile_id uuid references public.profiles(id) on delete restrict, user_code_entered text not null,
  status text not null default 'PENDING' check(status in('PENDING','APPROVED','REJECTED','COMPLETED','EXPIRED')), ip_hash text, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text, completed_at timestamptz);
create index if not exists recovery_status_idx on public.password_recovery_requests(status,requested_at desc);
create unique index if not exists recovery_one_open_idx on public.password_recovery_requests(profile_id) where status in('PENDING','APPROVED') and profile_id is not null;
create table if not exists public.admin_mfa_recovery_codes(id bigserial primary key, profile_id uuid not null references public.profiles(id) on delete restrict, code_hash text not null unique, used_at timestamptz, created_at timestamptz not null default now());
create index if not exists admin_mfa_codes_profile_idx on public.admin_mfa_recovery_codes(profile_id);
-- Security/audit logs are append-only for EVERYONE (service_role included, via trigger)
drop trigger if exists security_events_immutable on public.security_events; create trigger security_events_immutable before update or delete on public.security_events for each row execute function public.block_mutation();
drop trigger if exists account_audit_immutable on public.account_audit; create trigger account_audit_immutable before update or delete on public.account_audit for each row execute function public.block_mutation();

-- ============================================================ 4. business tables (reuse 0001: fuel_types, fuel_rates, transactions, corrections, audit_log)
alter table public.fuel_types add column if not exists opening_litres numeric(14,3) not null default 0 check(opening_litres>=0);
alter table public.fuel_types add column if not exists created_at timestamptz not null default now();
alter table public.transactions add column if not exists vehicle_type text;
alter table public.transactions add column if not exists registration text;
alter table public.transactions add column if not exists notes text;
alter table public.audit_log add column if not exists user_code text;
alter table public.corrections add column if not exists note text;
alter table public.fuel_rates add column if not exists prev_rate numeric(10,2);
create table if not exists public.nozzles(id text primary key check(id ~ '^[A-Za-z0-9_-]{1,20}$'), dispenser text not null, fuel_code text not null references public.fuel_types(code), active boolean not null default true, created_at timestamptz not null default now());
create table if not exists public.app_settings(key text primary key, value jsonb not null, updated_by uuid, updated_at timestamptz not null default now());
create table if not exists public.attendance(id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.profiles(id) on delete restrict, work_date date not null,
  clock_in text, clock_out text, status text check(status in('Leave','Absent')), marked_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(employee_id,work_date));
create index if not exists attendance_date_idx on public.attendance(work_date desc);
create table if not exists public.attendance_breaks(id bigserial primary key, attendance_id uuid not null references public.attendance(id) on delete restrict, started text not null, ended text, created_at timestamptz not null default now());
create index if not exists attendance_breaks_att_idx on public.attendance_breaks(attendance_id);
create table if not exists public.attendance_corrections(id bigserial primary key, employee_id uuid not null references public.profiles(id) on delete restrict, work_date date not null, clock_in text not null, clock_out text, reason text not null,
  status text not null default 'Pending' check(status in('Pending','Approved','Rejected')), reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz not null default now());
create table if not exists public.shift_history(id bigserial primary key, employee_id uuid not null references public.profiles(id) on delete restrict, from_shift text, to_shift text not null, nozzle text, assigned_by uuid, created_at timestamptz not null default now());
create table if not exists public.fuel_deliveries(id bigserial primary key, fuel_code text not null references public.fuel_types(code), supplier text not null, ref text, quantity numeric(14,3) not null check(quantity>0), price numeric(14,2) not null default 0 check(price>=0), invoice text, notes text, created_by uuid not null, created_at timestamptz not null default now());
create table if not exists public.tank_dips(id bigserial primary key, fuel_code text not null references public.fuel_types(code), expected numeric(14,3) not null, actual numeric(14,3) not null check(actual>=0), created_by uuid not null, created_at timestamptz not null default now());
create table if not exists public.nozzle_readings(id bigserial primary key, nozzle_id text not null references public.nozzles(id), read_date date not null, shift text not null, employee_code text, opening numeric(14,3) not null check(opening>=0), closing numeric(14,3) not null, litres numeric(14,3) not null, created_by uuid not null, created_at timestamptz not null default now(), check(closing>=opening));
create table if not exists public.shift_reconciliations(id bigserial primary key, employee_id uuid not null references public.profiles(id) on delete restrict, shift_date date not null, expected jsonb not null, actual jsonb not null, diff numeric(14,2) not null,
  status text not null default 'Pending' check(status in('Pending','Approved','Rejected')), notes text, review_note text, reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz not null default now(), unique(employee_id,shift_date));
create table if not exists public.expenses(id bigserial primary key, title text not null, category text not null, amount numeric(14,2) not null check(amount>0), expense_date date not null, payment text, description text, receipt_name text, receipt_data text check(receipt_data is null or length(receipt_data)<=450000), created_by uuid not null, updated_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists expenses_date_idx on public.expenses(expense_date desc);
create index if not exists transactions_nozzle_idx on public.transactions(nozzle_id,created_at desc);
create index if not exists corrections_tx_idx on public.corrections(transaction_id);
create index if not exists audit_log_created_idx on public.audit_log(created_at desc);
-- financial/audit append-only: deliveries, dips, nozzle readings, shift history are never edited
do $$ declare t text; begin foreach t in array array['fuel_deliveries','tank_dips','nozzle_readings','shift_history','fuel_rates'] loop
  execute format('drop trigger if exists %I_immutable on public.%I',t,t);
  execute format('create trigger %I_immutable before update or delete on public.%I for each row execute function public.block_mutation()',t,t); end loop; end $$;

-- ============================================================ 5. RLS (reads only; clients have NO write grants)
do $$ declare t text; begin foreach t in array array['permissions','role_permissions','user_permission_overrides','security_events','auth_attempts','credential_tokens','password_recovery_requests','admin_mfa_recovery_codes',
 'nozzles','app_settings','attendance','attendance_breaks','attendance_corrections','shift_history','fuel_deliveries','tank_dips','nozzle_readings','shift_reconciliations','expenses'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon, authenticated',t); end loop; end $$;
revoke all on public.profiles,public.fuel_types,public.fuel_rates,public.transactions,public.corrections,public.audit_log from anon,authenticated;
grant select on public.profiles,public.fuel_types,public.fuel_rates,public.transactions,public.corrections,public.audit_log,public.permissions,public.role_permissions,public.user_permission_overrides,
 public.nozzles,public.app_settings,public.attendance,public.attendance_breaks,public.attendance_corrections,public.shift_history,public.fuel_deliveries,public.tank_dips,public.nozzle_readings,
 public.shift_reconciliations,public.expenses,public.security_events,public.password_recovery_requests to authenticated;
-- profiles: never expose login_alias to clients
revoke select on public.profiles from authenticated;
grant select(id,user_code,full_name,role,active,status,created_at,updated_at,last_login_at,phone,mfa_required,must_change_password) on public.profiles to authenticated;
drop policy if exists p_self on public.profiles;
drop policy if exists p_self on public.profiles;
create policy p_self on public.profiles for select to authenticated using (
  (id=auth.uid() and status in('ACTIVE','PENDING_SETUP')) or (is_live() and (has_permission('platform.accounts') or ((has_permission('staff.read') or has_permission('accounts.manage_staff')) and role<>'ADMIN'))));
drop policy if exists ep_read on public.employee_profiles;
drop policy if exists ep_read on public.employee_profiles;
create policy ep_read on public.employee_profiles for select to authenticated using (profile_id=auth.uid() or has_permission('staff.read') or has_permission('platform.accounts') or has_permission('accounts.manage_staff'));
grant select on public.employee_profiles to authenticated;
-- every policy below: live account only (bp_is_live inside has_permission), so deactivation bites even with an unexpired JWT
drop policy if exists perm_read on public.permissions;
create policy perm_read on public.permissions for select to authenticated using (is_live());
drop policy if exists rp_read on public.role_permissions;
create policy rp_read on public.role_permissions for select to authenticated using (has_permission('platform.permissions'));
drop policy if exists upo_read on public.user_permission_overrides;
create policy upo_read on public.user_permission_overrides for select to authenticated using (profile_id=auth.uid() or has_permission('platform.permissions'));
drop policy if exists ft_read on public.fuel_types; create policy ft_read on public.fuel_types for select to authenticated using (is_live());
drop policy if exists fr_read on public.fuel_rates; create policy fr_read on public.fuel_rates for select to authenticated using (is_live());
drop policy if exists nz_read on public.nozzles;
create policy nz_read on public.nozzles for select to authenticated using (is_live());
drop policy if exists as_read on public.app_settings;
create policy as_read on public.app_settings for select to authenticated using (is_live());
drop policy if exists tx_read on public.transactions;
drop policy if exists tx_read on public.transactions;
create policy tx_read on public.transactions for select to authenticated using ((employee_id=auth.uid() and has_permission('tx.read_own')) or has_permission('tx.read_all'));
drop policy if exists co_read on public.corrections;
drop policy if exists co_read on public.corrections;
create policy co_read on public.corrections for select to authenticated using ((requested_by=auth.uid() and has_permission('correction.request')) or has_permission('correction.review'));
drop policy if exists au_read on public.audit_log;
drop policy if exists au_read on public.audit_log;
create policy au_read on public.audit_log for select to authenticated using ((user_id=auth.uid() and is_live()) or has_permission('audit.read_all'));
drop policy if exists att_read on public.attendance;
create policy att_read on public.attendance for select to authenticated using ((employee_id=auth.uid() and has_permission('attendance.read_own')) or has_permission('attendance.read_all'));
drop policy if exists atb_read on public.attendance_breaks;
create policy atb_read on public.attendance_breaks for select to authenticated using (exists(select 1 from attendance a where a.id=attendance_id and ((a.employee_id=auth.uid() and has_permission('attendance.read_own')) or has_permission('attendance.read_all'))));
drop policy if exists atc_read on public.attendance_corrections;
create policy atc_read on public.attendance_corrections for select to authenticated using ((employee_id=auth.uid() and has_permission('attendance.request')) or has_permission('attendance.review'));
drop policy if exists sh_read on public.shift_history;
create policy sh_read on public.shift_history for select to authenticated using ((employee_id=auth.uid() and is_live()) or has_permission('shift.assign'));
drop policy if exists fd_read on public.fuel_deliveries;
create policy fd_read on public.fuel_deliveries for select to authenticated using (has_permission('stock.read'));
drop policy if exists td_read on public.tank_dips;
create policy td_read on public.tank_dips for select to authenticated using (has_permission('stock.read'));
drop policy if exists nr_read on public.nozzle_readings;
create policy nr_read on public.nozzle_readings for select to authenticated using (has_permission('nozzle.reading'));
drop policy if exists sr_read on public.shift_reconciliations;
create policy sr_read on public.shift_reconciliations for select to authenticated using ((employee_id=auth.uid() and has_permission('shift.close')) or has_permission('recon.read_all'));
drop policy if exists ex_read on public.expenses;
create policy ex_read on public.expenses for select to authenticated using (has_permission('expense.read'));
-- Security data: platform security permission AND an MFA-verified (aal2) session. RESTRICTIVE so it cannot be OR-ed away.
drop policy if exists se_read on public.security_events;
create policy se_read on public.security_events for select to authenticated using (has_permission('platform.security'));
drop policy if exists se_aal2 on public.security_events;
create policy se_aal2 on public.security_events as restrictive for select to authenticated using (bp_is_aal2());
drop policy if exists rr_read on public.password_recovery_requests;
create policy rr_read on public.password_recovery_requests for select to authenticated using (has_permission('platform.recovery'));
drop policy if exists rr_aal2 on public.password_recovery_requests;
create policy rr_aal2 on public.password_recovery_requests as restrictive for select to authenticated using (bp_is_aal2());
drop policy if exists aa_read on public.account_audit;
drop policy if exists aa_read on public.account_audit;
create policy aa_read on public.account_audit for select to authenticated using (has_permission('platform.accounts') or has_permission('accounts.manage_staff'));
drop policy if exists aa_aal2 on public.account_audit;
create policy aa_aal2 on public.account_audit as restrictive for select to authenticated using (bp_is_aal2() or not has_permission('platform.accounts'));
drop policy if exists uch_read on public.user_code_history;
drop policy if exists uch_read on public.user_code_history;
create policy uch_read on public.user_code_history for select to authenticated using (has_permission('platform.accounts') or has_permission('accounts.manage_staff'));
-- Admin-only tables have RLS on and NO policy for clients: auth_attempts, credential_tokens, admin_mfa_recovery_codes (service_role only).
-- Platform admins must hold aal2 for every ADMIN-role read of profiles too:
drop policy if exists p_admin_aal2 on public.profiles;
create policy p_admin_aal2 on public.profiles as restrictive for select to authenticated using (bp_is_aal2() or not has_permission('platform.accounts') or id=auth.uid() or has_permission('staff.read'));

-- Close the 0003 holes: no public alias lookup, no client-callable owner_* functions (replaced by Edge Functions).
drop function if exists public.login_alias(text);
revoke all on function public.owner_set_status(uuid,text),public.owner_revoke_sessions(uuid),public.owner_change_user_code(uuid,text),public.owner_delete_login(uuid),public.owner_delete_access(uuid) from authenticated,anon,public;
revoke all on function public.create_transaction(uuid,text,text,numeric,text,text,numeric),public.set_fuel_rate(text,numeric,text,timestamptz) from authenticated,anon,public;
revoke all on function public.complete_password_change() from authenticated,anon,public;

-- ============================================================ 6. realtime
do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['fuel_rates','fuel_types','nozzles','app_settings','transactions','corrections','attendance','attendance_breaks','attendance_corrections','shift_history','fuel_deliveries','tank_dips','nozzle_readings','shift_reconciliations','expenses','audit_log','employee_profiles'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then execute format('alter publication supabase_realtime add table public.%I',t); end if; end loop; end if; end $$;
