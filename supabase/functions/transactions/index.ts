// Records a fuel sale. The rate is looked up by the database; the browser cannot send one. Idempotent on `key`.
import { serve, S, HttpError, rpc, authenticate, limit, ipHash } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await ctx.require("tx.create");
  await limit("tx", ctx.id, await ipHash(req), 60, 120, 600);
  const mode = S.str(body.mode, "Mode", 6); if (mode !== "amount" && mode !== "litres") throw new HttpError(400, "VALIDATION", "Invalid mode.");
  const t = await rpc<any>("bp_create_transaction", { p_actor: ctx.id, p_key: S.uuid(body.key, "Key"), p_fuel: S.str(body.fuel, "Fuel", 30), p_mode: mode, p_value: S.num(body.value, "Value"),
    p_payment: S.str(body.payment, "Payment", 30), p_nozzle: S.str(body.nozzle, "Nozzle", 20), p_disp: S.num(body.dispLitres, "Dispenser litres", false),
    p_vehicle: S.str(body.vehicle, "Vehicle", 40), p_reg: S.str(body.reg, "Registration", 20, false), p_notes: S.str(body.notes, "Notes", 500, false) });
  return { tx: t, id: "TXN-" + String(t.txn_no).padStart(6, "0") };
});
