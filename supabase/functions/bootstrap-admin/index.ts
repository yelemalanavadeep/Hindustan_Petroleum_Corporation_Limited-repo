// ONE-TIME creation of the first platform administrator. Needs the BOOTSTRAP_TOKEN function secret; refuses once any ADMIN exists. Remove the secret afterwards.
import { admin, serve, S, HttpError, rpc, newCode, hashCode, aliasFor, timingSafeEqual, ipHash, limit } from "../_shared/core.ts";
serve(async (req, body) => {
  const secret = Deno.env.get("BOOTSTRAP_TOKEN") ?? ""; const given = req.headers.get("x-bootstrap-token") ?? "";
  await limit("bootstrap", "global", await ipHash(req), 3600, 10, 10);
  if (secret.length < 32 || !timingSafeEqual(secret, given)) throw new HttpError(403, "FORBIDDEN", "Not allowed.");
  const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "ADMIN");
  if ((count ?? 0) > 0) throw new HttpError(409, "ALREADY_DONE", "An administrator already exists.");
  const userId = S.userId(body.userId), name = S.str(body.name, "Name", 60); const alias = aliasFor();
  const tmp = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("") + "Aa1";
  const { data: u, error } = await admin.auth.admin.createUser({ email: alias, password: tmp, email_confirm: true });
  if (error || !u.user) throw new HttpError(500, "INTERNAL", "Could not create the account.");
  try {
    const { error: e2 } = await admin.from("profiles").insert({ id: u.user.id, user_code: userId, full_name: name, role: "ADMIN", active: false, status: "PENDING_SETUP", login_alias: alias, mfa_required: true });
    if (e2) throw e2;
    const code = newCode(); await rpc("bp_issue_token", { p_actor: u.user.id, p_target: u.user.id, p_purpose: "SETUP", p_hash: await hashCode(code), p_ttl_min: 1440, p_request: crypto.randomUUID() });
    await rpc("bp_log_event", { p_event: "bootstrap_admin_created", p_severity: "critical", p_profile: u.user.id, p_code: userId, p_actor: null, p_ip: await ipHash(req), p_detail: { note: "initial administrator created; bootstrap now refuses" } });
    return { userId, setupCode: code, note: "Open the app, choose 'I have a setup code', create your password, then enrol two-step verification. Delete the BOOTSTRAP_TOKEN secret now." };
  } catch (_e) { await admin.auth.admin.deleteUser(u.user.id).catch(() => {}); throw new HttpError(500, "INTERNAL", "Could not create the administrator."); }
});
