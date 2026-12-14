// Session verification, logout, password change, and SESSION MANAGEMENT for the signed-in user (list, history, suspicious activity, revoke one / all others).
import { admin, serve, S, HttpError, rpc, authenticate, checkPassword, limit, ipHash, passwordSignIn, event, freshMfa, trackSession, sessionIdOf, Ctx } from "../_shared/core.ts";
import { shapeList, shapeHistory, shapeAlerts } from "../_shared/sessions.ts";

// Step-up for ending sessions: an account with two-step verification must have entered an authenticator code in the last 5 minutes;
// any other account confirms its password. Without this, whoever holds a stolen session could lock the real owner out.
async function stepUp(ctx: Ctx, req: Request, body: Record<string, any>) {
  if (ctx.profile.mfa_required) {
    if (!freshMfa(ctx)) throw new HttpError(403, "MFA_STALE", "Enter a new code from your authenticator app and try again. Nothing was changed.");
    return;
  }
  const ip = await ipHash(req); await limit("session-pw", ctx.id, ip, 900, 10, 40);
  const pw = body.password;
  if (typeof pw !== "string" || !pw) throw new HttpError(400, "PASSWORD_REQUIRED", "Enter your password to confirm.");
  const { data: p } = await admin.from("profiles").select("login_alias").eq("id", ctx.id).single();
  if (pw.length > 72 || !p || !(await passwordSignIn(p.login_alias, pw, false))) {
    await event("session_stepup_failed", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(400, "WRONG_PASSWORD", "Password is incorrect. Nothing was changed.");
  }
}
const SESSION_ACTIONS = ["list-sessions", "session-history", "session-alerts", "revoke-session", "revoke-other-sessions"];
serve(async (req, body) => {
  const action = S.str(body.action, "action", 30);
  const ctx = await authenticate(req, { allowAal1: true });
  if (action === "me" || action === "verify") {
    const { data: perms } = await admin.from("permissions").select("key");
    // checked concurrently: one at a time made sign-in wait for ~30 database round trips in a row
    const reg = ctx.sessionId ? trackSession(req, ctx.id, ctx.sessionId).catch(() => null) : null; // sessions with no record yet (older, or the admin console's direct sign-in) get one now
    const keys: string[] = (perms ?? []).map((r: any) => r.key); const allowed = await Promise.all(keys.map((k) => ctx.has(k))); const out = keys.filter((_, i) => allowed[i]);
    await reg;
    const p = ctx.profile; // aal2 state is reported so the UI can show the MFA gate; every protected call re-checks it server-side
    return { user: { id: p.id, userId: p.user_code, name: p.full_name, role: p.role, mfaRequired: !!p.mfa_required, phone: p.phone ?? "" }, permissions: out, aal: ctx.aal };
  }
  if (action === "logout") {
    if (ctx.sessionId) await rpc("bp_session_mark", { p_profile: ctx.id, p_reason: "logout", p_by: ctx.id, p_session: ctx.sessionId }).catch(() => {});
    await admin.auth.admin.signOut(ctx.token, "local").catch(() => {});
    await event("logout", "info", ctx.id, ctx.profile.user_code, ctx.id, await ipHash(req));
    return { ok: true };
  }
  if (action === "change-password") {
    const ip = await ipHash(req); await limit("pwchange", ctx.profile.user_code, ip, 900, 6, 30);
    const current = typeof body.current === "string" ? body.current : ""; const next = checkPassword(body.password, ctx.profile.user_code);
    const { data: p } = await admin.from("profiles").select("login_alias").eq("id", ctx.id).single();
    if (!(await passwordSignIn(p!.login_alias, current, false))) { await event("password_change_failed", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(400, "WRONG_PASSWORD", "Current password is incorrect."); }
    if (current === next) throw new HttpError(400, "WEAK_PASSWORD", "Choose a different password.");
    const { error } = await admin.auth.admin.updateUserById(ctx.id, { password: next });
    if (error) throw new HttpError(400, "WEAK_PASSWORD", "That password was not accepted. Choose a stronger one.");
    await rpc("bp_session_mark", { p_profile: ctx.id, p_reason: "password_changed", p_by: ctx.id }).catch(() => {});
    await rpc("_bp_kill_sessions", { p_profile: ctx.id, p_block: false, p_wipe: false }); // every other (and this) session ends
    await rpc("bp_account_audit", { p_actor: ctx.id, p_action: "password changed by user", p_target: ctx.id, p_detail: null });
    await event("password_changed", "info", ctx.id, null, ctx.id, ip);
    const s = await passwordSignIn(p!.login_alias, next);
    const nsid = s ? sessionIdOf(s.access_token) : null; if (nsid) await trackSession(req, ctx.id, nsid, "password_change").catch(() => null);
    return { ok: true, session: s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at } : null, needsMfa: !!ctx.profile.mfa_required };
  }
  if (SESSION_ACTIONS.includes(action)) {
    if (ctx.profile.mfa_required && ctx.aal !== "aal2") throw new HttpError(403, "MFA_REQUIRED", "Two-step verification is required.");
    if (action === "list-sessions") {
      if (ctx.sessionId) await trackSession(req, ctx.id, ctx.sessionId).catch(() => null); // make sure THIS session has a record
      const r = await rpc("bp_session_list", { p_actor: ctx.id, p_target: ctx.id, p_current: ctx.sessionId });
      return { ...shapeList(r), currentId: ctx.sessionId, stepUp: ctx.profile.mfa_required ? "totp" : "password" };
    }
    if (action === "session-history") return { history: shapeHistory(await rpc("bp_session_history", { p_actor: ctx.id, p_target: ctx.id, p_limit: 100 })) };
    if (action === "session-alerts") return shapeAlerts(await rpc("bp_session_alerts", { p_actor: ctx.id, p_target: ctx.id, p_days: 30 }));
    if (action === "revoke-session") {
      const id = S.uuid(body.sessionId, "Session"); await stepUp(ctx, req, body);
      await rpc("bp_revoke_session", { p_actor: ctx.id, p_session: id });
      return { ok: true, current: id === ctx.sessionId };
    }
    if (!ctx.sessionId) throw new HttpError(400, "VALIDATION", "Your current session could not be identified. Sign in again."); // revoke-other-sessions
    await stepUp(ctx, req, body);
    return { ok: true, revoked: await rpc<number>("bp_revoke_other_sessions", { p_actor: ctx.id, p_keep: ctx.sessionId }) };
  }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
