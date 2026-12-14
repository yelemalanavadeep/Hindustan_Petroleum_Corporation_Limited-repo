// System Health Monitor checks. Every check is a real request or query made right now; nothing is simulated.
// The result of a check is a status, a time and a fixed sentence. Keys, secrets, URLs, versions, error messages and stack traces are never returned.
import { admin, configStatus, probe } from "./core.ts";

export type Status = "ok" | "warn" | "down";
export interface Check { key: string; group: "supabase" | "database" | "auth" | "functions"; label: string; status: Status; ms: number | null; note: string; critical: boolean; }

/** Every deployed Edge Function (a test keeps this list equal to the supabase/functions folders). critical = sign-in or taking sales stops without it. */
export const FUNCTIONS: { name: string; label: string; critical?: boolean; optional?: boolean }[] = [
  { name: "auth-login", label: "Sign in", critical: true },
  { name: "auth-session", label: "Session handling", critical: true },
  { name: "auth-credential", label: "Password setup and change" },
  { name: "transactions", label: "Fuel sales", critical: true },
  { name: "fuel-rates", label: "Fuel prices" },
  { name: "business-ops", label: "Stock, shifts and attendance" },
  { name: "transaction-edit", label: "Sale corrections" },
  { name: "daily-summary", label: "Daily summary" },
  { name: "audit-log", label: "Audit log" },
  { name: "admin-accounts", label: "Account management" },
  { name: "admin-permissions", label: "Roles and permissions" },
  { name: "admin-recovery", label: "Password recovery approvals" },
  { name: "admin-mfa", label: "Two-step verification" },
  { name: "admin-import-accounts", label: "Account import" },
  { name: "import-data", label: "Data import" },
  { name: "data-backup", label: "Backup and restore" },
  { name: "data-erase", label: "Export and erase" },
  { name: "site-content", label: "Website content" },
  { name: "system-health", label: "System health (this check)" },
  { name: "bootstrap-admin", label: "First Admin setup (one-time)", optional: true },
];
const SELF = "system-health", SLOW_MS = 3000, FN_TIMEOUT = 6000;

const withTimeout = <T>(p: PromiseLike<T>, ms: number): Promise<T> => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error("TIMEOUT")), ms); Promise.resolve(p).then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
const mk = (key: string, group: Check["group"], label: string, status: Status, ms: number | null, note: string, critical = false): Check => ({ key, group, label, status, ms, note, critical });
const slow = (ms: number) => ms > SLOW_MS;

function configCheck(): Check {
  const bad = configStatus().filter((c) => c.state !== "ok");
  if (!bad.length) return mk("config", "supabase", "Server settings", "ok", null, "All required settings are present and valid.", true);
  const down = bad.some((c) => c.severity === "down");
  return mk("config", "supabase", "Server settings", down ? "down" : "warn", null, bad.map((c) => `${c.name}: ${c.state === "missing" ? "not set" : "not valid"}`).join("; ") + ".", true);
}

async function gatewayCheck(): Promise<Check> {
  const r = await probe("/rest/v1/");           // any HTTP answer below 500 means the project's gateway is up (a paused or failed project does not answer)
  if (r.error) return mk("gateway", "supabase", "Supabase project", "down", r.ms, r.error === "TIMEOUT" ? "No answer from the project within 6 seconds." : "The project could not be reached.", true);
  if (r.status >= 500) return mk("gateway", "supabase", "Supabase project", "down", r.ms, `The project answered with a server error (HTTP ${r.status}).`, true);
  return mk("gateway", "supabase", "Supabase project", slow(r.ms) ? "warn" : "ok", r.ms, slow(r.ms) ? "Reachable, but slow to answer." : "Reachable.", true);
}

async function databaseChecks(): Promise<Check[]> {
  const out: Check[] = []; const t0 = Date.now();
  let probeData: any = null, probeErr: any = null;
  try { const r: any = await withTimeout(admin.rpc("bp_health_probe"), 8000); probeData = r.data; probeErr = r.error; } catch (e) { probeErr = { code: (e as Error).message === "TIMEOUT" ? "TIMEOUT" : "X" }; }
  const ms = Date.now() - t0;
  if (probeErr || !probeData) {
    const note = probeErr?.code === "PGRST202" ? "The health migration (0024) has not been applied yet." : probeErr?.code === "TIMEOUT" ? "The database did not answer within 8 seconds." : "The database query failed.";
    out.push(mk("db-read", "database", "Database query", "down", ms, note, true));
  } else out.push(mk("db-read", "database", "Database query", slow(ms) ? "warn" : "ok", ms, slow(ms) ? "Answered, but slowly." : "Answered a query.", true));

  const t1 = Date.now(); let apiErr = false;
  try { const r: any = await withTimeout(admin.from("permissions").select("key").limit(1), 8000); apiErr = !!r.error; } catch { apiErr = true; }
  const ms1 = Date.now() - t1;
  out.push(apiErr ? mk("db-api", "database", "Data API (REST)", "down", ms1, "The data API did not return a result.", true) : mk("db-api", "database", "Data API (REST)", slow(ms1) ? "warn" : "ok", ms1, slow(ms1) ? "Answered, but slowly." : "Returned a result.", true));

  if (probeData) {
    const miss: string[] = probeData.missing ?? [], norls: string[] = probeData.noRls ?? [];
    out.push(miss.length ? mk("db-schema", "database", "Required tables and functions", "down", null, "Missing: " + miss.slice(0, 8).join(", ") + (miss.length > 8 ? ` and ${miss.length - 8} more` : "") + ". Apply the database migrations in order.")
      : mk("db-schema", "database", "Required tables and functions", "ok", null, "All required tables and functions are present."));
    out.push(norls.length ? mk("db-rls", "database", "Row-level security", "warn", null, "Tables without row-level security: " + norls.slice(0, 8).join(", ") + (norls.length > 8 ? ` and ${norls.length - 8} more` : "") + ".")
      : mk("db-rls", "database", "Row-level security", "ok", null, "Every table in the public schema has it switched on."));
  } else {
    out.push(mk("db-schema", "database", "Required tables and functions", "down", null, "Could not be checked because the database query failed."));
    out.push(mk("db-rls", "database", "Row-level security", "down", null, "Could not be checked because the database query failed."));
  }
  return out;
}

async function authChecks(): Promise<Check[]> {
  const [h, a] = await Promise.all([probe("/auth/v1/health"), (async () => {
    const t0 = Date.now();
    try { const r: any = await withTimeout(admin.auth.admin.listUsers({ page: 1, perPage: 1 }), 8000); return { ok: !r.error, ms: Date.now() - t0 }; } catch { return { ok: false, ms: Date.now() - t0 }; }
  })()]);
  const out: Check[] = [];
  out.push(h.error ? mk("auth-health", "auth", "Authentication service", "down", h.ms, h.error === "TIMEOUT" ? "No answer within 6 seconds." : "Could not be reached.", true)
    : h.status !== 200 ? mk("auth-health", "auth", "Authentication service", "down", h.ms, `Answered with HTTP ${h.status}.`, true)
    : mk("auth-health", "auth", "Authentication service", slow(h.ms) ? "warn" : "ok", h.ms, slow(h.ms) ? "Healthy, but slow to answer." : "Healthy.", true));
  out.push(a.ok ? mk("auth-admin", "auth", "Server access to accounts", slow(a.ms) ? "warn" : "ok", a.ms, slow(a.ms) ? "Works, but slowly." : "The server key is accepted by the authentication service.", true)
    : mk("auth-admin", "auth", "Server access to accounts", "down", a.ms, "The authentication service refused or did not answer the server key. Sign-in and account management will fail.", true));
  return out;
}

async function functionCheck(f: typeof FUNCTIONS[number]): Promise<Check> {
  const label = f.label, c = !!f.critical;
  if (f.name === SELF) return mk(f.name, "functions", label, "ok", 0, "Running (it is answering this check).", c);
  const r = await probe("/functions/v1/" + f.name, "OPTIONS", FN_TIMEOUT);   // a CORS preflight: the function starts and answers, but nothing is executed
  if (r.error) return mk(f.name, "functions", label, "down", r.ms, r.error === "TIMEOUT" ? "No answer within 6 seconds." : "Could not be reached.", c);
  if (r.status === 404) return f.optional ? mk(f.name, "functions", label, "ok", r.ms, "Not deployed (optional).", c) : mk(f.name, "functions", label, "down", r.ms, "Not deployed. Deploy it with: supabase functions deploy " + f.name + " --no-verify-jwt", c);
  if (r.status >= 500) return mk(f.name, "functions", label, "down", r.ms, `Failed to start (HTTP ${r.status}).`, c);
  if (r.status === 401 || r.status === 403) return mk(f.name, "functions", label, "warn", r.ms, "Deployed, but the gateway rejected the check. Redeploy it with --no-verify-jwt.", c);
  if (r.status !== 200 && r.status !== 204) return mk(f.name, "functions", label, "warn", r.ms, `Unexpected answer (HTTP ${r.status}).`, c);
  return mk(f.name, "functions", label, slow(r.ms) ? "warn" : "ok", r.ms, slow(r.ms) ? "Available, but slow to start." : "Available.", c);
}

/** Runs every check at the same time. Never throws: a check that cannot run is reported as down. */
export async function runChecks(): Promise<Check[]> {
  const [gateway, db, auth, fns] = await Promise.all([gatewayCheck(), databaseChecks(), authChecks(), Promise.all(FUNCTIONS.map(functionCheck))]);
  return [configCheck(), gateway, ...db, ...auth, ...fns];
}

/** DOWN: something sign-in or sales depend on is down. DEGRADED: anything else is down or warns. OK: everything passes. */
export function overall(checks: Check[]): "OK" | "DEGRADED" | "DOWN" {
  if (checks.some((c) => c.critical && c.status === "down")) return "DOWN";
  return checks.some((c) => c.status !== "ok") ? "DEGRADED" : "OK";
}
