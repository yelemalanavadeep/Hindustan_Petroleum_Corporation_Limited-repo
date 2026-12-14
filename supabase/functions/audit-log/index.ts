// Lets a signed-in user record a small whitelist of client-side security events. Everything else is logged server-side by the function that acts.
import { serve, S, HttpError, authenticate, event, ipHash, limit } from "../_shared/core.ts";
const ALLOWED = new Set(["idle_logout", "mfa_enrolled", "mfa_verified", "mfa_failed", "session_restored"]);
serve(async (req, body) => {
  const ctx = await authenticate(req, { allowAal1: true }); const name = S.str(body.event, "event", 40);
  if (!ALLOWED.has(name)) throw new HttpError(400, "VALIDATION", "Unknown event.");
  const ip = await ipHash(req); await limit("auditlog", ctx.id, ip, 60, 30, 120);
  await event(name, name === "mfa_failed" ? "warn" : "info", ctx.id, ctx.profile.user_code, ctx.id, ip); return { ok: true };
});
