// Loads every real migration into PGlite (Postgres as WASM). Only Supabase's own auth schema and roles are stood in.
import {PGlite} from '@electric-sql/pglite';import fs from 'node:fs';
export async function database(){
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role; alter default privileges in schema public grant all on tables to service_role; alter default privileges in schema public grant all on sequences to service_role; create schema auth;
  create table auth.users(id uuid primary key default gen_random_uuid(),email text,created_at timestamptz default now(),last_sign_in_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb,encrypted_password text,banned_until timestamptz);
  create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default now(),updated_at timestamptz default now(),refreshed_at timestamp,user_agent text,ip inet,not_after timestamptz,aal text);
  create table auth.refresh_tokens(id bigserial primary key,user_id text,session_id uuid,revoked boolean,created_at timestamptz default now(),updated_at timestamptz default now());
  create table auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid,factor_type text,status text,created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid',true),'')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('t.jwt',true),''),'{}')::jsonb $$;
  create function auth.role() returns text language sql stable as $$ select current_user::text $$;`);
 const dir=new URL('../../supabase/migrations/',import.meta.url);
 for(const f of fs.readdirSync(dir).sort()){try{await db.exec(fs.readFileSync(new URL(f,dir),'utf8'))}catch(e){throw new Error(f+': '+e.message)}}
 return db;
}
