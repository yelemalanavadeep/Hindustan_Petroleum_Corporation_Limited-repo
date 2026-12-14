// Export & Erase All Data. Identity comes from the verified session (MFA enforced by authenticate); every SQL function re-checks authorization.
import { admin, serve, S, HttpError, rpc, authenticate, limit, ipHash, passwordSignIn, event } from "../_shared/core.ts";
import { storeBackup } from "../_shared/backup.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); const a = S.str(body.action, "action", 20); const ip = await ipHash(req);
  const allowed = (await rpc<boolean>("bp_can_erase", { p: ctx.id })) === true;
  if (a === "status") {
    const isOwner = allowed && ctx.profile.role === "OWNER";
    return { allowed, isOwner, admins: isOwner ? await rpc("bp_erase_admins", { p_actor: ctx.id }) : [] };
  }
  if (!allowed) { await event("data_erase_denied", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); }
  await limit("erase", ctx.id, ip, 3600, 40, 100);
  if (a === "export") {
    const x = await rpc<any>("bp_erase_export", { p_actor: ctx.id });
    const jobId = await rpc<string>("bp_erase_begin", { p_actor: ctx.id, p_fingerprint: x.fingerprint, p_counts: x.counts });
    const stored = !!(await storeBackup(ctx.id, "PRE_ERASE", x, jobId).catch(() => null)); // history copy; if it cannot be saved the screen says the erase is irreversible
    return { jobId, stored, records: x.records, reference: x.reference, counts: x.counts, generatedAt: x.generatedAt };
  }
  if (a === "downloaded") {
    const sha = S.str(body.sha256, "Checksum", 64);
    await rpc("bp_erase_downloaded", { p_actor: ctx.id, p_job: S.uuid(body.jobId, "Backup"), p_sha: sha }); return { ok: true };
  }
  if (a === "execute") {
    const job = S.uuid(body.jobId, "Backup"), phrase = S.str(body.phrase, "Confirmation", 40);
    if (typeof body.password !== "string" || !body.password || body.password.length > 72) throw new HttpError(400, "VALIDATION", "Enter your password.");
    await limit("erase-pw", ctx.id, ip, 900, 5, 20);
    const { data: p } = await admin.from("profiles").select("login_alias").eq("id", ctx.id).single();
    if (!p || !(await passwordSignIn(p.login_alias, body.password, false))) { await event("data_erase_wrong_password", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(400, "WRONG_PASSWORD", "Password is incorrect. Nothing was deleted."); }
    return { erased: await rpc("bp_erase_execute", { p_actor: ctx.id, p_job: job, p_phrase: phrase }) };
  }
  if (a === "job") {
    const { data } = await admin.from("data_erase_jobs").select("status").eq("id", S.uuid(body.jobId, "Backup")).eq("actor", ctx.id).maybeSingle();
    return { status: data?.status ?? null };
  }
  if (a === "set-admin") { await rpc("bp_erase_set_admin", { p_actor: ctx.id, p_target: S.uuid(body.profileId, "Account"), p_allow: body.allow === true }); return { ok: true }; }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
