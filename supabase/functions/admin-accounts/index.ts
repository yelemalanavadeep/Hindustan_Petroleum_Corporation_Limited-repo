// Account administration. Authorization is checked here AND inside every bp_* SQL function.
import { admin, serve, S, HttpError, rpc, authenticate, requireAny, newCode, hashCode, aliasFor, checkPassword, freshMfa } from "../_shared/core.ts";
import { shapeList, shapeHistory, shapeAlerts } from "../_shared/sessions.ts";
const SETUP_TTL_MIN = 72 * 60;
const ROLES = ["OWNER", "MANAGER", "ACCOUNTANT", "EMPLOYEE", "ADMIN"];
serve(async (req, body) => {
  const ctx = await authenticate(req);
  const a = S.str(body.action, "action", 30);
  // Session monitoring (read only). One account: your own, one you manage, or any with platform.security. All accounts: platform.security AND a two-step (aal2) session.
  // bp_session_* re-checks all of this in SQL.
  if (["list-sessions", "session-history", "session-alerts"].includes(a)) {
    const t = body.profileId === undefined || body.profileId === null || body.profileId === "" ? null : S.uuid(body.profileId, "Account");
    if (t === null) { await ctx.require("platform.security"); if (ctx.aal !== "aal2") throw new HttpError(403, "MFA_REQUIRED", "Two-step verification is required."); }
    else if (t !== ctx.id && !(await ctx.has("platform.security"))) await requireAny(ctx, ["platform.accounts", "accounts.manage_staff"]);
    if (a === "list-sessions") return { ...shapeList(await rpc("bp_session_list", { p_actor: ctx.id, p_target: t, p_current: ctx.sessionId })), currentId: ctx.sessionId };
    if (a === "session-history") return { history: shapeHistory(await rpc("bp_session_history", { p_actor: ctx.id, p_target: t, p_limit: 200 })) };
    return shapeAlerts(await rpc("bp_session_alerts", { p_actor: ctx.id, p_target: t, p_days: 30 }));
  }
  await requireAny(ctx, ["platform.accounts", "accounts.manage_staff"]);
  // ending someone's sessions: an account with two-step verification (every Admin) must have entered an authenticator code in the last 5 minutes
  const freshOrStop = () => { if (ctx.profile.mfa_required && !freshMfa(ctx)) throw new HttpError(403, "MFA_STALE", "Enter a new code from your authenticator app and try again. Nothing was changed."); };
  const issue = async (target: string) => {
    const code = newCode(); await rpc("bp_issue_token", { p_actor: ctx.id, p_target: target, p_purpose: "SETUP", p_hash: await hashCode(code), p_ttl_min: SETUP_TTL_MIN, p_request: null });
    return { code, expiresAt: new Date(Date.now() + SETUP_TTL_MIN * 60000).toISOString() };
  };
  if (a === "next-id") { const r = S.str(body.role, "Role", 12, false) || "EMPLOYEE"; if (!ROLES.includes(r)) throw new HttpError(400, "VALIDATION", "Invalid role."); return { id: await rpc("bp_suggest_code", { p_role: r }) }; }
  if (a === "create") {
    const role = S.str(body.role, "Role", 12); if (!ROLES.includes(role)) throw new HttpError(400, "VALIDATION", "Invalid role.");
    const name = S.str(body.name, "Name", 60); const code = !body.userId ? null : S.userId(body.userId); // blank = generated (EMP001, MGR001, ADMIN002 ...)
    const phone = S.str(body.phone, "Phone", 20, false); const shift = S.str(body.shift, "Shift", 12, false) || "Morning";
    if (!["Morning", "Afternoon", "Night"].includes(shift)) throw new HttpError(400, "VALIDATION", "Invalid shift.");
    // optional: the administrator chooses the password right now (account becomes ACTIVE at once). Without it, a one-time setup code is issued.
    const pw = body.password === undefined || body.password === null || body.password === "" ? null : checkPassword(body.password, code ?? "");
    // the Auth user gets a random password nobody knows; the real password is created by the person through the setup code
    const alias = aliasFor(); const rnd = crypto.getRandomValues(new Uint8Array(32)); const throwaway = Array.from(rnd, (b) => b.toString(16).padStart(2, "0")).join("") + "Aa1";
    const { data: u, error } = await admin.auth.admin.createUser({ email: alias, password: throwaway, email_confirm: true, ban_duration: "none" });
    if (error || !u.user) throw new HttpError(500, "INTERNAL", "Could not create the account.");
    try {
      const userId = await rpc<string>("bp_create_account", { p_actor: ctx.id, p_auth_id: u.user.id, p_code: code, p_name: name, p_role: role, p_alias: alias, p_phone: phone || null, p_shift: shift });
      if (pw !== null && !pw.toLowerCase().includes(userId.toLowerCase())) {
        const { error: pe } = await admin.auth.admin.updateUserById(u.user.id, { password: pw, ban_duration: "none" });
        if (!pe) { await rpc("bp_finish_credential", { p_profile: u.user.id, p_purpose: "SETUP" }); return { userId, id: u.user.id, active: true }; }
      }
      return { userId, id: u.user.id, setup: await issue(u.user.id), ...(pw !== null ? { warning: "The password could not be applied, so a one-time setup code was issued instead." } : {}) };
    } catch (e) { await admin.auth.admin.deleteUser(u.user.id).catch(() => {}); throw e; }
  }
  const target = S.uuid(body.profileId, "Account");
  if (a === "update") { await rpc("bp_update_account", { p_actor: ctx.id, p_target: target, p_name: body.name ? S.str(body.name, "Name", 60) : null, p_phone: body.phone === undefined || body.phone === null ? null : S.str(body.phone, "Phone", 20, false), p_shift: body.shift ? S.str(body.shift, "Shift", 12) : null, p_role: body.role ? S.str(body.role, "Role", 12) : null }); return { ok: true }; }
  if (a === "set-status") { const st = S.str(body.status, "Status", 10); await rpc("bp_set_status", { p_actor: ctx.id, p_target: target, p_status: st }); return { ok: true }; }
  if (a === "issue-setup") {
    const { data: t } = await admin.from("profiles").select("status").eq("id", target).maybeSingle(); if (!t) throw new HttpError(404, "NOT_FOUND", "Account not found.");
    if (t.status !== "PENDING_SETUP") await rpc("bp_reset_to_setup", { p_actor: ctx.id, p_target: target });
    return { setup: await issue(target) };
  }
  if (a === "set-password") {
    const { data: t } = await admin.from("profiles").select("user_code,role,status").eq("id", target).maybeSingle(); if (!t) throw new HttpError(404, "NOT_FOUND", "Account not found.");
    if (target === ctx.id) throw new HttpError(400, "VALIDATION", "Use Change Password for your own account.");
    if (!(await rpc<boolean>("bp_can_manage", { p_actor: ctx.id, p_target: target }))) throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); // Admin targets need platform.admins; Owners only manage staff
    if (!["PENDING_SETUP", "ACTIVE", "DISABLED"].includes(t.status)) throw new HttpError(400, "VALIDATION", "This account has no login. Create a new account instead.");
    const pw = checkPassword(body.password, t.user_code);
    const { error } = await admin.auth.admin.updateUserById(target, { password: pw, ban_duration: "none" });
    if (error) throw new HttpError(400, "WEAK_PASSWORD", "That password was not accepted. Choose a stronger one.");
    await rpc("bp_finish_credential", { p_profile: target, p_purpose: t.status === "PENDING_SETUP" ? "SETUP" : "RESET" }); // clears must-change flag, ends old sessions
    await rpc("bp_account_audit", { p_actor: ctx.id, p_action: "password set by administrator", p_target: target, p_detail: null });
    return { ok: true, userId: t.user_code };
  }
  if (a === "details") return { details: await rpc("bp_account_details", { p_actor: ctx.id, p_target: target }) };
  if (a === "restore") { await rpc("bp_restore_account", { p_actor: ctx.id, p_target: target }); return { setup: await issue(target) }; }   // back to "setup pending" + new one-time code
  if (a === "revoke-session") { freshOrStop(); await rpc("bp_revoke_session", { p_actor: ctx.id, p_session: S.uuid(body.sessionId, "Session") }); return { ok: true }; }
  if (a === "revoke-sessions") { freshOrStop(); await rpc("bp_revoke_sessions", { p_actor: ctx.id, p_target: target }); return { ok: true }; }
  if (a === "change-user-id") { const old = await rpc<string>("bp_change_user_code", { p_actor: ctx.id, p_target: target, p_new: S.userId(body.newId) }); return { oldId: old, newId: S.userId(body.newId) }; }
  if (a === "delete-login") { await rpc("bp_delete_login", { p_actor: ctx.id, p_target: target, p_remove_access: false }); return { ok: true }; }
  if (a === "remove-access") { await rpc("bp_delete_login", { p_actor: ctx.id, p_target: target, p_remove_access: true }); return { ok: true }; }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
