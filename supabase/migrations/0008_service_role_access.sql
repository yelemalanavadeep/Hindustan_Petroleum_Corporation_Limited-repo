-- 0008_service_role_access.sql
-- Fixes "permission denied for table profiles" in the Edge Functions.
-- The functions use the service_role database role. On some projects that role has no table privileges
-- on tables created through the SQL editor. This grants it (the backend role only: anon/authenticated are untouched,
-- so browser clients keep exactly the read-only access defined in 0004). Safe to run any number of times.
grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
