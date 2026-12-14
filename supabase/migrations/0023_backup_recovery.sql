-- 0023_backup_recovery.sql : Backup & Recovery. Run AFTER 0001-0022. Safe to re-run. Adds objects only; running it changes no existing data.
-- Scope: the BUSINESS RECORDS that "Export & Erase All Data" already exports (bp_erase_records). This is NOT a full database backup:
-- logins, passwords, permissions, security logs, website settings and the schema are not in it. Use Supabase backups / pg_dump for those.
-- Access = bp_can_erase (Owner, or an Admin the Owner authorized). All functions are service_role only (Edge Functions data-backup / data-erase).
-- Restore is ADDITIVE ONLY: it inserts records that are missing. It never updates or deletes, and never changes a selling price.

create table if not exists public.data_backups(
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in('MANUAL','PRE_ERASE')),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  counts jsonb not null, total int not null, size_bytes bigint not null,
  payload jsonb not null,                                   -- {generatedAt, records, reference, counts}
  payload_sha256 text not null,                             -- of the stored copy (integrity check)
  data_sha256 text not null,                                -- of data.json inside the downloaded ZIP (recognises a downloaded file)
  erase_job uuid references public.data_erase_jobs(id),
  integrity text not null default 'UNCHECKED' check(integrity in('UNCHECKED','OK','FAILED')),
  verified_at timestamptz, downloaded_at timestamptz);
create index if not exists data_backups_created_idx on public.data_backups(created_at desc);
create index if not exists data_backups_data_sha_idx on public.data_backups(data_sha256);
create table if not exists public.data_restores(
  id uuid primary key default gen_random_uuid(),
  backup_id uuid not null references public.data_backups(id) on delete restrict,
  actor uuid not null references public.profiles(id) on delete restrict,
  source text not null check(source in('STORED','FILE')),
  status text not null default 'PREVIEW' check(status in('PREVIEW','DONE')),
  result jsonb, created_at timestamptz not null default now(), done_at timestamptz);
create index if not exists data_restores_backup_idx on public.data_restores(backup_id);
alter table public.data_backups enable row level security; alter table public.data_restores enable row level security;
revoke all on public.data_backups,public.data_restores from anon,authenticated;

-- history cannot be deleted, and the backed-up content cannot be rewritten
create or replace function public.bp_backup_guard() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'Table % is append-only',tg_table_name; end if;
  if new.payload is distinct from old.payload or new.payload_sha256<>old.payload_sha256 or new.data_sha256<>old.data_sha256
     or new.counts is distinct from old.counts or new.created_at<>old.created_at or new.created_by<>old.created_by then
    raise exception 'A stored backup cannot be changed'; end if;
  return new;
end $$;
drop trigger if exists data_backups_guard on public.data_backups;
create trigger data_backups_guard before update or delete on public.data_backups for each row execute function public.bp_backup_guard();

-- restorable tables, parents before children (same set as bp_erase_records)
create or replace function public.bp_backup_tables() returns text[] language sql immutable as $$
  select array['fuel_rates','transactions','corrections','transaction_edits','attendance','attendance_breaks','attendance_audit','attendance_corrections','shift_history',
    'fuel_deliveries','tank_dips','nozzle_readings','shift_reconciliations','expenses','audit_log','import_batches','import_rows'] $$;

create or replace function public.bp_backup_store(p_actor uuid,p_kind text,p_payload jsonb,p_data_sha text,p_job uuid default null) returns uuid
language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b uuid; body text:=p_payload::text; n int;
begin
  perform bp_require_erase(p_actor);
  if p_payload->'records' is null or p_payload->'counts' is null or coalesce(p_data_sha,'')!~'^[0-9a-f]{64}$' then raise exception 'Incomplete backup.'; end if;
  select coalesce(sum(value::int),0) into n from jsonb_each_text(p_payload->'counts');
  insert into data_backups(kind,created_by,counts,total,size_bytes,payload,payload_sha256,data_sha256,erase_job)
    values(p_kind,p_actor,p_payload->'counts',n,octet_length(body),p_payload,encode(sha256(convert_to(body,'UTF8')),'hex'),p_data_sha,p_job) returning id into b;
  perform bp_log_event('data_backup_stored','info',null,null,p_actor,null,jsonb_build_object('backup',b,'kind',p_kind,'records',n));
  return b;
end $$;

-- recomputes the checksum and row counts of the stored copy
create or replace function public.bp_backup_check(p_id uuid) returns jsonb language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare b data_backups; problems text[]:='{}'; k text; v text;
begin
  select * into b from data_backups where id=p_id;
  if not found then raise exception 'Backup not found.'; end if;
  if encode(sha256(convert_to(b.payload::text,'UTF8')),'hex')<>b.payload_sha256 then problems:=problems||'checksum does not match'::text; end if;
  for k,v in select key,value from jsonb_each_text(b.counts) loop
    if jsonb_typeof(b.payload->'records'->k) is distinct from 'array' then problems:=problems||(k||' is missing');
    elsif jsonb_array_length(b.payload->'records'->k)<>v::int then problems:=problems||(k||' row count differs'); end if;
  end loop;
  update data_backups set integrity=case when cardinality(problems)=0 then 'OK' else 'FAILED' end,verified_at=now() where id=p_id;
  return jsonb_build_object('ok',cardinality(problems)=0,'problems',to_jsonb(problems));
end $$;

create or replace function public.bp_backup_verify(p_actor uuid,p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb;
begin
  perform bp_require_erase(p_actor);
  r:=bp_backup_check(p_id);
  perform bp_log_event('data_backup_verified',case when (r->>'ok')::boolean then 'info' else 'critical' end,null,null,p_actor,null,r||jsonb_build_object('backup',p_id));
  return r;
end $$;

create or replace function public.bp_backup_list(p_actor uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  perform bp_require_erase(p_actor);
  return (select coalesce(jsonb_agg(x order by x->>'createdAt' desc),'[]') from (
    select jsonb_build_object('id',b.id,'kind',b.kind,'createdAt',b.created_at,'createdBy',p.user_code,'total',b.total,'size',b.size_bytes,'counts',b.counts,
      'integrity',b.integrity,'verifiedAt',b.verified_at,'downloadedAt',coalesce(b.downloaded_at,j.downloaded_at),'erasedAt',j.done_at,
      'restoredAt',(select max(r.done_at) from data_restores r where r.backup_id=b.id and r.status='DONE')) x
    from data_backups b join profiles p on p.id=b.created_by left join data_erase_jobs j on j.id=b.erase_job
    order by b.created_at desc limit 200) q);
end $$;

create or replace function public.bp_backup_get(p_actor uuid,p_id uuid) returns jsonb language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare r jsonb;
begin
  perform bp_require_erase(p_actor);
  if not (bp_backup_check(p_id)->>'ok')::boolean then return jsonb_build_object('damaged',true); end if;
  select payload into r from data_backups where id=p_id;
  return r;
end $$;

create or replace function public.bp_backup_downloaded(p_actor uuid,p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  perform bp_require_erase(p_actor);
  update data_backups set downloaded_at=now() where id=p_id;
  if not found then raise exception 'Backup not found.'; end if;
  perform bp_log_event('data_backup_downloaded','warn',null,null,p_actor,null,jsonb_build_object('backup',p_id));
end $$;

-- which recorded backup does this data.json checksum belong to? (null = not one of ours, or edited)
create or replace function public.bp_backup_match(p_actor uuid,p_data_sha text) returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  perform bp_require_erase(p_actor);
  return (select jsonb_build_object('id',id,'createdAt',created_at,'total',total) from data_backups where data_sha256=p_data_sha order by created_at desc limit 1);
end $$;

-- The one restore routine. Preview runs it and rolls it back, so the preview numbers are exactly what a restore would do.
create or replace function public.bp_restore_apply(p_records jsonb) returns jsonb language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare t text; pk text; rows jsonb; todo jsonb; cols text; r jsonb; res jsonb:='{}';
  present int; differ int; held int; ins int; blocked int; n int; one int;
begin
  foreach t in array bp_backup_tables() loop
    rows:=coalesce(p_records->t,'[]'); pk:=case t when 'import_rows' then 'fingerprint' else 'id' end; held:=0; ins:=0; blocked:=0;
    execute format('select count(*) filter(where x.%1$I is not null and to_jsonb(x) @> v), count(*) filter(where x.%1$I is not null and not to_jsonb(x) @> v),
        coalesce(jsonb_agg(v) filter(where x.%1$I is null),''[]''::jsonb) from jsonb_array_elements($1) v left join public.%2$I x on x.%1$I::text = v->>%1$L',pk,t)
      into present,differ,todo using rows;
    if t='fuel_rates' then   -- only history that sits BEFORE the rate in force today; anything else would change a price
      select coalesce(jsonb_agg(v) filter(where older),'[]'),count(*) filter(where not older) into todo,held from (
        select v, exists(select 1 from fuel_rates c where c.fuel_code=v->>'fuel_code' and c.effective_from<=now()
            and (c.effective_from,c.id)>((v->>'effective_from')::timestamptz,(v->>'id')::bigint)) older
        from jsonb_array_elements(todo) v) q;
    end if;
    n:=jsonb_array_length(todo);
    if n>0 then
      select string_agg(format('%I',attname),',' order by attnum) into cols from pg_attribute
        where attrelid=format('public.%I',t)::regclass and attnum>0 and not attisdropped and (todo->0) ? attname::text;
      begin
        execute format('insert into public.%1$I(%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::public.%1$I,$1) on conflict do nothing',t,cols) using todo;
        get diagnostics ins=row_count;
      exception when integrity_constraint_violation or data_exception then
        -- at least one row cannot go in (for example its linked record is missing): add the others one by one
        ins:=0;
        for r in select value from jsonb_array_elements(todo) loop
          begin
            execute format('insert into public.%1$I(%2$s) overriding system value select %2$s from jsonb_populate_record(null::public.%1$I,$1) on conflict do nothing',t,cols) using r;
            get diagnostics one=row_count; ins:=ins+one;
          exception when integrity_constraint_violation or data_exception then blocked:=blocked+1; end;
        end loop;
      end;
    end if;
    -- present: identical already. kept: a different current record wins (or it would change a price). blocked: linked record missing.
    res:=res||jsonb_build_object(t,jsonb_build_object('inBackup',jsonb_array_length(rows),'restored',ins,'present',present,
      'kept',differ+held+(n-ins-blocked),'blocked',blocked));
  end loop;
  return res;
end $$;

-- loads the stored copy, refusing a damaged one
create or replace function public.bp_restore_records(p_backup uuid) returns jsonb language plpgsql security definer set search_path=public set timezone='UTC' as $$
declare r jsonb;
begin
  if not (bp_backup_check(p_backup)->>'ok')::boolean then raise exception 'The stored copy failed its integrity check and cannot be restored.'; end if;
  select payload->'records' into r from data_backups where id=p_backup;
  return r;
end $$;

-- p_records is null for the stored copy; for an uploaded file the Edge Function passes records whose checksum it has matched to p_backup.
create or replace function public.bp_restore_preview(p_actor uuid,p_backup uuid,p_records jsonb default null) returns jsonb
language plpgsql security definer set search_path=public set timezone='UTC' set lock_timeout='10s' as $$
declare recs jsonb; plan jsonb; j uuid;
begin
  perform bp_require_erase(p_actor);
  if not exists(select 1 from data_backups where id=p_backup) then raise exception 'Backup not found.'; end if;
  recs:=coalesce(p_records,bp_restore_records(p_backup));
  begin
    plan:=bp_restore_apply(recs);
    raise exception using errcode='BP001';        -- undo the trial run; variables keep their values
  exception when sqlstate 'BP001' then null; end;
  insert into data_restores(backup_id,actor,source) values(p_backup,p_actor,case when p_records is null then 'STORED' else 'FILE' end) returning id into j;
  return jsonb_build_object('restoreId',j,'plan',plan);
end $$;

-- One transaction: an unexpected error rolls everything back, so there is no partial restore.
create or replace function public.bp_restore_execute(p_actor uuid,p_restore uuid,p_phrase text,p_backup uuid default null,p_records jsonb default null) returns jsonb
language plpgsql security definer set search_path=public set timezone='UTC' set lock_timeout='10s' as $$
declare j data_restores; recs jsonb; res jsonb; t text; c record; seq text; top bigint; last bigint; added int;
begin
  perform bp_require_erase(p_actor);
  select * into j from data_restores where id=p_restore and actor=p_actor for update;
  if not found then raise exception 'Preview the restore first.'; end if;
  if j.status='DONE' then return j.result; end if;                        -- repeated request: nothing is added twice
  if j.created_at<now()-interval '15 minutes' then raise exception 'This preview has expired. Preview the restore again.'; end if;
  if p_phrase is distinct from 'RESTORE DATA' then raise exception 'Type RESTORE DATA exactly to confirm.'; end if;
  if j.source='FILE' then
    if p_records is null or p_backup is distinct from j.backup_id then raise exception 'This is not the file that was previewed.'; end if;
    recs:=p_records;
  else recs:=bp_restore_records(j.backup_id); end if;
  lock table transactions,transaction_edits,corrections,attendance,attendance_breaks,attendance_audit,attendance_corrections,shift_history,
    fuel_deliveries,tank_dips,nozzle_readings,shift_reconciliations,expenses,audit_log,import_batches,import_rows,fuel_rates in share row exclusive mode;
  res:=bp_restore_apply(recs);
  -- restored rows carry their original numbers: move the counters past them so new records never collide
  foreach t in array bp_backup_tables() loop
    for c in select attname from pg_attribute where attrelid=format('public.%I',t)::regclass and attnum>0 and not attisdropped loop
      seq:=pg_get_serial_sequence(format('public.%I',t),c.attname);
      if seq is null then continue; end if;
      execute format('select max(%I) from public.%I',c.attname,t) into top;
      execute format('select last_value from %s',seq) into last;
      if top is not null and top>=last then perform setval(seq,top,true); end if;
    end loop;
  end loop;
  update data_restores set status='DONE',done_at=now(),result=res where id=j.id;
  select sum((value->>'restored')::int) into added from jsonb_each(res);
  insert into audit_log(user_id,user_code,action,module,next) select p_actor,user_code,'Backup restored: '||added||' records added','data',res from profiles where id=p_actor;
  perform bp_log_event('business_data_restored','critical',null,null,p_actor,null,jsonb_build_object('backup',j.backup_id,'source',j.source,'added',added));
  return res;
end $$;

create or replace function public.bp_restore_status(p_actor uuid,p_restore uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  perform bp_require_erase(p_actor);
  return (select jsonb_build_object('status',status,'result',result) from data_restores where id=p_restore and actor=p_actor);
end $$;

do $$ declare f text; begin foreach f in array array['bp_backup_tables()','bp_backup_store(uuid,text,jsonb,text,uuid)','bp_backup_check(uuid)','bp_backup_verify(uuid,uuid)',
  'bp_backup_list(uuid)','bp_backup_get(uuid,uuid)','bp_backup_downloaded(uuid,uuid)','bp_backup_match(uuid,text)','bp_restore_apply(jsonb)','bp_restore_records(uuid)',
  'bp_restore_preview(uuid,uuid,jsonb)','bp_restore_execute(uuid,uuid,text,uuid,jsonb)','bp_restore_status(uuid,uuid)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f); end loop;
  -- internal helpers are never callable directly
  revoke all on function public.bp_restore_apply(jsonb),public.bp_restore_records(uuid),public.bp_backup_check(uuid) from service_role;
end $$;
