// PUBLIC (no session): request password recovery, and complete first-time setup / approved recovery with a one-time code.
import { admin, serve, S, HttpError, rpc, limit, ipHash, checkPassword, hashCode, normCode, event } from "../_shared/core.ts";
serve(async (req, body) => {
  const action = S.str(body.action, "action", 30); const ip = await ipHash(req);
  if (action === "recovery-request") {
    const userId = S.str(body.userId, "User ID", 40);
    await limit("recovery", userId, ip, 3600, 3, 12);
    const type = S.str(body.type, "Request type", 20); if (!["FORGOT", "SETUP", "RECOVERY_CODE"].includes(type)) throw new HttpError(400, "VALIDATION", "Invalid request type.");
    await rpc("bp_request_login_help", { p_code: userId, p_proof: S.str(body.proof, "Phone number or full name", 60), p_type: type, p_ip: ip });
    // identical answer whether or not the ID exists
    return { ok: true, message: "If your details match an account, the Owner has been notified. They will give you a one-time code if they approve." };
  }
  if (action === "complete") {
    const userId = S.str(body.userId, "User ID", 40); const code = normCode(body.code);
    await limit("setup", userId, ip, 900, 10, 40);
    if (code.length !== 20) throw new HttpError(400, "INVALID_CODE", "Invalid or expired code.");
    const password = checkPassword(body.password, userId); // validated BEFORE the single-use code is consumed
    const hash = await hashCode(code);
    const r = (await rpc<any[]>("bp_redeem_login_code", { p_code: userId, p_hash: hash }))?.[0];
    if (!r?.ok) { await event("credential_code_rejected", "warn", r?.profile_id ?? null, userId.slice(0, 20), null, ip); throw new HttpError(400, "INVALID_CODE", "Invalid or expired code."); }
    const { error } = await admin.auth.admin.updateUserById(r.profile_id, { password, ban_duration: "none" });
    if (error) { await rpc("bp_restore_token", { p_profile: r.profile_id, p_hash: hash }); throw new HttpError(400, "WEAK_PASSWORD", "That password was not accepted. Choose a stronger one."); }
    await rpc("bp_finish_credential", { p_profile: r.profile_id, p_purpose: r.purpose }); // activates (SETUP), invalidates token, revokes all sessions, audits
    return { ok: true, purpose: r.purpose };
  }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
