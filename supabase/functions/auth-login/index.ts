// User ID + password login. The ONLY door for password sign-in. Same answer for unknown ID, wrong password, inactive account and throttling.
import { serve, S, HttpError, rpc, limit, ipHash, passwordSignIn, event, aliasFor, trackSession, sessionIdOf } from "../_shared/core.ts";
const GENERIC = new HttpError(401, "INVALID_LOGIN", "Incorrect User ID or password.");
serve(async (req, body) => {
  const userId = S.str(body.userId, "User ID", 40); const password = typeof body.password === "string" ? body.password : "";
  if (!password || password.length > 200) throw GENERIC;
  const ip = await ipHash(req);
  try { await limit("login", userId, ip, 900, 8, 60); } catch (e) { await event("login_throttled", "warn", null, userId.slice(0, 20), null, ip); throw e; }
  const p0 = await rpc<any>("bp_profile_by_code", { p_code: userId }); const p = p0?.id ? p0 : null; // exact, case-insensitive match (no wildcards)
  const usable = p && p.status === "ACTIVE" && p.active && !p.must_change_password && p.login_alias;
  // Always perform one real password check (against a random alias when the ID is unknown) so timing does not reveal existence.
  const session = await passwordSignIn(usable ? p.login_alias : aliasFor(), password);
  if (!usable || !session) { await event("login_failed", "warn", p?.id ?? null, userId.slice(0, 20), null, ip, { reason: !p ? "unknown" : !usable ? p.status : "bad_password" }); throw GENERIC; }
  const sid = sessionIdOf(session.access_token);
  await Promise.all([ // independent bookkeeping
    rpc("bp_clear_failures", { p_kind: "login", p_subject: userId }),
    rpc("bp_record_login", { p_profile: p.id }),
    event("login_success", "info", p.id, p.user_code, p.id, ip),
    // session management: remember WHO signed in from WHERE (this request carries the browser's own User-Agent and address). It can never block a sign-in.
    sid ? trackSession(req, p.id, sid, "password").catch(() => null) : null,
  ]);
  return { session: { access_token: session.access_token, refresh_token: session.refresh_token, expires_at: session.expires_at },
    user: { id: p.id, userId: p.user_code, name: p.full_name, role: p.role, mfaRequired: !!p.mfa_required } };
});
