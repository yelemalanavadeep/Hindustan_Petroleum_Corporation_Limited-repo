// Previews or commits legacy business rows (from the old browser database export). Owner-only (data.import). Never overwrites; duplicates are skipped.
import { serve, S, HttpError, rpc, authenticate, limit, ipHash } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await ctx.require("data.import"); await limit("import", ctx.id, await ipHash(req), 3600, 60, 200);
  if (!Array.isArray(body.rows) || body.rows.length > 5000) throw new HttpError(400, "VALIDATION", "Send at most 5000 rows per request.");
  return await rpc("bp_import", { p_actor: ctx.id, p_kind: S.str(body.kind, "kind", 12), p_rows: body.rows, p_commit: body.commit === true, p_source: S.str(body.source, "source", 80, false) });
});
