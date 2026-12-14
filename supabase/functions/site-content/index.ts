// Website content management. ADMIN only (content.manage / content.publish, MFA-verified session). All validation is repeated in SQL (bp_site_validate).
// The browser never receives a secret key; the draft, history and publish all live in Supabase, so changes persist across devices.
import { serve, S, HttpError, rpc, authenticate } from "../_shared/core.ts";
const base = (v: unknown): number | null => (v === undefined || v === null ? null : S.int(v, "Draft version"));
const doc = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "VALIDATION", "Invalid website configuration.");
  if (JSON.stringify(v).length > 262144) throw new HttpError(400, "VALIDATION", "Website configuration is too large.");
  return v as Record<string, unknown>;
};
serve(async (req, body) => {
  const ctx = await authenticate(req);
  if (ctx.aal !== "aal2") throw new HttpError(403, "MFA_REQUIRED", "Two-step verification is required.");
  const a = S.str(body.action, "action", 20);
  const mng = async () => { await ctx.require("content.manage"); };
  const pub = async () => { await ctx.require("content.publish"); };
  const note = S.str(body.note, "Note", 300, false) || null;
  if (a === "get") { await mng(); return await rpc("bp_site_state", { p_actor: ctx.id }); }
  if (a === "save") { await mng(); return await rpc("bp_site_save_draft", { p_actor: ctx.id, p_doc: doc(body.doc), p_base: S.int(body.baseVersion, "Draft version") }); }
  if (a === "backup") { await mng(); return await rpc("bp_site_backup", { p_actor: ctx.id, p_note: note }); }
  if (a === "versions") { await mng(); return { versions: await rpc("bp_site_versions", { p_actor: ctx.id, p_limit: body.limit === undefined ? 50 : S.int(body.limit, "Limit") }) }; }
  if (a === "version") { await mng(); return await rpc("bp_site_version", { p_actor: ctx.id, p_id: S.int(body.id, "Version") }); }
  if (a === "publish") { await pub(); return await rpc("bp_site_publish", { p_actor: ctx.id, p_note: note, p_base: base(body.baseVersion) }); }
  if (a === "restore") { await pub(); return await rpc("bp_site_restore", { p_actor: ctx.id, p_id: S.int(body.id, "Version"), p_base: base(body.baseVersion) }); }
  if (a === "import") { await pub(); return await rpc("bp_site_import", { p_actor: ctx.id, p_doc: doc(body.doc), p_base: base(body.baseVersion) }); }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
