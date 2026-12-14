# Part 2 - Backend (migration 0016 + Edge Function `site-content`)
Deploy: `supabase db push` then `supabase functions deploy site-content --no-verify-jwt`.
Tables: site_draft (1 row, optimistic version), site_versions (append-only history: INITIAL/PUBLISH/BACKUP/PRE_RESTORE/RESTORE/IMPORT), site_published (public, hidden items stripped).
Doc shape: {content:{key:text}, pages:[{slug,title,visible,sort}], nav:[{id,label,visible,sort,items:[{id,label,target,visible,sort}]}], buttons:[{id,label,target,style,visible}], sections:[{id,page,kind,visible,sort}]}.
Actions: get, save(doc,baseVersion), backup, versions, version(id), publish(baseVersion,note), restore(id,baseVersion), import(doc,baseVersion).
Audit: existing audit_log, module 'Website'. Permissions content.manage / content.publish: locked, ADMIN only. Stale edits return 409 STALE.
