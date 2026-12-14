-- 0009_transaction_edit.sql : secure EDIT TRANSACTION. Run AFTER 0001-0008. Safe to re-run.
-- Design (same as every other write in this system): browser -> Edge Function `transaction-edit` -> bp_edit_transaction() (service_role only).
-- The SQL function re-checks the actor's live status and permission, so authorization never depends on the browser or the Edge Function alone.
-- Existing rows, rates, calculation rules (bp_calc), RLS and grants are NOT changed. Clients still have no write grants.

-- ============================================================ 1. permissions (granted to the roles that already review corrections; adjustable in the permissions UI)
insert into public.permissions(key,label,locked) values
 ('tx.edit_own','Edit own transactions',false),
 ('tx.edit_all','Edit any transaction',false)
on conflict(key) do update set label=excluded.label, locked=excluded.locked;
insert into public.role_permissions(role,permission) values
 ('EMPLOYEE','tx.edit_own'),('MANAGER','tx.edit_all'),('OWNER','tx.edit_all')
on conflict do nothing;

-- ============================================================ 2. transactions: revision counter (used for stale-edit / double-submit protection)
alter table public.transactions add column if not exists edit_count int not null default 0;
alter table public.transactions add column if not exists last_edited_at timestamptz;
alter table public.transactions add column if not exists last_edited_by uuid;

-- ============================================================ 3. audit history (append-only, one row per edit, original + updated values)
create table if not exists public.transaction_edits(
  id bigserial primary key,
  transaction_id uuid not null references public.transactions(id) on delete restrict,
  txn_no bigint not null,
  rev int not null,
  request_key uuid not null unique,                       -- duplicate-submission guard: the same key can only ever be saved once
  edited_by uuid not null references public.profiles(id) on delete restrict,
  edited_by_code text,
  edited_at timestamptz not null default now(),
  reason text not null,
  prev jsonb not null,
  next jsonb not null,
  unique(transaction_id,rev));
create index if not exists transaction_edits_tx_idx on public.transaction_edits(transaction_id,rev desc);
drop trigger if exists transaction_edits_immutable on public.transaction_edits;
create trigger transaction_edits_immutable before update or delete on public.transaction_edits for each row execute function public.block_mutation();
alter table public.transaction_edits enable row level security;
revoke all on public.transaction_edits from anon, authenticated;
grant select on public.transaction_edits to authenticated;
grant all on public.transaction_edits to service_role;
grant usage,select on sequence public.transaction_edits_id_seq to service_role;
drop policy if exists te_read on public.transaction_edits;
create policy te_read on public.transaction_edits for select to authenticated using (
  has_permission('audit.read_all')
  or (edited_by=auth.uid() and is_live())
  or (has_permission('tx.read_own') and exists(select 1 from public.transactions t where t.id=transaction_id and t.employee_id=auth.uid())));

-- ============================================================ 4. guard: transactions stay append-only EXCEPT through a fully audited edit
-- DELETE is always blocked. UPDATE is allowed only when (a) bp_edit_transaction opened the edit window, (b) identity/time/status columns are untouched,
-- (c) the revision advanced by exactly one and (d) an audit row for that revision already exists. A bare UPDATE from any other path still fails.
create or replace function public.bp_tx_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op='DELETE' then raise exception 'Table % is append-only',tg_table_name; end if;
  if coalesce(current_setting('bp.tx_edit',true),'')<>'1' then raise exception 'Table % is append-only',tg_table_name; end if;
  if new.id is distinct from old.id or new.txn_no is distinct from old.txn_no or new.idempotency_key is distinct from old.idempotency_key
     or new.employee_id is distinct from old.employee_id or new.created_at is distinct from old.created_at or new.status is distinct from old.status then
    raise exception 'Protected transaction fields cannot be changed'; end if;
  if new.edit_count<>old.edit_count+1 or not exists(select 1 from transaction_edits e where e.transaction_id=new.id and e.rev=new.edit_count) then
    raise exception 'Transaction edit is not audited'; end if;
  return new;
end $$;
revoke all on function public.bp_tx_guard() from public,anon,authenticated;
drop trigger if exists tx_immutable on public.transactions;
create trigger tx_immutable before update or delete on public.transactions for each row execute function public.bp_tx_guard();

-- ============================================================ 5. the edit function
-- p_mode/p_value use the SAME rules as a new sale (bp_calc: exact half-up, litres 6dp, money 2dp). No rate or total is accepted from the caller.
-- Rate: unchanged fuel -> the transaction keeps its original rate (past sales never re-price when rates change).
--       changed fuel   -> the rate that was in effect for the NEW fuel at the time of the sale (created_at).
create or replace function public.bp_edit_transaction(p_actor uuid,p_key uuid,p_txn_no bigint,p_version int,p_fuel text,p_mode text,p_value numeric,p_payment text,p_nozzle text,p_disp numeric,
  p_vehicle text,p_reg text,p_notes text,p_reason text) returns public.transactions language plpgsql security definer set search_path=public as $$
declare t transactions;e transaction_edits;r numeric;c record;can_all boolean;can_own boolean;nz text;reg text;nts text;rsn text;pb jsonb;nb jsonb;code text;
begin
  if p_key is null then raise exception 'Request key required'; end if;
  -- double submit / retry: the same key by the same person returns the already-saved result and changes nothing
  select * into e from transaction_edits where request_key=p_key;
  if found then
    if e.edited_by<>p_actor then raise exception 'Duplicate key'; end if;
    select * into t from transactions where id=e.transaction_id; return t;
  end if;
  -- authorization (live account + permission). Lack of any edit permission, or someone else's record without edit_all, is one and the same error.
  can_all:=bp_has_perm(p_actor,'tx.edit_all'); can_own:=bp_has_perm(p_actor,'tx.edit_own');
  if not (can_all or can_own) then raise exception 'Permission denied: tx.edit' using errcode='42501'; end if;
  select * into t from transactions where txn_no=p_txn_no for update;     -- row lock: concurrent edits are serialised
  if not found or not (can_all or t.employee_id=p_actor) then raise exception 'Permission denied: tx.edit' using errcode='42501'; end if;
  if t.status<>'COMPLETED' then raise exception 'This transaction cannot be edited.'; end if;
  if p_version is distinct from t.edit_count then raise exception 'This transaction was changed by someone else. Reload and try again.'; end if;
  rsn:=left(trim(coalesce(p_reason,'')),300); if rsn='' then raise exception 'Enter the reason for this correction.'; end if;
  -- validation (mirrors bp_create_transaction; list values already on the record stay valid even if the lists changed later)
  if p_value is null or p_value<=0 or p_value>10000000 then raise exception 'Enter a value greater than zero.'; end if;
  if p_mode not in('amount','litres') then raise exception 'Bad mode'; end if;
  if coalesce(trim(p_payment),'')='' or coalesce(trim(p_vehicle),'')='' then raise exception 'Invalid vehicle or payment method.'; end if;
  if not exists(select 1 from fuel_types where code=p_fuel) then raise exception 'Unknown fuel type.'; end if;
  nz:=coalesce(nullif(trim(p_nozzle),''),t.nozzle_id);
  if (p_fuel<>t.fuel_code or nz is distinct from t.nozzle_id) and not exists(select 1 from nozzles where id=nz and fuel_code=p_fuel and active) then raise exception 'Nozzle does not match the fuel type.'; end if;
  if p_payment is distinct from t.payment_method and not (p_payment=any(_bp_list('payments',array['Cash','UPI','Card','Authorized Credit']))) then raise exception 'Invalid vehicle or payment method.'; end if;
  if p_vehicle is distinct from t.vehicle_type and not (p_vehicle=any(_bp_list('vehicles',array['Bike','Scooter','Car','SUV','Auto Rickshaw','Van','Lorry / Truck','Bus','Tractor','Other']))) then raise exception 'Invalid vehicle or payment method.'; end if;
  if p_disp is not null and (p_disp<0 or p_disp>1000000000) then raise exception 'Dispenser litres is invalid.'; end if;
  if p_fuel=t.fuel_code then r:=t.rate;
  else select rate into r from fuel_rates where fuel_code=p_fuel and effective_from<=t.created_at order by effective_from desc,id desc limit 1; end if;
  if r is null or r<=0 then raise exception 'No verified fuel rate was in effect for % when this sale was made.',p_fuel; end if;
  select * into c from bp_calc(p_mode,p_value,r);
  reg:=upper(left(coalesce(p_reg,''),20)); nts:=left(coalesce(p_notes,''),500);
  pb:=jsonb_build_object('fuel',t.fuel_code,'nozzle',t.nozzle_id,'rate',t.rate,'litres',t.litres,'amount',t.amount,'payment',t.payment_method,'vehicle',t.vehicle_type,'registration',coalesce(t.registration,''),'dispenserLitres',t.dispenser_litres,'notes',coalesce(t.notes,''));
  nb:=jsonb_build_object('fuel',p_fuel,'nozzle',nz,'rate',r,'litres',c.litres,'amount',c.amount,'payment',p_payment,'vehicle',p_vehicle,'registration',reg,'dispenserLitres',p_disp,'notes',nts);
  if pb=nb then raise exception 'No changes to save.'; end if;
  select user_code into code from profiles where id=p_actor;
  insert into transaction_edits(transaction_id,txn_no,rev,request_key,edited_by,edited_by_code,reason,prev,next) values(t.id,t.txn_no,t.edit_count+1,p_key,p_actor,code,rsn,pb,nb);
  perform set_config('bp.tx_edit','1',true);                -- transaction-local: opens the guard for this one UPDATE only
  update transactions set fuel_code=p_fuel,rate=r,entered_mode=p_mode,entered_value=p_value,litres=c.litres,amount=c.amount,calc_version='v1-half-up-litres6-money2',payment_method=p_payment,
    nozzle_id=nz,dispenser_litres=p_disp,vehicle_type=p_vehicle,registration=reg,notes=nts,edit_count=edit_count+1,last_edited_at=now(),last_edited_by=p_actor where id=t.id returning * into t;
  perform set_config('bp.tx_edit','',true);
  perform bp_log(p_actor,'Edited transaction TXN-'||lpad(t.txn_no::text,6,'0'),'Transactions',pb||jsonb_build_object('reason',rsn),nb);
  return t;
end $$;
revoke all on function public.bp_edit_transaction(uuid,uuid,bigint,int,text,text,numeric,text,text,numeric,text,text,text,text) from public,anon,authenticated;
grant execute on function public.bp_edit_transaction(uuid,uuid,bigint,int,text,text,numeric,text,text,numeric,text,text,text,text) to service_role;

-- ============================================================ 6. realtime (so other open dashboards refresh when a record is corrected)
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='transaction_edits') then
    alter publication supabase_realtime add table public.transaction_edits; end if; end $$;
