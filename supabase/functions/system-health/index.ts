// System Health Monitor. Read-only checks of this project's own services, run on the server with the caller's identity verified first.
// Who: an MFA-verified Admin holding platform.security (the same rule as Security monitoring). The response contains statuses, times and fixed sentences only:
// never keys, secrets, URLs, versions, passwords, user data or raw error messages.
import { admin, serve, S, HttpError, rpc, authenticate, limit, ipHash, event } from "../_shared/core.ts";
import { runChecks, overall, Check } from "../_shared/health.ts";

serve(async (req, body) => {
  const ctx = await authenticate(req); const a = S.str(body.action, "action", 20); const ip = await ipHash(req);
  if (!(await ctx.has("platform.security"))) { await event("system_health_denied", "warn", ctx.id, null, ctx.id, ip); throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); }
  if (ctx.aal !== "aal2") throw new HttpError(403, "MFA_REQUIRED", "Two-step verification is required.");
  await limit("health", ctx.id, ip, 600, 40, 120);
  const summary = () => rpc<any>("bp_health_summary", { p_actor: ctx.id });

  if (a === "summary") return { summary: await summary() };
  if (a === "run") {
    const t0 = Date.now(); const checks: Check[] = await runChecks(); const ms = Date.now() - t0;
    // Saving the run is also the database write test. If it fails the result is still returned, but not stored.
    let saved = false; const w0 = Date.now();
    try { const { error } = await admin.rpc("bp_health_record", { p_actor: ctx.id, p_status: overall(checks), p_ms: ms, p_checks: checks }); saved = !error; } catch { saved = false; }
    const wms = Date.now() - w0;
    const all: Check[] = [...checks];
    const at = all.findIndex((c) => c.key === "db-schema");
    all.splice(at < 0 ? all.length : at + 1, 0, saved
      ? { key: "db-write", group: "database", label: "Database write", status: wms > 3000 ? "warn" : "ok", ms: wms, note: wms > 3000 ? "Saved the check result, but slowly." : "Saved this check result.", critical: true }
      : { key: "db-write", group: "database", label: "Database write", status: "down", ms: wms, note: "The check result could not be saved.", critical: true });
    let sum: any = null; try { sum = await summary(); } catch { sum = null; }
    return { overall: overall(all), ranAt: new Date().toISOString(), durationMs: ms, saved, checks: all, summary: sum };
  }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
