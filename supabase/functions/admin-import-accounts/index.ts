// Imports account IDENTITIES (User ID, name, role) exported from the old SQLite file. Passwords are NOT imported (old scrypt hashes are unsupported); each account gets a one-time setup code.
import { admin, serve, S, HttpError, rpc, authenticate, newCode, hashCode, aliasFor } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await ctx.require("platform.accounts");
  if (!Array.isArray(body.accounts) || body.accounts.length > 200) throw new HttpError(400, "VALIDATION", "Send at most 200 accounts.");
  const commit = body.commit === true, out: any[] = [];
  for (const a of body.accounts) {
    const id = String(a?.userId ?? ""), role = String(a?.role ?? ""), name = String(a?.name ?? "").trim();
    if (!/^[A-Za-z0-9_-]{4,20}$/.test(id) || !["OWNER", "MANAGER", "ACCOUNTANT", "EMPLOYEE"].includes(role) || !name || name.length > 60) { out.push({ userId: id, result: "invalid" }); continue; }
    const ex = await rpc<any>("bp_profile_by_code", { p_code: id }); if (ex?.id) { out.push({ userId: id, result: "exists" }); continue; }
    if (!commit) { out.push({ userId: id, result: "would-create", role }); continue; }
    const alias = aliasFor(), tmp = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("") + "Aa1";
    const { data: u, error } = await admin.auth.admin.createUser({ email: alias, password: tmp, email_confirm: true });
    if (error || !u.user) { out.push({ userId: id, result: "error" }); continue; }
    try {
      await rpc("bp_create_account", { p_actor: ctx.id, p_auth_id: u.user.id, p_code: id, p_name: name, p_role: role, p_alias: alias, p_phone: null, p_shift: "Morning" });
      const code = newCode(); await rpc("bp_issue_token", { p_actor: ctx.id, p_target: u.user.id, p_purpose: "SETUP", p_hash: await hashCode(code), p_ttl_min: 4320, p_request: null });
      out.push({ userId: id, result: "created", role, setupCode: code });
    } catch { await admin.auth.admin.deleteUser(u.user.id).catch(() => {}); out.push({ userId: id, result: "error" }); }
  }
  return { committed: commit, results: out };
});
