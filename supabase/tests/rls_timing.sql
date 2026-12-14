-- Measures the transaction list query as the Owner. Run before and after 0015 and compare "Execution Time". Read-only.
begin;
select set_config('request.jwt.claims', json_build_object('sub',(select id from public.profiles where role='OWNER' and status='ACTIVE' limit 1),'role','authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select * from public.transactions order by txn_no limit 1000;
rollback;
