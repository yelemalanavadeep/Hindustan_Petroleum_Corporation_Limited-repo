// Read-only daily summaries. Identity comes from the verified session; bp_daily_summary decides what that person may see (own rows vs everyone).
import { serve, S, rpc, authenticate, requireAny, limit, ipHash } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await requireAny(ctx, ["tx.read_all", "tx.read_own"]);
  await limit("dsum", ctx.id, await ipHash(req), 60, 60, 300);
  const from = S.date(body.from, "From date"), to = body.to ? S.date(body.to, "To date") : from;
  const summary = await rpc<any>("bp_daily_summary", { p_actor: ctx.id, p_from: from, p_to: to, p_emp: S.str(body.emp, "Employee", 20, false) || null });
  return { summary };
});
