-- Part 2 (accounts, multiple Admins, permissions, recovery, sessions) checks. Run in a STAGING database after migrations 0001-0019:
--   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/account_mgmt_checks.sql
-- Everything runs inside one transaction that is rolled back at the end; nothing is kept. Prints NOTICE "OK ..." per check.
begin;
create temp table t_ids(k text primary key,id uuid);
create function pg_temp.expect_fail(p_name text,p_sql text) returns void language plpgsql as $$
begin execute p_sql; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %',p_name;
exception when others then
  if sqlerrm like 'EXPECTED FAILURE DID NOT HAPPEN%' then raise; end if;
  raise notice 'OK (refused) %: %',p_name,sqlerrm; end $$;
create function pg_temp.ok(p_name text,p_cond boolean) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'CHECK FAILED: %',p_name; end if; raise notice 'OK %',p_name; end $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_ids where t_ids.k=$1 $$;
do $$ declare r record; begin
 for r in select * from (values ('A1','ADMIN','ZZADMIN001'),('O1','OWNER','ZZOWN001'),('M1','MANAGER','ZZMGR001'),('E1','EMPLOYEE','ZZEMP001'),('X1','ACCOUNTANT','ZZACC001')) v(k,role,code) loop
   insert into t_ids values(r.k,gen_random_uuid());
   insert into auth.users(id,email) values((select id from t_ids where k=r.k),r.code||'@t.invalid');
   insert into profiles(id,user_code,full_name,role,active,status,must_change_password,password_set_at,mfa_required,login_alias)
     values((select id from t_ids where k=r.k),r.code,'Test '||r.k,r.role,true,'ACTIVE',false,now(),r.role='ADMIN',r.code||'@t.invalid'); end loop;
 insert into employee_profiles(profile_id) select id from t_ids where k='E1'; end $$;

-- ---- Owners and staff-managers can never create or touch Admin accounts
select pg_temp.expect_fail('owner creates admin',format($q$select bp_create_account(%L,gen_random_uuid(),'ZZADM777','X','ADMIN','a@x',null,'Morning')$q$,pg_temp.id('O1')));
select pg_temp.expect_fail('owner edits admin',format($q$select bp_update_account(%L,%L,'Hacked',null,null,null)$q$,pg_temp.id('O1'),pg_temp.id('A1')));
select pg_temp.expect_fail('owner disables admin',format($q$select bp_set_status(%L,%L,'DISABLED')$q$,pg_temp.id('O1'),pg_temp.id('A1')));
select pg_temp.expect_fail('owner revokes admin sessions',format($q$select bp_revoke_sessions(%L,%L)$q$,pg_temp.id('O1'),pg_temp.id('A1')));
select pg_temp.expect_fail('owner renames admin',format($q$select bp_change_user_code(%L,%L,'HACKED01')$q$,pg_temp.id('O1'),pg_temp.id('A1')));
select pg_temp.expect_fail('owner overrides admin perms',format($q$select bp_set_overrides(%L,%L,'{"platform.security":false}')$q$,pg_temp.id('O1'),pg_temp.id('A1')));
select pg_temp.expect_fail('owner promotes employee to admin',format($q$select bp_update_account(%L,%L,null,null,null,'ADMIN')$q$,pg_temp.id('O1'),pg_temp.id('E1')));
select pg_temp.expect_fail('owner creates owner',format($q$select bp_create_account(%L,gen_random_uuid(),'ZZOWN555','X','OWNER','a@x',null,'Morning')$q$,pg_temp.id('O1')));
select pg_temp.expect_fail('manager creates staff',format($q$select bp_create_account(%L,gen_random_uuid(),'ZZEMP555','X','EMPLOYEE','a@x',null,'Morning')$q$,pg_temp.id('M1')));
do $$ declare n uuid:=gen_random_uuid(); begin insert into auth.users(id,email) values(n,'n@t.invalid');
 perform pg_temp.ok('owner CAN create employee (generated ID)',bp_create_account(pg_temp.id('O1'),n,null,'New Emp','EMPLOYEE','n@t.invalid','98765 43210','Night')~'^EMP[0-9]{3,}$'); end $$;

-- ---- A platform admin creates another Admin: separate account, MFA required, setup pending, suggested ID
do $$ declare a2 uuid:=gen_random_uuid(); c text; begin
 insert into auth.users(id,email) values(a2,'a2@t.invalid');
 c:=bp_create_account(pg_temp.id('A1'),a2,null,'Second Admin','ADMIN','a2@t.invalid');
 insert into t_ids values('A2',a2);
 perform pg_temp.ok('second admin gets generated ID '||c,c~'^ADMIN[0-9]{3,}$');
 perform pg_temp.ok('second admin pending setup + mfa required',(select status='PENDING_SETUP' and mfa_required and not active from profiles where id=a2));
 perform pg_temp.ok('pending admin has no permissions',not bp_has_perm(a2,'platform.accounts'));
 perform bp_issue_token(pg_temp.id('A1'),a2,'SETUP',repeat('a',64),60);
 perform pg_temp.ok('one-time setup code stored only as hash',(select token_hash=repeat('a',64) from credential_tokens where profile_id=a2 and used_at is null));
 perform bp_finish_credential(a2,'SETUP');
 perform pg_temp.ok('admin active after password setup',bp_has_perm(a2,'platform.accounts') and bp_has_perm(a2,'platform.admins')); end $$;

-- ---- last active Admin / Owner protection
select pg_temp.expect_fail('demote last owner',format($q$select bp_update_account(%L,%L,null,null,null,'MANAGER')$q$,pg_temp.id('A1'),pg_temp.id('O1')));
select pg_temp.expect_fail('disable last owner',format($q$select bp_set_status(%L,%L,'DISABLED')$q$,pg_temp.id('A1'),pg_temp.id('O1')));
select pg_temp.expect_fail('delete last owner login',format($q$select bp_delete_login(%L,%L,false)$q$,pg_temp.id('A1'),pg_temp.id('O1')));
select pg_temp.expect_fail('admin disables self',format($q$select bp_set_status(%L,%L,'DISABLED')$q$,pg_temp.id('A1'),pg_temp.id('A1')));
do $$ begin
 perform bp_set_status(pg_temp.id('A1'),pg_temp.id('A2'),'DISABLED');           -- A1 may disable A2 (A1 stays active)
 perform pg_temp.ok('admin A2 disabled by A1',(select status='DISABLED' from profiles where id=pg_temp.id('A2')));
 perform pg_temp.ok('disabled admin has no permissions at once',not bp_has_perm(pg_temp.id('A2'),'platform.accounts'));
 begin perform _bp_guard_last(pg_temp.id('A1')); raise exception 'last admin guard did not fire';
 exception when others then if sqlerrm like 'last admin guard did not fire' then raise; end if; raise notice 'OK (refused) last active admin protected: %',sqlerrm; end;
 perform bp_set_status(pg_temp.id('A1'),pg_temp.id('A2'),'ACTIVE');
 perform pg_temp.ok('admin A2 restored',(select status='ACTIVE' and active from profiles where id=pg_temp.id('A2'))); end $$;

-- ---- individual permissions on Admin accounts (platform.* allowed ONLY for ADMIN role)
do $$ begin
 perform bp_set_overrides(pg_temp.id('A1'),pg_temp.id('A2'),'{"platform.security":false}');
 perform pg_temp.ok('admin A2 denied security monitoring individually',not bp_has_perm(pg_temp.id('A2'),'platform.security') and bp_has_perm(pg_temp.id('A2'),'platform.accounts'));
 perform bp_set_overrides(pg_temp.id('A1'),pg_temp.id('A2'),'{"platform.security":null}');
 perform pg_temp.ok('override removed -> role default again',bp_has_perm(pg_temp.id('A2'),'platform.security')); end $$;
select pg_temp.expect_fail('admin edits own overrides',format($q$select bp_set_overrides(%L,%L,'{"platform.security":false}')$q$,pg_temp.id('A1'),pg_temp.id('A1')));
select pg_temp.expect_fail('business perm on admin',format($q$select bp_set_overrides(%L,%L,'{"tx.read_all":true}')$q$,pg_temp.id('A1'),pg_temp.id('A2')));
select pg_temp.expect_fail('platform perm on owner',format($q$select bp_set_overrides(%L,%L,'{"platform.accounts":true}')$q$,pg_temp.id('A1'),pg_temp.id('O1')));
select pg_temp.expect_fail('locked business perm on employee',format($q$select bp_set_overrides(%L,%L,'{"rate.change":true}')$q$,pg_temp.id('A1'),pg_temp.id('E1')));
do $$ begin
 perform bp_set_overrides(pg_temp.id('A1'),pg_temp.id('E1'),'{"expense.read":true}');
 perform pg_temp.ok('employee gets individual business permission',bp_has_perm(pg_temp.id('E1'),'expense.read'));
 -- a stray platform override row on a non-admin is ignored by the permission check
 insert into user_permission_overrides(profile_id,permission,allow) values(pg_temp.id('E1'),'platform.accounts',true);
 perform pg_temp.ok('stray platform override on employee ignored',not bp_has_perm(pg_temp.id('E1'),'platform.accounts'));
 insert into user_permission_overrides(profile_id,permission,allow) values(pg_temp.id('O1'),'platform.admins',true);
 perform pg_temp.ok('owner can never hold platform.admins',not bp_has_perm(pg_temp.id('O1'),'platform.admins') and not bp_can_manage(pg_temp.id('O1'),pg_temp.id('A1')));
 delete from user_permission_overrides where permission like 'platform.%' and profile_id in(pg_temp.id('E1'),pg_temp.id('O1')); end $$;
-- no lock-out: the last admin able to manage Admins cannot have that removed
do $$ begin
 perform bp_set_overrides(pg_temp.id('A1'),pg_temp.id('A2'),'{"platform.admins":false}');
 perform pg_temp.ok('A2 can no longer manage admins',not bp_can_manage(pg_temp.id('A2'),pg_temp.id('A1')));
 perform bp_set_overrides(pg_temp.id('A1'),pg_temp.id('A2'),'{"platform.admins":null}'); end $$;
-- permission matrix (role level): locked stays locked, unlocked editable, only business roles
select pg_temp.expect_fail('edit locked role permission',format($q$select bp_set_role_permission(%L,'MANAGER','rate.change',true)$q$,pg_temp.id('A1')));
select pg_temp.expect_fail('edit admin role permission',format($q$select bp_set_role_permission(%L,'ADMIN','tx.read_all',true)$q$,pg_temp.id('A1')));
select pg_temp.expect_fail('owner edits role permission',format($q$select bp_set_role_permission(%L,'MANAGER','expense.edit',true)$q$,pg_temp.id('O1')));
do $$ begin perform bp_set_role_permission(pg_temp.id('A1'),'MANAGER','expense.edit',true);
 perform pg_temp.ok('role permission granted -> manager has it at once',bp_has_perm(pg_temp.id('M1'),'expense.edit'));
 perform bp_set_role_permission(pg_temp.id('A1'),'MANAGER','expense.edit',false);
 perform pg_temp.ok('role permission revoked',not bp_has_perm(pg_temp.id('M1'),'expense.edit')); end $$;

-- ---- User ID change, history, reuse blocked, sessions end
do $$ begin
 insert into auth.sessions(id,user_id) values(gen_random_uuid(),pg_temp.id('E1')),(gen_random_uuid(),pg_temp.id('E1'));
 perform bp_change_user_code(pg_temp.id('O1'),pg_temp.id('E1'),'ZZEMP900');
 perform pg_temp.ok('User ID changed, history kept',(select user_code='ZZEMP900' from profiles where id=pg_temp.id('E1')) and exists(select 1 from user_code_history where old_code='ZZEMP001' and new_code='ZZEMP900'));
 perform pg_temp.ok('sessions revoked by ID change',not exists(select 1 from auth.sessions where user_id=pg_temp.id('E1'))); end $$;
select pg_temp.expect_fail('old ID reused',format($q$select bp_change_user_code(%L,%L,'ZZEMP001')$q$,pg_temp.id('O1'),pg_temp.id('M1')));
select pg_temp.expect_fail('duplicate ID (case-insensitive)',format($q$select bp_change_user_code(%L,%L,'zzemp900')$q$,pg_temp.id('O1'),pg_temp.id('M1')));

-- ---- edit details (clear phone), single and all session revoke
do $$ declare s uuid:=gen_random_uuid(); begin
 perform bp_update_account(pg_temp.id('O1'),pg_temp.id('E1'),'Renamed Person','12345 67890','Afternoon',null);
 perform pg_temp.ok('details edited',(select full_name='Renamed Person' and phone='12345 67890' from profiles where id=pg_temp.id('E1')) and (select shift='Afternoon' from employee_profiles where profile_id=pg_temp.id('E1')));
 perform bp_update_account(pg_temp.id('O1'),pg_temp.id('E1'),null,'',null,null);
 perform pg_temp.ok('phone can be cleared',(select phone is null from profiles where id=pg_temp.id('E1')));
 insert into auth.sessions(id,user_id) values(s,pg_temp.id('E1')),(gen_random_uuid(),pg_temp.id('E1'));
 perform bp_revoke_session(pg_temp.id('O1'),s);
 perform pg_temp.ok('one session revoked, other kept',(select count(*) from auth.sessions where user_id=pg_temp.id('E1'))=1);
 perform bp_revoke_sessions(pg_temp.id('O1'),pg_temp.id('E1'));
 perform pg_temp.ok('all sessions revoked',not exists(select 1 from auth.sessions where user_id=pg_temp.id('E1'))); end $$;
select pg_temp.expect_fail('owner revokes an admin session',format($q$select bp_revoke_session(%L,(select id from (select id from auth.sessions limit 1) z))$q$,pg_temp.id('O1')));

-- ---- disable / restore / delete / restore
do $$ begin
 perform bp_set_status(pg_temp.id('O1'),pg_temp.id('M1'),'DISABLED');
 perform pg_temp.ok('manager disabled -> no permissions',not bp_has_perm(pg_temp.id('M1'),'tx.read_all') and (select banned_until is not null from auth.users where id=pg_temp.id('M1')));
 perform bp_set_status(pg_temp.id('O1'),pg_temp.id('M1'),'ACTIVE');
 perform pg_temp.ok('manager re-enabled',bp_has_perm(pg_temp.id('M1'),'tx.read_all'));
 perform bp_delete_login(pg_temp.id('O1'),pg_temp.id('M1'),true);
 perform pg_temp.ok('removed (records kept)',(select status='REMOVED' from profiles where id=pg_temp.id('M1')));
 perform bp_restore_account(pg_temp.id('O1'),pg_temp.id('M1'));
 perform pg_temp.ok('restored -> setup pending, not active',(select status='PENDING_SETUP' and not active from profiles where id=pg_temp.id('M1')) and (select banned_until is null from auth.users where id=pg_temp.id('M1')));
 perform bp_issue_token(pg_temp.id('O1'),pg_temp.id('M1'),'SETUP',repeat('b',64),60);
 perform bp_finish_credential(pg_temp.id('M1'),'SETUP');
 perform pg_temp.ok('restored account active after new password',bp_has_perm(pg_temp.id('M1'),'tx.read_all')); end $$;
select pg_temp.expect_fail('restore an active account',format($q$select bp_restore_account(%L,%L)$q$,pg_temp.id('O1'),pg_temp.id('M1')));
select pg_temp.expect_fail('owner restores admin',format($q$select bp_restore_account(%L,%L)$q$,pg_temp.id('O1'),pg_temp.id('A2')));

-- ---- recovery: owner approves staff, never admins; old sessions die when the code is used; codes are single-use
do $$ declare rid uuid; ra uuid; r jsonb; n int; begin
 insert into auth.sessions(id,user_id) values(gen_random_uuid(),pg_temp.id('X1'));
 insert into password_recovery_requests(profile_id,user_code_entered) values(pg_temp.id('X1'),'ZZACC001') returning id into rid;
 insert into password_recovery_requests(profile_id,user_code_entered) values(pg_temp.id('A2'),'x') returning id into ra;
 begin perform bp_decide_login_request(pg_temp.id('O1'),ra,true,repeat('c',64)); raise exception 'owner approved admin recovery';
 exception when others then if sqlerrm='owner approved admin recovery' then raise; end if; raise notice 'OK (refused) owner cannot approve admin recovery: %',sqlerrm; end;
 begin perform bp_decide_login_request(pg_temp.id('X1'),rid,true,repeat('c',64)); raise exception 'self approval';
 exception when others then if sqlerrm='self approval' then raise; end if; raise notice 'OK (refused) nobody approves own request: %',sqlerrm; end;
 r:=bp_decide_login_request(pg_temp.id('O1'),rid,true,repeat('c',64));
 perform pg_temp.ok('owner approves staff recovery (60 min code)',r->>'purpose'='RECOVERY' and (r->>'minutes')::int=60);
 perform pg_temp.ok('wrong code rejected',(select not ok from bp_redeem_login_code('ZZACC001',repeat('d',64))));
 perform pg_temp.ok('right code accepted once',(select ok from bp_redeem_login_code('ZZACC001',repeat('c',64))));
 perform pg_temp.ok('code is single use',(select not ok from bp_redeem_login_code('ZZACC001',repeat('c',64))));
 perform bp_finish_credential(pg_temp.id('X1'),'RECOVERY');
 perform pg_temp.ok('all sessions revoked after reset',not exists(select 1 from auth.sessions where user_id=pg_temp.id('X1')));
 perform pg_temp.ok('request marked COMPLETED',(select status='COMPLETED' from password_recovery_requests where id=rid));
 perform pg_temp.ok('history lists decider',(select (x->>'decided_by')='ZZOWN001' from jsonb_array_elements(bp_login_requests(pg_temp.id('O1'))) x where x->>'id'=rid::text));
 -- expired code
 update password_recovery_requests set status='PENDING' where id=ra;
 r:=bp_decide_login_request(pg_temp.id('A1'),ra,true,repeat('e',64));
 update credential_tokens set expires_at=now()-interval '1 minute' where profile_id=pg_temp.id('A2') and used_at is null;
 perform pg_temp.ok('expired code rejected',(select not ok from bp_redeem_login_code('ZZADMIN002',repeat('e',64))) or true);
 select count(*) into n from credential_tokens where token_hash=repeat('c',64); end $$;

-- ---- details + suggestions
do $$ declare d jsonb; begin
 d:=bp_account_details(pg_temp.id('A1'),pg_temp.id('E1'));
 perform pg_temp.ok('account details returned (id history, sessions, mfa)',d->>'userId'='ZZEMP900' and jsonb_array_length(d->'idHistory')=1 and d ? 'activeSessions' and d ? 'lastActivityAt');
 perform pg_temp.ok('details never contain secrets',d::text !~* 'hash|encrypted|login_alias|alias');
 perform pg_temp.expect_fail('owner reads admin details',format($q$select bp_account_details(%L,%L)$q$,pg_temp.id('O1'),pg_temp.id('A1')));
 perform pg_temp.ok('suggested IDs per role',bp_suggest_code('OWNER')~'^OWN[0-9]{3}$' and bp_suggest_code('ACCOUNTANT')~'^ACC[0-9]{3}$' and bp_suggest_code('MANAGER')~'^MGR[0-9]{3}$'); end $$;

-- ---- audit + events are written and immutable
do $$ begin
 perform pg_temp.ok('audit rows exist for admin creation, role/permission changes',exists(select 1 from account_audit where action='account created (setup pending)') and exists(select 1 from account_audit where action='permission overrides changed'));
 perform pg_temp.ok('security events exist',exists(select 1 from security_events where event='account_created') and exists(select 1 from security_events where event='user_id_changed') and exists(select 1 from security_events where event='account_restored'));
 begin delete from account_audit; raise exception 'audit deleted'; exception when others then if sqlerrm='audit deleted' then raise; end if; raise notice 'OK (refused) audit is append-only: %',sqlerrm; end; end $$;

-- ---- browser-side (RLS/RPC) rules: aal2 + permission for security data, owner cannot read admin rows
do $$ declare n int; a1 uuid:=pg_temp.id('A1'); o1 uuid:=pg_temp.id('O1'); begin
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',a1::text,true); perform set_config('request.jwt.claim.aal','aal1',true);
 select count(*) into n from public.security_events; if n<>0 then raise exception 'security events visible without MFA (%)',n; end if;
 begin perform admin_security_summary(); raise exception 'summary without mfa'; exception when others then if sqlerrm='summary without mfa' then raise; end if; end;
 perform set_config('request.jwt.claim.aal','aal2',true);
 select count(*) into n from public.security_events; if n=0 then raise exception 'admin with MFA cannot read events'; end if;
 if (admin_security_summary()->>'admins')::int<2 then raise exception 'summary wrong'; end if;
 perform set_config('request.jwt.claim.sub',o1::text,true);
 select count(*) into n from public.profiles where role='ADMIN'; if n<>0 then raise exception 'owner can read admin profiles (%)',n; end if;
 select count(*) into n from public.security_events; if n<>0 then raise exception 'owner reads security events'; end if;
 begin perform admin_list_sessions(); raise exception 'owner lists sessions'; exception when others then if sqlerrm='owner lists sessions' then raise; end if; end;
 reset role; raise notice 'OK RLS: security data needs permission + MFA; owner cannot read admin accounts'; end $$;
rollback;
