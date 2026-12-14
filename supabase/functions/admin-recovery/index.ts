// Login help requests: list, approve (issues a single-use expiring code), reject, withdraw. Owner (staff only) or platform admin; SQL decides.
import { serve, S, HttpError, rpc, authenticate, newCode, hashCode } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req);
  if (ctx.profile.role !== "OWNER") await ctx.require("platform.recovery");
  const a = S.str(body.action, "action", 30);
  if (a === "list") return { requests: await rpc("bp_login_requests", { p_actor: ctx.id }) };
  if (a === "stats") return { stats: await rpc("bp_approval_stats", { p_actor: ctx.id }) };
  if (a === "center") return { requests: await rpc("bp_approval_center", { p_actor: ctx.id }) };
  const id = S.uuid(body.requestId, "Request");
  // Central Approval Center: decisions carry an admin comment and (for rejections / withdrawals) a required reason.
  if (a === "decide") {
    const approve = body.approve === true;
    const comment = S.str(body.comment, "Comment", 500, false);
    const reason = approve ? "" : S.str(body.reason, "Rejection reason", 500);
    const code = newCode();
    const r = await rpc<any>("bp_decide_approval", { p_actor: ctx.id, p_request: id, p_approve: approve, p_hash: await hashCode(code), p_comment: comment, p_reason: reason });
    return approve ? { userId: r.userId, purpose: r.purpose, code, expiresAt: new Date(Date.now() + r.minutes * 60000).toISOString() } : { ok: true };
  }
  if (a === "withdraw") { await rpc("bp_withdraw_approval", { p_actor: ctx.id, p_request: id, p_reason: S.str(body.reason, "Reason", 500) }); return { ok: true }; }
  if (a === "approve" || a === "reject") {
    const code = newCode(); // returned once to the approver; only its hash is stored, and it is never logged
    const r = await rpc<any>("bp_decide_login_request", { p_actor: ctx.id, p_request: id, p_approve: a === "approve", p_hash: await hashCode(code) });
    return a === "approve" ? { userId: r.userId, purpose: r.purpose, code, expiresAt: new Date(Date.now() + r.minutes * 60000).toISOString() } : { ok: true };
  }
  if (a === "cancel") { await rpc("bp_cancel_recovery", { p_actor: ctx.id, p_request: id }); return { ok: true }; }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
