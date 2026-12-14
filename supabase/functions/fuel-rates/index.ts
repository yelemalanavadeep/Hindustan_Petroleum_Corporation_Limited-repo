// Fuel rate changes. Owner-only (rate.change is a LOCKED permission). History is append-only; old transactions keep their own rate snapshot.
import { serve, S, HttpError, rpc, authenticate, limit, ipHash } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); const a = S.str(body.action, "action", 20);
  await limit("rate", ctx.id, await ipHash(req), 60, 20, 60);
  if (a === "set") {
    const rate = S.num(body.rate, "Rate")!; if (!(rate > 0 && rate < 1000)) throw new HttpError(400, "VALIDATION", "Enter a valid rate between 0 and 1000.");
    await rpc("bp_set_fuel_rate", { p_actor: ctx.id, p_fuel: S.str(body.fuel, "Fuel", 30), p_rate: rate }); return { ok: true };
  }
  if (a === "add-fuel") { await rpc("bp_add_fuel", { p_actor: ctx.id, p_name: S.str(body.name, "Fuel name", 30), p_rate: S.num(body.rate, "Rate"), p_nozzle: S.str(body.nozzle, "Nozzle ID", 20), p_disp: S.str(body.disp, "Dispenser ID", 30) }); return { ok: true }; }
  throw new HttpError(400, "BAD_ACTION", "Unknown action.");
});
