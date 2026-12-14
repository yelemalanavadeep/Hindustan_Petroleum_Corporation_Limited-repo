-- 0017: additive. Lets website settings store hidden dashboard cards. Safe to re-run.
create or replace function public.bp_site_validate(p jsonb) returns void language plpgsql immutable set search_path=public as $f$
declare k text; v jsonb; g jsonb; i jsonb; ids text[]; slugs text[]; gi text[]; ii text[];
  idre constant text:='^[a-z0-9_-]{1,40}$';
begin
  if p is null or jsonb_typeof(p)<>'object' then raise exception 'Invalid website configuration.'; end if;
  if octet_length(p::text)>262144 then raise exception 'Website configuration is too large (256 KB max).'; end if;
  for k in select jsonb_object_keys(p) loop if k not in('content','pages','nav','buttons','sections','hiddenCards') then raise exception 'Unknown part: %',k; end if; end loop;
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

create or replace function public.bp_site_public_doc(p jsonb) returns jsonb language sql immutable set search_path=public as $f$
  select jsonb_build_object(
   'hiddenCards',coalesce(p->'hiddenCards','[]'::jsonb),
   'content',coalesce(p->'content','{}'::jsonb),
   'pages',coalesce((select jsonb_agg(e order by coalesce((e->>'sort')::int,0)) from jsonb_array_elements(coalesce(p->'pages','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb),
   'nav',coalesce((select jsonb_agg(jsonb_set(g,'{items}',coalesce((select jsonb_agg(i order by coalesce((i->>'sort')::int,0)) from jsonb_array_elements(coalesce(g->'items','[]'::jsonb)) i where (i->>'visible')::boolean),'[]'::jsonb)) order by coalesce((g->>'sort')::int,0))
            from jsonb_array_elements(coalesce(p->'nav','[]'::jsonb)) g where (g->>'visible')::boolean),'[]'::jsonb),
   'buttons',coalesce((select jsonb_agg(e) from jsonb_array_elements(coalesce(p->'buttons','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb),
   'sections',coalesce((select jsonb_agg(e order by (e->>'sort')::int) from jsonb_array_elements(coalesce(p->'sections','[]'::jsonb)) e where (e->>'visible')::boolean),'[]'::jsonb)) $f$;
