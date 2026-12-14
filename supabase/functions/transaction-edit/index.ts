// Edits an existing fuel sale. Authorization is enforced HERE (permission check) and AGAIN inside bp_edit_transaction (live account, own-vs-all, row lock).
// No rate, litres or total is accepted from the browser: the database recalculates with bp_calc. Idempotent on `key`; `version` rejects stale edits.
import { serve, S, rpc, authenticate, requireAny, limit, ipHash, HttpError } from "../_shared/core.ts";
serve(async (req, body) => {
  const ctx = await authenticate(req); await requireAny(ctx, ["tx.edit_own", "tx.edit_all"]);
  await limit("txedit", ctx.id, await ipHash(req), 60, 60, 300);
  const mode = S.str(body.mode, "Mode", 6); if (mode !== "amount" && mode !== "litres") throw new HttpError(400, "VALIDATION", "Invalid mode.");
  const t = await rpc<any>("bp_edit_transaction", { p_actor: ctx.id, p_key: S.uuid(body.key, "Key"), p_txn_no: S.int(body.txnNo, "Transaction"), p_version: S.int(body.version, "Version"),
    p_fuel: S.str(body.fuel, "Fuel", 30), p_mode: mode, p_value: S.num(body.value, "Value"), p_payment: S.str(body.payment, "Payment", 30), p_nozzle: S.str(body.nozzle, "Nozzle", 20, false) || null,
    p_disp: S.num(body.dispLitres, "Dispenser litres", false), p_vehicle: S.str(body.vehicle, "Vehicle", 40), p_reg: S.str(body.reg, "Registration", 20, false), p_notes: S.str(body.notes, "Notes", 500, false),
    p_reason: S.str(body.reason, "Reason", 300) });
  return { tx: t, id: "TXN-" + String(t.txn_no).padStart(6, "0") };
});
