// Backup & Recovery. Identity comes from the verified session; every SQL function re-checks authorization (bp_can_erase).
// Restore additionally needs: an MFA session whose authenticator code was entered in the last 5 minutes, the password, a preview and a typed phrase.
import { admin, serve, S, HttpError, rpc, authenticate, limit, ipHash, passwordSignIn, event, sha256, Ctx } from "../_shared/core.ts";
import { storeBackup } from "../_shared/backup.ts";

const FRESH_MFA_S = 300, MAX_FILE = 20_000_000;

// Called only after authenticate() has verified the token with Supabase Auth, so its claims can be trusted.
function freshTotp(ctx: Ctx): boolean {
  try {
    const c = JSON.parse(atob(ctx.token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const now = Date.now() / 1000;
    return ctx.aal === "aal2" && (c.amr ?? []).some((m: any) => (m.method === "totp" || m.method === "mfa/totp") && now - m.timestamp <= FRESH_MFA_S);
  } catch { return false; }
}

// An uploaded data.json is only accepted when its checksum equals one recorded when the backup was made: nothing edited can be restored.
async function fromFile(ctx: Ctx, raw: unknown) {
  if (typeof raw !== "string" || !raw || raw.length > MAX_FILE) throw new HttpError(400, "VALIDATION", "That backup file is empty or too large to check here.");
  const match = await rpc<any>("bp_backup_match", { p_actor: ctx.id, p_data_sha: await sha256(raw) });
  if (!match) throw new HttpError(400, "UNKNOWN_FILE", "This file does not match any backup made by this system. It may have been edited, or come from another installation. Nothing was changed.");
  return { match, records: () => JSON.parse(raw).records };
}

serve(async (req, body) => {
  const ctx = await authenticate(req); const a = S.str(body.action, "action", 20); const ip = await ipHash(req);
  const allowed = (await rpc<boolean>("bp_can_erase", { p: ctx.id })) === true;
  if (a === "status") return { allowed, mfa: ctx.aal === "aal2" };
  if (!allowed) { await event("data_backup_denied", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); }
  const id = () => S.uuid(body.backupId, "Backup");

  if (a === "list") return { backups: await rpc("bp_backup_list", { p_actor: ctx.id }) };
  await limit("backup", ctx.id, ip, 3600, 120, 300);
  if (a === "create") {
    const x = await rpc<any>("bp_erase_export", { p_actor: ctx.id });
    const backupId = await storeBackup(ctx.id, "MANUAL", x);
    if (!backupId) throw new HttpError(500, "CONFIG", "Backup history is not installed yet. Apply migration 0023.");
    return { backupId, check: await rpc("bp_backup_verify", { p_actor: ctx.id, p_id: backupId }) };
  }
  if (a === "get") {
    const x = await rpc<any>("bp_backup_get", { p_actor: ctx.id, p_id: id() });
    if (x?.damaged) throw new HttpError(409, "DAMAGED", "The stored copy failed its integrity check. It cannot be downloaded or restored.");
    return x;
  }
  if (a === "downloaded") { await rpc("bp_backup_downloaded", { p_actor: ctx.id, p_id: id() }); return { ok: true }; }
  if (a === "verify") return await rpc("bp_backup_verify", { p_actor: ctx.id, p_id: id() });
  if (a === "check-file") return (await fromFile(ctx, body.data)).match;

  if (ctx.aal !== "aal2") throw new HttpError(403, "MFA_REQUIRED", "Restoring needs two-step verification. Sign in as an authorized Admin with an authenticator app.");
  if (a === "preview") {
    if (body.data !== undefined) {
      const f = await fromFile(ctx, body.data);
      return await rpc("bp_restore_preview", { p_actor: ctx.id, p_backup: f.match.id, p_records: f.records() });
    }
    return await rpc("bp_restore_preview", { p_actor: ctx.id, p_backup: id() });
  }
  if (a === "restore") {
    const restoreId = S.uuid(body.restoreId, "Preview"), phrase = S.str(body.phrase, "Confirmation", 40);
    if (!freshTotp(ctx)) throw new HttpError(403, "MFA_STALE", "Enter a new code from your authenticator app and try again. Nothing was changed.");
    if (typeof body.password !== "string" || !body.password || body.password.length > 72) throw new HttpError(400, "VALIDATION", "Enter your password.");
    await limit("restore-pw", ctx.id, ip, 900, 5, 20);
    const { data: p } = await admin.from("profiles").select("login_alias").eq("id", ctx.id).single();
    if (!p || !(await passwordSignIn(p.login_alias, body.password, false))) { await event("data_restore_wrong_password", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(400, "WRONG_PASSWORD", "Password is incorrect. Nothing was changed."); }
    let file: { p_backup?: string; p_records?: unknown } = {};
    if (body.data !== undefined) { const f = await fromFile(ctx, body.data); file = { p_backup: f.match.id, p_records: f.records() }; }
    return { result: await rpc("bp_restore_execute", { p_actor: ctx.id, p_restore: restoreId, p_phrase: phrase, ...file }) };
  }
  if (a === "restore-status") return (await rpc("bp_restore_status", { p_actor: ctx.id, p_restore: S.uuid(body.restoreId, "Preview") })) ?? { status: null };
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
