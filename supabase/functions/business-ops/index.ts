// All other business writes. Strict allow-list: each action maps to ONE service-only SQL function with validated arguments.
import { serve, S, HttpError, rpc, authenticate, limit, ipHash } from "../_shared/core.ts";
type B = Record<string, any>;
const OPS: Record<string, [string, (b: B, me: string) => Record<string, unknown>]> = {
  "clock": ["bp_clock", (b, me) => ({ p_actor: me, p_kind: S.str(b.kind, "kind", 3) })],
  "break": ["bp_break", (b, me) => ({ p_actor: me, p_kind: S.str(b.kind, "kind", 5) })],
  "mark-attendance": ["bp_mark_att", (b, me) => ({ p_actor: me, p_emp: S.str(b.emp, "Employee", 20), p_date: S.date(b.date, "Date"), p_status: S.str(b.status, "Status", 10) })],
  "request-attendance-correction": ["bp_request_att_corr", (b, me) => ({ p_actor: me, p_date: S.date(b.date, "Date"), p_in: S.time(b.in, "In-time"), p_out: S.time(b.out, "Out-time", false), p_reason: S.str(b.reason, "Reason", 500) })],
  "review-attendance-correction": ["bp_review_att_corr", (b, me) => ({ p_actor: me, p_id: S.int(b.id, "id"), p_status: S.str(b.status, "Status", 10) })],
  "cancel-attendance": ["bp_cancel_attendance", (b, me) => ({ p_actor: me, p_emp: S.str(b.emp, "Employee", 20, false) || null, p_date: S.date(b.date, "Date"), p_what: S.str(b.what, "What", 3), p_reason: S.str(b.reason, "Reason", 300) })],
  "assign": ["bp_assign", (b, me) => ({ p_actor: me, p_emp: S.str(b.emp, "Employee", 20), p_shift: S.str(b.shift, "Shift", 12), p_nozzle: S.str(b.nozzle, "Nozzle", 20, false) || null })],
  "add-delivery": ["bp_add_delivery", (b, me) => ({ p_actor: me, p_fuel: S.str(b.fuel, "Fuel", 30), p_supplier: S.str(b.supplier, "Supplier", 80), p_ref: S.str(b.ref, "Ref", 60, false), p_qty: S.num(b.qty, "Quantity"), p_price: S.num(b.price, "Price", false) ?? 0, p_invoice: S.str(b.invoice, "Invoice", 60, false), p_notes: S.str(b.notes, "Notes", 300, false) })],
  "add-dip": ["bp_add_dip", (b, me) => ({ p_actor: me, p_fuel: S.str(b.fuel, "Fuel", 30), p_actual: S.num(b.actual, "Measured litres") })],
  "add-reading": ["bp_add_reading", (b, me) => ({ p_actor: me, p_nozzle: S.str(b.nozzle, "Nozzle", 20), p_date: S.date(b.date, "Date"), p_shift: S.str(b.shift, "Shift", 12), p_open: S.num(b.open, "Opening"), p_close: S.num(b.close, "Closing"), p_emp: S.str(b.emp, "Employee", 20, false) || null })],
  "submit-shift": ["bp_submit_shift", (b, me) => ({ p_actor: me, p_cash: S.num(b.cash, "Cash"), p_upi: S.num(b.upi, "UPI"), p_card: S.num(b.card, "Card"), p_notes: S.str(b.notes, "Notes", 500, false) })],
  "review-recon": ["bp_review_recon", (b, me) => ({ p_actor: me, p_id: S.int(b.id, "id"), p_status: S.str(b.status, "Status", 10), p_note: S.str(b.note, "Note", 300, false) })],
  "save-expense": ["bp_save_expense", (b, me) => ({ p_actor: me, p_id: b.id ? S.int(b.id, "id") : null, p_title: S.str(b.title, "Title", 100), p_cat: S.str(b.category, "Category", 60), p_amount: S.num(b.amount, "Amount"), p_date: S.date(b.date, "Date"), p_pay: S.str(b.pay, "Payment", 30, false), p_desc: S.str(b.description, "Description", 300, false), p_rname: S.str(b.receiptName, "Receipt name", 120, false) || null, p_rdata: b.receipt ? S.str(b.receipt, "Receipt", 450000) : null })],
  "request-correction": ["bp_request_correction", (b, me) => ({ p_actor: me, p_txn_no: S.int(b.txnNo, "Transaction"), p_reason: S.str(b.reason, "Reason", 500), p_requested: S.str(b.requested, "Requested correction", 500) })],
  "review-correction": ["bp_review_correction", (b, me) => ({ p_actor: me, p_id: S.int(b.id, "id"), p_status: S.str(b.status, "Status", 10), p_note: S.str(b.note, "Note", 300, false) })],
  "save-settings": ["bp_save_settings", (b, me) => { if (!b.values || typeof b.values !== "object" || Array.isArray(b.values)) throw new HttpError(400, "VALIDATION", "Invalid settings."); return { p_actor: me, p_values: b.values }; }],
  "add-nozzle": ["bp_add_nozzle", (b, me) => ({ p_actor: me, p_id: S.str(b.id, "Nozzle ID", 20), p_disp: S.str(b.disp, "Dispenser ID", 30), p_fuel: S.str(b.fuel, "Fuel", 30) })],
};
serve(async (req, body) => {
  const ctx = await authenticate(req); const op = OPS[S.str(body.action, "action", 40)];
  if (!op) throw new HttpError(400, "BAD_ACTION", "Unknown action.");
  await limit("ops", ctx.id, await ipHash(req), 60, 120, 600);
  await rpc(op[0], op[1](body, ctx.id)); // permission is verified again inside the SQL function
  return { ok: true };
});
