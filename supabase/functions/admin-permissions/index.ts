import { serve, S, HttpError, rpc, authenticate } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await ctx.require("platform.permissions");
  const a = S.str(body.action, "action", 30);
  if (a === "set-role-permission") { await rpc("bp_set_role_permission", { p_actor: ctx.id, p_role: S.str(body.role, "Role", 12), p_perm: S.str(body.permission, "Permission", 60), p_allow: body.allow === true }); return { ok: true }; }
  if (a === "set-overrides") {
    const ch = body.changes; if (!ch || typeof ch !== "object" || Array.isArray(ch) || Object.keys(ch).length > 40) throw new HttpError(400, "VALIDATION", "Invalid changes.");
    for (const v of Object.values(ch)) if (v !== true && v !== false && v !== null) throw new HttpError(400, "VALIDATION", "Invalid changes.");
    await rpc("bp_set_overrides", { p_actor: ctx.id, p_target: S.uuid(body.profileId, "Account"), p_changes: ch }); return { ok: true };
  }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
