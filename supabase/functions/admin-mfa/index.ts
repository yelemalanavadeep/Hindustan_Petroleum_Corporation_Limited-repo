// Admin two-step verification support. TOTP enrolment/verification itself is Supabase Auth MFA (client SDK). This adds recovery codes and resets.
import { admin, serve, S, HttpError, rpc, authenticate, limit, ipHash, passwordSignIn, newCode, hashCode, event } from "../_shared/core.ts";
async function dropFactors(userId: string) {
  const { data } = await admin.auth.admin.mfa.listFactors({ userId });
  for (const f of data?.factors ?? []) await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId });
}
serve(async (req, body) => {
  const a = S.str(body.action, "action", 30);
  if (a === "recover") { // PUBLIC: lost authenticator. Needs User ID + password + an unused recovery code.
    const userId = S.str(body.userId, "User ID", 40); const ip = await ipHash(req);
    await limit("mfa", userId, ip, 900, 5, 20);
    const p0 = await rpc<any>("bp_profile_by_code", { p_code: userId }); const p = p0?.id ? p0 : null;
    const bad = new HttpError(400, "INVALID", "The details were not accepted.");
    const pw = typeof body.password === "string" ? body.password : "";
    if (!p || p.role !== "ADMIN" || p.status !== "ACTIVE" || !(await passwordSignIn(p.login_alias, pw))) { await event("mfa_recovery_failed", "warn", p?.id ?? null, userId.slice(0, 20), null, ip); throw bad; }
    if (!(await rpc<boolean>("bp_use_mfa_code", { p_profile: p.id, p_hash: await hashCode(body.code) }))) { await event("mfa_recovery_failed", "warn", p.id, null, null, ip); throw bad; }
    await dropFactors(p.id); await rpc("_bp_kill_sessions", { p_profile: p.id, p_block: false, p_wipe: false });
    await rpc("bp_account_audit", { p_actor: null, p_action: "MFA reset with recovery code (re-enrolment required)", p_target: p.id, p_detail: null });
    await event("mfa_recovered", "critical", p.id, null, null, ip);
    return { ok: true };
  }
  const ctx = await authenticate(req, { allowAal1: a === "status" });
  if (a === "status") return { codesLeft: ctx.profile.role === "ADMIN" ? await rpc<number>("bp_mfa_codes_left", { p_profile: ctx.id }) : 0, aal: ctx.aal };
  if (a === "recovery-codes") { // aal2 enforced by authenticate() because ADMIN accounts are mfa_required
    if (ctx.profile.role !== "ADMIN" || ctx.aal !== "aal2") throw new HttpError(403, "FORBIDDEN", "Not allowed.");
    const codes = Array.from({ length: 10 }, () => newCode(3)); await rpc("bp_store_mfa_codes", { p_actor: ctx.id, p_hashes: await Promise.all(codes.map(hashCode)) });
    return { codes }; // shown once, stored only as hashes
  }
  if (a === "reset-user") { // another administrator removes a locked-out admin's authenticator
    await ctx.require("platform.accounts"); const t = S.uuid(body.profileId, "Account"); if (t === ctx.id) throw new HttpError(400, "VALIDATION", "Use recovery codes for your own account.");
    if (!(await rpc<boolean>("bp_can_manage", { p_actor: ctx.id, p_target: t }))) throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); // resetting an Admin's authenticator needs platform.admins
    await dropFactors(t); await rpc("_bp_kill_sessions", { p_profile: t, p_block: false, p_wipe: false });
    await rpc("bp_account_audit", { p_actor: ctx.id, p_action: "MFA factors reset by administrator", p_target: t, p_detail: null }); await event("mfa_reset_by_admin", "critical", t, null, ctx.id, null);
    return { ok: true };
  }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
