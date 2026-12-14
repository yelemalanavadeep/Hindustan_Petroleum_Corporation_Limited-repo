-- 0018: additive. Validates the extra website-setting fields on every draft write (save, restore, import).
create or replace function public.bp_site_check_extras() returns trigger language plpgsql set search_path=public as $f$
declare g jsonb; i jsonb; v jsonb;
begin
  if coalesce(jsonb_typeof(new.doc->'hiddenCards'),'array')<>'array' or jsonb_array_length(coalesce(new.doc->'hiddenCards','[]'))>200
     or exists(select 1 from jsonb_array_elements(coalesce(new.doc->'hiddenCards','[]')) e where jsonb_typeof(e)<>'string' or char_length(e#>>'{}')>200) then raise exception 'Hidden cards list is invalid.'; end if;
  for g in select * from jsonb_array_elements(coalesce(new.doc->'nav','[]')) loop
    for i in select * from jsonb_array_elements(coalesce(g->'items','[]')) loop
      if coalesce(jsonb_typeof(i->'hide'),'boolean')<>'boolean' or coalesce(jsonb_typeof(i->'roles'),'array')<>'array'
         or not coalesce(i->'roles','[]') <@ '["OWNER","MANAGER","ACCOUNTANT","EMPLOYEE"]'::jsonb then raise exception 'Navigation visibility is invalid.'; end if;
    end loop;
  end loop;
  for v in select * from jsonb_array_elements(coalesce(new.doc->'sections','[]')) loop
    if char_length(coalesce(v->>'title',''))>120 or char_length(coalesce(v->>'body',''))>2000 then raise exception 'Section text is too long.'; end if;
  end loop;
  for v in select * from jsonb_array_elements(coalesce(new.doc->'buttons','[]')) loop
    if char_length(coalesce(v->>'match',''))>200 or coalesce(jsonb_typeof(v->'hide'),'boolean')<>'boolean' or coalesce(jsonb_typeof(v->'off'),'boolean')<>'boolean'
       or coalesce(v->>'order','0')!~'^-?\d{1,4}$' then raise exception 'Button settings are invalid.'; end if;
  end loop;
  return new;
end $f$;
drop trigger if exists site_draft_extras on public.site_draft;
create trigger site_draft_extras before insert or update on public.site_draft for each row execute function public.bp_site_check_extras();
