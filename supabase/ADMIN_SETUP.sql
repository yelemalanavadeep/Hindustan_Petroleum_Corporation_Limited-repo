-- ONE-TIME: make your Supabase Auth user the platform administrator.
-- 1) Supabase > Authentication > Users > Add user (email + password, tick "Auto Confirm User").
-- 2) Replace YOUR-EMAIL@example.com below with that email, then run this whole file in the SQL Editor.
-- 3) Open /admin.html and sign in with that email + password.
insert into public.profiles
  (id, user_code, full_name, role, active, status, must_change_password, mfa_required, login_alias)
select id, 'ADMIN001', 'Administrator', 'ADMIN', true, 'ACTIVE', false, true, email
from auth.users
where email = 'YOUR-EMAIL@example.com'
on conflict (id) do update
set role = 'ADMIN', active = true, status = 'ACTIVE',
    must_change_password = false, mfa_required = true,
    login_alias = excluded.login_alias;

-- Check: must return one row  ADMIN001 | ADMIN | true | ACTIVE | false
select user_code, role, active, status, must_change_password, mfa_required
from public.profiles where role = 'ADMIN';
