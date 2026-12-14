-- 0016_site_content.sql : dynamic website content management (additive only; no existing table, policy, function or permission is changed).
-- Model: ONE draft document (pages, text content, navigation groups+items, buttons, sections: visibility + order), immutable version history
-- (publishes, backups, pre-restore snapshots, imports), and ONE published document that anonymous visitors may read.
-- Writes: Edge Function `site-content` -> bp_site_* (service_role only, re-checks permission, audits into the existing audit_log, module 'Website').
-- Permissions content.manage / content.publish are LOCKED and granted to ADMIN only. Owner/Manager/Accountant/Employee permissions are untouched.
-- Safe to run more than once.

-- ============================================================ 1. permissions (ADMIN only)
insert into public.permissions(key,label,locked) values
 ('content.manage','Website content: view and edit the draft, create backups',true),
 ('content.publish','Website content: publish, restore, import',true) on conflict do nothing;
insert into public.role_permissions(role,permission) values ('ADMIN','content.manage'),('ADMIN','content.publish') on conflict do nothing;

-- ============================================================ 2. tables
create table if not exists public.site_draft(
  id int primary key check(id=1), doc jsonb not null, version int not null default 1,
  updated_by uuid references public.profiles(id), updated_at timestamptz not null default now());
create table if not exists public.site_versions(
  id bigserial primary key, kind text not null check(kind in('INITIAL','PUBLISH','BACKUP','PRE_RESTORE','RESTORE','IMPORT')),
  doc jsonb not null, note text check(char_length(note)<=300), source_version bigint references public.site_versions(id),
  draft_version int, created_by uuid references public.profiles(id), created_at timestamptz not null default now());
create index if not exists site_versions_created_idx on public.site_versions(created_at desc);
create table if not exists public.site_published(
  id int primary key check(id=1), version_id bigint not null references public.site_versions(id), doc jsonb not null,
  published_by uuid references public.profiles(id), published_at timestamptz not null default now());

-- history is append-only (same trigger the financial tables use)
drop trigger if exists site_versions_immutable on public.site_versions;
create trigger site_versions_immutable before update or delete on public.site_versions for each row execute function public.block_mutation();

-- ============================================================ 3. validation (authoritative; the browser is never trusted)
create or replace function public.bp_site_target_ok(t text) returns boolean language sql immutable as $f$
  select t is not null and (t ~ '^#/[A-Za-z0-9/_-]{0,100}$' or t ~ '^/[A-Za-z0-9/_.-]{0,100}$' or t ~ '^https://[^\s<>"'']{1,300}$'
    or t ~ '^tel:\+?[0-9]{5,15}$' or t ~ '^mailto:[^\s<>"'']{3,100}$') $f$;   -- no javascript:, data: or http:

create or replace function public.bp_site_validate(p jsonb) returns void language plpgsql immutable set search_path=public as $f$
declare k text; v jsonb; g jsonb; i jsonb; ids text[]; slugs text[]; gi text[]; ii text[];
  idre constant text:='^[a-z0-9_-]{1,40}$';
begin
  if p is null or jsonb_typeof(p)<>'object' then raise exception 'Invalid website configuration.'; end if;
  if octet_length(p::text)>262144 then raise exception 'Website configuration is too large (256 KB max).'; end if;
  for k in select jsonb_object_keys(p) loop if k not in('content','pages','nav','buttons','sections') then raise exception 'Unknown part: %',k; end if; end loop;
  -- content: flat key -> text
  if p?'content' then
    if jsonb_typeof(p->'content')<>'object' then raise exception 'Content must be an object.'; end if;
    if (select count(*) from jsonb_object_keys(p->'content'))>300 then raise exception 'Too many content entries.'; end if;
    for k,v in select * from jsonb_each(p->'content') loop
      if k !~ '^[a-z0-9_.-]{1,60}$' then raise exception 'Invalid content key: %',left(k,40); end if;
      if jsonb_typeof(v)<>'string' or char_length(v#>>'{}')>2000 then raise exception 'Content "%" must be text of at most 2000 characters.',k; end if;
    end loop;
  end if;
  -- pages
  if p?'pages' then
    if jsonb_typeof(p->'pages')<>'array' or jsonb_array_length(p->'pages')>50 then raise exception 'Pages must be a list of at most 50.'; end if;
    slugs:='{}';
    for v in select * from jsonb_array_elements(p->'pages') loop
      if jsonb_typeof(v)<>'object' or coalesce(v->>'slug','')!~'^[a-z0-9-]{1,40}$' or v->>'slug'=any(slugs) then raise exception 'Each page needs a unique slug (a-z, 0-9, -).'; end if;
      slugs:=slugs||(v->>'slug');
      if coalesce(trim(v->>'title'),'')='' or char_length(v->>'title')>120 then raise exception 'Page "%" needs a title (max 120).',v->>'slug'; end if;
      if coalesce(jsonb_typeof(v->'visible'),'')<>'boolean' or (v?'sort' and coalesce(v->>'sort','')!~'^-?\d{1,6}$') then raise exception 'Page "%": visible must be true/false and sort a whole number.',v->>'slug'; end if;
    end loop;
  end if;
  -- navigation groups and items
  if p?'nav' then
    if jsonb_typeof(p->'nav')<>'array' or jsonb_array_length(p->'nav')>20 then raise exception 'Navigation must be a list of at most 20 groups.'; end if;
    gi:='{}'; ii:='{}';
    for g in select * from jsonb_array_elements(p->'nav') loop
      if jsonb_typeof(g)<>'object' or coalesce(g->>'id','')!~idre or g->>'id'=any(gi) then raise exception 'Each navigation group needs a unique id.'; end if;
      gi:=gi||(g->>'id');
      if coalesce(trim(g->>'label'),'')='' or char_length(g->>'label')>60 or coalesce(jsonb_typeof(g->'visible'),'')<>'boolean' or (g?'sort' and coalesce(g->>'sort','')!~'^-?\d{1,6}$') then raise exception 'Navigation group "%" is invalid.',g->>'id'; end if;
      if g?'items' then
        if jsonb_typeof(g->'items')<>'array' or jsonb_array_length(g->'items')>50 then raise exception 'A group may hold at most 50 items.'; end if;
        for i in select * from jsonb_array_elements(g->'items') loop
          if jsonb_typeof(i)<>'object' or coalesce(i->>'id','')!~idre or i->>'id'=any(ii) then raise exception 'Each navigation item needs a unique id.'; end if;
          ii:=ii||(i->>'id');
          if coalesce(trim(i->>'label'),'')='' or char_length(i->>'label')>60 or coalesce(jsonb_typeof(i->'visible'),'')<>'boolean' or (i?'sort' and coalesce(i->>'sort','')!~'^-?\d{1,6}$') or not bp_site_target_ok(i->>'target') then
            raise exception 'Navigation item "%" is invalid (label, visibility, order or link).',i->>'id'; end if;
        end loop;
      end if;
    end loop;
  end if;
  -- buttons
  if p?'buttons' then
    if jsonb_typeof(p->'buttons')<>'array' or jsonb_array_length(p->'buttons')>50 then raise exception 'Buttons must be a list of at most 50.'; end if;
    ids:='{}';
    for v in select * from jsonb_array_elements(p->'buttons') loop
      if jsonb_typeof(v)<>'object' or coalesce(v->>'id','')!~idre or v->>'id'=any(ids) then raise exception 'Each button needs a unique id.'; end if;
      ids:=ids||(v->>'id');
      if coalesce(trim(v->>'label'),'')='' or char_length(v->>'label')>60 or coalesce(jsonb_typeof(v->'visible'),'')<>'boolean' or not bp_site_target_ok(v->>'target')
         or coalesce(v->>'style','primary') not in('primary','secondary','gold','link') then raise exception 'Button "%" is invalid.',v->>'id'; end if;
    end loop;
  end if;
  -- sections (visibility + ordering per page)
  if p?'sections' then
    if jsonb_typeof(p->'sections')<>'array' or jsonb_array_length(p->'sections')>200 then raise exception 'Sections must be a list of at most 200.'; end if;
    ids:='{}';
    for v in select * from jsonb_array_elements(p->'sections') loop
      if jsonb_typeof(v)<>'object' or coalesce(v->>'id','')!~idre or v->>'id'=any(ids) then raise exception 'Each section needs a unique id.'; end if;
      ids:=ids||(v->>'id');
      if coalesce(v->>'page','')!~'^[a-z0-9-]{1,40}$' or coalesce(v->>'kind','')!~'^[a-z0-9_-]{1,30}$' or coalesce(jsonb_typeof(v->'visible'),'')<>'boolean' or coalesce(v->>'sort','')!~'^-?\d{1,6}$' then
        raise exception 'Section "%" is invalid.',v->>'id'; end if;
    end loop;
  end if;
end $f$;

-- what visitors may see: hidden pages/groups/items/buttons/sections are removed, the rest is ordered
create or replace function public.bp_site_public_doc(p jsonb) returns jsonb language sql immutable set search_path=public as $f$
  select jsonb_build_object(
   'content',coalesce(p->'content','{}'::jsonb),
   'pages',coalesce((select jsonb_agg(e order by coalesce((e->>'sort')::int,0)) from jsonb_array_elements(coalesce(p->'pages','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb),
   'nav',coalesce((select jsonb_agg(jsonb_set(g,'{items}',coalesce((select jsonb_agg(i order by coalesce((i->>'sort')::int,0)) from jsonb_array_elements(coalesce(g->'items','[]'::jsonb)) i where (i->>'visible')::boolean),'[]'::jsonb)) order by coalesce((g->>'sort')::int,0))
            from jsonb_array_elements(coalesce(p->'nav','[]'::jsonb)) g where (g->>'visible')::boolean),'[]'::jsonb),
   'buttons',coalesce((select jsonb_agg(e) from jsonb_array_elements(coalesce(p->'buttons','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb),
   'sections',coalesce((select jsonb_agg(e order by (e->>'sort')::int) from jsonb_array_elements(coalesce(p->'sections','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb)) $f$;

-- ============================================================ 4. seed (defaults mirror src/content/defaults.ts; the UI also falls back to them)
do $f$ declare d jsonb:='{"content":{"brand.name":"BHARATH PETROLEUM","login.title":"BHARATH PETROLEUM"},"pages":[],"nav":[],"buttons":[],"sections":[]}'; vid bigint;
begin
  if not exists(select 1 from site_draft) then
    insert into site_draft(id,doc) values(1,d);
    insert into site_versions(kind,doc,note,draft_version) values('INITIAL',d,'Initial content',1) returning id into vid;
    insert into site_published(id,version_id,doc) values(1,vid,bp_site_public_doc(d));
  end if;
end $f$;

-- ============================================================ 5. backend functions (service_role only; each re-checks the permission for the verified actor)
create or replace function public.bp_site_state(p_actor uuid) returns jsonb language plpgsql stable security definer set search_path=public as $f$
begin perform bp_require(p_actor,'content.manage');
  return (select jsonb_build_object('draft',d.doc,'draftVersion',d.version,'draftUpdatedAt',d.updated_at,'publishedVersionId',pb.version_id,'publishedAt',pb.published_at,
    'canPublish',bp_has_perm(p_actor,'content.publish')) from site_draft d, site_published pb); end $f$;

create or replace function public.bp_site_save_draft(p_actor uuid,p_doc jsonb,p_base int) returns jsonb language plpgsql security definer set search_path=public as $f$
declare cur site_draft;
begin perform bp_require(p_actor,'content.manage'); perform bp_site_validate(p_doc);
  select * into cur from site_draft where id=1 for update;
  if cur.version<>p_base then raise exception 'The draft was changed in another session. Reload it and try again.' using errcode='40001'; end if;
  update site_draft set doc=p_doc,version=version+1,updated_by=p_actor,updated_at=now() where id=1;
  perform bp_log(p_actor,'Website draft saved','Website',jsonb_build_object('version',cur.version),jsonb_build_object('version',cur.version+1));
  return jsonb_build_object('draftVersion',cur.version+1); end $f$;

create or replace function public.bp_site_publish(p_actor uuid,p_note text,p_base int) returns jsonb language plpgsql security definer set search_path=public as $f$
declare cur site_draft; vid bigint;
begin perform bp_require(p_actor,'content.publish');
  select * into cur from site_draft where id=1 for update;
  if p_base is not null and cur.version<>p_base then raise exception 'The draft changed since you last loaded it. Reload and review before publishing.' using errcode='40001'; end if;
  perform bp_site_validate(cur.doc);
  insert into site_versions(kind,doc,note,draft_version,created_by) values('PUBLISH',cur.doc,left(p_note,300),cur.version,p_actor) returning id into vid;
  update site_published set version_id=vid,doc=bp_site_public_doc(cur.doc),published_by=p_actor,published_at=now() where id=1;
  perform bp_log(p_actor,'Website published','Website',null,jsonb_build_object('versionId',vid,'draftVersion',cur.version));
  return jsonb_build_object('versionId',vid); end $f$;

create or replace function public.bp_site_backup(p_actor uuid,p_note text) returns jsonb language plpgsql security definer set search_path=public as $f$
declare cur site_draft; vid bigint;
begin perform bp_require(p_actor,'content.manage');
  select * into cur from site_draft where id=1;
  insert into site_versions(kind,doc,note,draft_version,created_by) values('BACKUP',cur.doc,left(p_note,300),cur.version,p_actor) returning id into vid;
  perform bp_log(p_actor,'Website backup created','Website',null,jsonb_build_object('versionId',vid));
  return jsonb_build_object('versionId',vid); end $f$;

create or replace function public.bp_site_versions(p_actor uuid,p_limit int default 50) returns jsonb language plpgsql stable security definer set search_path=public as $f$
begin perform bp_require(p_actor,'content.manage');
  return coalesce((select jsonb_agg(x order by x.id desc) from (select v.id,v.kind,v.note,v.draft_version as "draftVersion",v.source_version as "sourceVersion",v.created_at as "createdAt",p.user_code as "createdBy",
     (select version_id from site_published)=v.id as live from site_versions v left join profiles p on p.id=v.created_by order by v.id desc limit least(greatest(coalesce(p_limit,50),1),200)) x),'[]'::jsonb); end $f$;

create or replace function public.bp_site_version(p_actor uuid,p_id bigint) returns jsonb language plpgsql stable security definer set search_path=public as $f$
declare r site_versions;
begin perform bp_require(p_actor,'content.manage');
  select * into r from site_versions where id=p_id; if not found then raise exception 'Version not found.'; end if;
  return jsonb_build_object('id',r.id,'kind',r.kind,'note',r.note,'createdAt',r.created_at,'doc',r.doc); end $f$;

-- restore: the CURRENT draft is snapshotted first (PRE_RESTORE), then the chosen version becomes the draft. Nothing goes live until publish.
create or replace function public.bp_site_restore(p_actor uuid,p_id bigint,p_base int) returns jsonb language plpgsql security definer set search_path=public as $f$
declare cur site_draft; src site_versions; pre bigint;
begin perform bp_require(p_actor,'content.publish');
  select * into src from site_versions where id=p_id; if not found then raise exception 'Version not found.'; end if;
  perform bp_site_validate(src.doc);
  select * into cur from site_draft where id=1 for update;
  if p_base is not null and cur.version<>p_base then raise exception 'The draft changed since you last loaded it. Reload and try again.' using errcode='40001'; end if;
  insert into site_versions(kind,doc,note,draft_version,created_by) values('PRE_RESTORE',cur.doc,'Automatic snapshot before restoring version '||p_id,cur.version,p_actor) returning id into pre;
  update site_draft set doc=src.doc,version=version+1,updated_by=p_actor,updated_at=now() where id=1;
  insert into site_versions(kind,doc,note,source_version,draft_version,created_by) values('RESTORE',src.doc,'Restored version '||p_id,p_id,cur.version+1,p_actor);
  perform bp_log(p_actor,'Website version restored to draft','Website',null,jsonb_build_object('restored',p_id,'snapshot',pre));
  return jsonb_build_object('draftVersion',cur.version+1,'snapshotId',pre); end $f$;

-- import a JSON backup file (validated exactly like an edit); same safety snapshot, lands in the draft only
create or replace function public.bp_site_import(p_actor uuid,p_doc jsonb,p_base int) returns jsonb language plpgsql security definer set search_path=public as $f$
declare cur site_draft; pre bigint;
begin perform bp_require(p_actor,'content.publish'); perform bp_site_validate(p_doc);
  select * into cur from site_draft where id=1 for update;
  if p_base is not null and cur.version<>p_base then raise exception 'The draft changed since you last loaded it. Reload and try again.' using errcode='40001'; end if;
  insert into site_versions(kind,doc,note,draft_version,created_by) values('PRE_RESTORE',cur.doc,'Automatic snapshot before import',cur.version,p_actor) returning id into pre;
  update site_draft set doc=p_doc,version=version+1,updated_by=p_actor,updated_at=now() where id=1;
  insert into site_versions(kind,doc,note,draft_version,created_by) values('IMPORT',p_doc,'Imported from backup file',cur.version+1,p_actor);
  perform bp_log(p_actor,'Website backup imported to draft','Website',null,jsonb_build_object('snapshot',pre));
  return jsonb_build_object('draftVersion',cur.version+1,'snapshotId',pre); end $f$;

revoke all on function public.bp_site_target_ok(text),public.bp_site_validate(jsonb),public.bp_site_public_doc(jsonb),public.bp_site_state(uuid),public.bp_site_save_draft(uuid,jsonb,int),
  public.bp_site_publish(uuid,text,int),public.bp_site_backup(uuid,text),public.bp_site_versions(uuid,int),public.bp_site_version(uuid,bigint),public.bp_site_restore(uuid,bigint,int),public.bp_site_import(uuid,jsonb,int) from public,anon,authenticated;
grant execute on function public.bp_site_target_ok(text),public.bp_site_validate(jsonb),public.bp_site_public_doc(jsonb),public.bp_site_state(uuid),public.bp_site_save_draft(uuid,jsonb,int),
  public.bp_site_publish(uuid,text,int),public.bp_site_backup(uuid,text),public.bp_site_versions(uuid,int),public.bp_site_version(uuid,bigint),public.bp_site_restore(uuid,bigint,int),public.bp_site_import(uuid,jsonb,int) to service_role;

-- ============================================================ 6. RLS (reads only; browsers have NO write grants)
alter table public.site_draft enable row level security; alter table public.site_versions enable row level security; alter table public.site_published enable row level security;
revoke all on public.site_draft,public.site_versions,public.site_published from anon,authenticated;
grant select on public.site_published to anon,authenticated;                 -- the live website content is public by design
grant select on public.site_draft,public.site_versions to authenticated;     -- drafts/history: content.manage + MFA only
drop policy if exists sp_read on public.site_published; create policy sp_read on public.site_published for select to anon,authenticated using (true);
drop policy if exists sd_read on public.site_draft; create policy sd_read on public.site_draft for select to authenticated using ((select is_live()) and (select has_permission('content.manage')));
drop policy if exists sv_read on public.site_versions; create policy sv_read on public.site_versions for select to authenticated using ((select is_live()) and (select has_permission('content.manage')));
drop policy if exists sd_aal2 on public.site_draft; create policy sd_aal2 on public.site_draft as restrictive for select to authenticated using ((select bp_is_aal2()));
drop policy if exists sv_aal2 on public.site_versions; create policy sv_aal2 on public.site_versions as restrictive for select to authenticated using ((select bp_is_aal2()));
