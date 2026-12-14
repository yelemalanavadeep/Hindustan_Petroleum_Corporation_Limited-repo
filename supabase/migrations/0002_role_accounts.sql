-- UNTESTED against a live Supabase project. Run in STAGING first.
-- Role-account support. Contains NO accounts, NO passwords and NO seed data:
-- accounts are created by scripts/provision-test-accounts.mjs using the service-role key on your own machine.
alter table public.profiles add column if not exists must_change_password boolean not null default false;
alter table public.profiles add constraint profiles_user_code_fmt check (user_code ~ '^[A-Za-z0-9_-]{4,20}$');
-- A signed-in user may only clear their OWN must_change flag, and only through this function (profiles has no UPDATE policy).
create or replace function public.complete_password_change() returns void language sql security definer set search_path=public as $$
 update profiles set must_change_password=false where id=auth.uid();$$;
revoke all on function public.complete_password_change() from public;grant execute on function public.complete_password_change() to authenticated;
-- Defence in depth: nobody can change a role or user_code from the client.
revoke update,insert,delete on public.profiles from anon,authenticated;
