-- UNTESTED against a live Supabase project. Review and run in STAGING first.
create table public.profiles(id uuid primary key references auth.users(id),user_code text unique not null,full_name text not null,
 role text not null check(role in('OWNER','MANAGER','ACCOUNTANT','EMPLOYEE')),active boolean not null default true,created_at timestamptz not null default now());
create function public.app_role() returns text language sql stable security definer set search_path=public as $$select role from profiles where id=auth.uid() and active$$;
create table public.fuel_types(code text primary key,name text not null);
create table public.fuel_rates(id bigserial primary key,fuel_code text not null references fuel_types,rate numeric(10,2) not null check(rate>0),prev_rate numeric(10,2),
 effective_from timestamptz not null default now(),updated_by uuid default auth.uid(),reason text,created_at timestamptz not null default now());
create index on fuel_rates(fuel_code,effective_from desc);
create table public.transactions(id uuid primary key default gen_random_uuid(),txn_no bigint generated always as identity unique,idempotency_key uuid not null unique,
 employee_id uuid not null references profiles,fuel_code text not null references fuel_types,rate numeric(10,2) not null check(rate>0),
 entered_mode text not null check(entered_mode in('amount','litres')),entered_value numeric(14,6) not null check(entered_value>0),
 litres numeric(12,6) not null check(litres>0),amount numeric(12,2) not null check(amount>0),calc_version text not null,payment_method text not null,
 nozzle_id text,dispenser_litres numeric(12,3),status text not null default 'COMPLETED',created_at timestamptz not null default now());
create index on transactions(employee_id,created_at desc);create index on transactions(created_at desc);
create table public.corrections(id bigserial primary key,transaction_id uuid not null references transactions,requested_by uuid not null default auth.uid(),reason text not null,
 requested_change text not null,status text not null default 'PENDING' check(status in('PENDING','APPROVED','REJECTED')),reviewed_by uuid,reviewed_at timestamptz,created_at timestamptz not null default now());
create table public.audit_log(id bigserial primary key,user_id uuid default auth.uid(),action text not null,module text not null,prev jsonb,next jsonb,reason text,created_at timestamptz not null default now());
-- append-only: no UPDATE/DELETE on money or audit tables, for anyone
create function public.block_mutation() returns trigger language plpgsql as $$begin raise exception 'Table % is append-only',tg_table_name;end$$;
create trigger tx_immutable before update or delete on transactions for each row execute function block_mutation();
create trigger audit_immutable before update or delete on audit_log for each row execute function block_mutation();
alter table profiles enable row level security;alter table fuel_types enable row level security;alter table fuel_rates enable row level security;
alter table transactions enable row level security;alter table corrections enable row level security;alter table audit_log enable row level security;
create policy p_self on profiles for select using(id=auth.uid() or app_role() in('OWNER','MANAGER'));
create policy ft_read on fuel_types for select to authenticated using(true);
create policy fr_read on fuel_rates for select to authenticated using(true);
create policy tx_read on transactions for select using(employee_id=auth.uid() or app_role() in('OWNER','MANAGER','ACCOUNTANT'));
create policy co_read on corrections for select using(requested_by=auth.uid() or app_role() in('OWNER','MANAGER'));
create policy au_read on audit_log for select using(app_role()='OWNER');
-- no INSERT/UPDATE/DELETE policies: all writes go through the functions below
create function public.create_transaction(p_key uuid,p_fuel text,p_mode text,p_value numeric,p_payment text,p_nozzle text,p_disp numeric default null)
returns transactions language plpgsql security definer set search_path=public as $$
declare r numeric;l numeric;a numeric;t transactions;begin
 if app_role() is distinct from 'EMPLOYEE' then raise exception 'Only employees record sales';end if;
 if p_value is null or p_value<=0 then raise exception 'Value must be positive';end if;
 select rate into r from fuel_rates where fuel_code=p_fuel and effective_from<=now() order by effective_from desc,id desc limit 1;
 if r is null then raise exception 'No active rate';end if;
 if p_mode='amount' then a:=round(p_value,2);l:=round(p_value/r,6);elsif p_mode='litres' then l:=round(p_value,6);a:=round(p_value*r,2);else raise exception 'Bad mode';end if;
 insert into transactions(idempotency_key,employee_id,fuel_code,rate,entered_mode,entered_value,litres,amount,calc_version,payment_method,nozzle_id,dispenser_litres)
 values(p_key,auth.uid(),p_fuel,r,p_mode,p_value,l,a,'v1-half-up-litres6-money2',p_payment,p_nozzle,p_disp) on conflict(idempotency_key) do nothing returning * into t;
 if t.id is null then select * into t from transactions where idempotency_key=p_key and employee_id=auth.uid();end if;
 return t;end$$;
create function public.set_fuel_rate(p_fuel text,p_rate numeric,p_reason text,p_effective timestamptz default now())
returns void language plpgsql security definer set search_path=public as $$
declare prev numeric;begin
 if app_role()<>'OWNER' then raise exception 'Owner only';end if;if p_rate<=0 or coalesce(p_reason,'')='' then raise exception 'Rate and reason required';end if;
 select rate into prev from fuel_rates where fuel_code=p_fuel order by effective_from desc,id desc limit 1;
 insert into fuel_rates(fuel_code,rate,prev_rate,effective_from,reason)values(p_fuel,p_rate,prev,p_effective,p_reason);
 insert into audit_log(action,module,prev,next,reason)values('Rate changed '||p_fuel,'Rates',to_jsonb(prev),to_jsonb(p_rate),p_reason);end$$;
revoke all on function create_transaction,set_fuel_rate from public;grant execute on function create_transaction,set_fuel_rate to authenticated;
