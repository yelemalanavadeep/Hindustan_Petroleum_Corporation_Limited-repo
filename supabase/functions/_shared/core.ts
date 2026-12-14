// Shared by EVERY Edge Function: environment, clients, CORS, authentication, authorization, validation, errors.
// Authentication logic lives ONLY here. The secret key is read from function secrets and is never returned, logged or sent to a browser.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { parseUserAgent, firstIp, maskIp, netPrefix, sessionIdOf } from "./sessions.ts";

export class HttpError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
const env = (n: string) => Deno.env.get(n) ?? "";
export const SUPABASE_URL = env("SUPABASE_URL");
// Current key convention first (publishable / secret); legacy names are accepted so existing projects keep working.
const PUBLISHABLE = env("BP_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY");
const SECRET = env("BP_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
const PEPPER = env("BP_HASH_PEPPER");
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
export const admin: SupabaseClient = createClient(SUPABASE_URL, SECRET, opts);
export const anonClient = (): SupabaseClient => createClient(SUPABASE_URL, PUBLISHABLE, opts);

// ---------------------------------------------------------------- CORS (allow-list from the ALLOWED_ORIGINS secret; never "*")
export function corsHeaders(req: Request): Record<string, string> {
  const allowed = env("ALLOWED_ORIGINS").split(",").map((s) => s.trim()).filter(Boolean);
  const o = req.headers.get("origin") ?? "";
  const h: Record<string, string> = { "Vary": "Origin", "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey", "Access-Control-Allow-Methods": "POST, OPTIONS" };
  if (allowed.includes(o)) h["Access-Control-Allow-Origin"] = o;
  return h;
}
export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });

// System Health Monitor: a server-side failure (HTTP 5xx) is recorded as function name + error code + status. Nothing else: no message, body, token or user data.
// It can never make a request fail or wait long: any problem (including migration 0024 not applied yet) is ignored.
async function recordFailure(req: Request, code: string, status: number) {
  try {
    const source = (new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "").toLowerCase();
    if (!/^[a-z0-9-]{1,40}$/.test(source) || !/^[A-Z_]{1,30}$/.test(code)) return;
    await Promise.race([admin.rpc("bp_error_log", { p_source: source, p_code: code, p_status: status }), new Promise((r) => setTimeout(r, 1500))]);
  } catch { /* monitoring must never break a request */ }
}
// Wraps a function body: CORS preflight, POST-only, JSON parse, uniform error mapping. Internal errors are never echoed.
export function serve(fn: (req: Request, body: Record<string, any>) => Promise<unknown>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    try {
      if (req.method !== "POST") throw new HttpError(405, "METHOD", "Method not allowed.");
      if (!SUPABASE_URL || !SECRET || !PUBLISHABLE) throw new HttpError(500, "CONFIG", "Server is not configured.");
      let body: Record<string, any> = {};
      try { body = await req.json(); } catch { throw new HttpError(400, "BAD_JSON", "Invalid request."); }
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "BAD_JSON", "Invalid request.");
      return json(req, await fn(req, body));
    } catch (e) {
      if (e instanceof HttpError) { if (e.status >= 500) await recordFailure(req, e.code, e.status); return json(req, { error: e.message, code: e.code }, e.status); }
      console.error("unhandled", (e as Error)?.name); // name only: never log bodies, tokens or keys
      await recordFailure(req, "INTERNAL", 500);
      return json(req, { error: "Something went wrong. Please try again.", code: "INTERNAL" }, 500);
    }
  });
}
// Maps a Postgres error from a bp_* function to a safe HTTP error. P0001 = our own validation messages (safe to show).
export function dbError(error: { code?: string; message?: string } | null): never {
  const c = error?.code;
  if (c === "P0001") throw new HttpError(400, "VALIDATION", error!.message ?? "Invalid request.");
  if (c === "42501") throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this.");
  if (c === "40001") throw new HttpError(409, "STALE", error!.message ?? "The data changed in another session. Reload and try again.");
  if (c === "23505") throw new HttpError(409, "CONFLICT", "That record already exists.");
  if (c === "23503" || c === "23514" || c === "22P02" || c === "22007") throw new HttpError(400, "VALIDATION", "Invalid value.");
  console.error("db", c);
  throw new HttpError(500, "INTERNAL", "Something went wrong. Please try again.");
}
export async function rpc<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin.rpc(name, args);
  if (error) dbError(error);
  return data as T;
}

// ---------------------------------------------------------------- hashing / tokens
export const sha256 = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, "0")).join("");
export const ipHash = (req: Request) => sha256((req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() + "|" + PEPPER);
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 32 symbols: 256 % 32 == 0, so no modulo bias
// Cryptographically secure one-time code, 20 symbols = 100 bits, shown as XXXX-XXXX-XXXX-XXXX-XXXX
export function newCode(groups = 5): string {
  const b = crypto.getRandomValues(new Uint8Array(groups * 4));
  const s = Array.from(b, (x) => ALPHA[x % 32]).join("");
  return s.match(/.{4}/g)!.join("-");
}
export const normCode = (c: unknown) => String(c ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
export const hashCode = (c: unknown) => sha256("bp-code|" + normCode(c));
export function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b); let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0); return d === 0;
}
export const aliasFor = () => crypto.randomUUID() + "@login.bharath-petroleum.invalid"; // random, never derived from the User ID

// ---------------------------------------------------------------- validation
export const S = {
  str(v: unknown, name: string, max = 200, req = true): string {
    if (v === undefined || v === null || v === "") { if (req) throw new HttpError(400, "VALIDATION", `${name} is required.`); return ""; }
    if (typeof v !== "string") throw new HttpError(400, "VALIDATION", `${name} is invalid.`);
    const t = v.trim(); if (t.length > max) throw new HttpError(400, "VALIDATION", `${name} is too long.`);
    if (req && !t) throw new HttpError(400, "VALIDATION", `${name} is required.`); return t;
  },
  num(v: unknown, name: string, req = true): number | null {
    if (v === undefined || v === null || v === "") { if (req) throw new HttpError(400, "VALIDATION", `${name} is required.`); return null; }
    const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > 1e9) throw new HttpError(400, "VALIDATION", `${name} is invalid.`); return n;
  },
  date(v: unknown, name: string): string { const s = S.str(v, name, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new HttpError(400, "VALIDATION", `${name} is invalid.`); return s; },
  time(v: unknown, name: string, req = true): string { const s = S.str(v, name, 5, req); if (s && !/^[0-2]\d:[0-5]\d$/.test(s)) throw new HttpError(400, "VALIDATION", `${name} is invalid.`); return s; },
  int(v: unknown, name: string): number { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 2147483647) throw new HttpError(400, "VALIDATION", `${name} is invalid.`); return n; },
  uuid(v: unknown, name: string): string { const s = S.str(v, name, 36); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, "VALIDATION", `${name} is invalid.`); return s; },
  userId(v: unknown): string { const s = S.str(v, "User ID", 20); if (!/^[A-Za-z0-9_-]{4,20}$/.test(s)) throw new HttpError(400, "VALIDATION", "User ID: 4-20 letters, digits, - or _."); return s; },
};
export function checkPassword(pw: unknown, userId = ""): string {
  if (typeof pw !== "string" || pw.length < 10 || pw.length > 72 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw))
    throw new HttpError(400, "WEAK_PASSWORD", "Password must be 10-72 characters with letters and digits.");
  if (userId && pw.toLowerCase().includes(userId.toLowerCase())) throw new HttpError(400, "WEAK_PASSWORD", "Password must not contain your User ID.");
  return pw;
}

// ---------------------------------------------------------------- authentication + authorization (the ONE implementation)
export interface Ctx { id: string; profile: any; aal: string; sessionId: string | null; token: string; has: (perm: string) => Promise<boolean>; require: (perm: string) => Promise<void>; }
export function jwtClaims(t: string): Record<string, any> { try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; } }
/** Verifies the bearer JWT with Supabase Auth, loads the LIVE profile, refuses non-active accounts and enforces MFA (aal2) for MFA-required accounts. */
function keyKind(): string { try { if (!SECRET) return "MISSING"; if (SECRET.startsWith("sb_secret_")) return "sb_secret (ok)"; if (SECRET.startsWith("sb_publishable_")) return "PUBLISHABLE - WRONG, must be the secret key"; const r = jwtClaims(SECRET).role; return r === "service_role" ? "legacy service_role (ok)" : "legacy " + (r ?? "unknown") + " - WRONG, must be service_role"; } catch { return "unreadable"; } }
/** Is each required setting present and of the right kind? Booleans and fixed wording only: a value, key or URL is never returned. */
export function configStatus(): { name: string; state: "ok" | "missing" | "invalid"; severity: "down" | "warn" }[] {
  const secret = !SECRET ? "missing" : keyKind().endsWith("(ok)") ? "ok" : "invalid";
  return [
    { name: "Project URL", state: !SUPABASE_URL ? "missing" : /^https?:\/\/[^\s]+$/.test(SUPABASE_URL) ? "ok" : "invalid", severity: "down" },
    { name: "Publishable key", state: PUBLISHABLE ? "ok" : "missing", severity: "down" },
    { name: "Secret key", state: secret, severity: "down" },
    { name: "Hash pepper", state: !PEPPER ? "missing" : PEPPER.length >= 32 ? "ok" : "invalid", severity: "warn" },
    { name: "Allowed origins", state: env("ALLOWED_ORIGINS").split(",").some((s) => s.trim()) ? "ok" : "missing", severity: "warn" },
  ];
}
/** One timed request to this project's own public API (health endpoints, function preflight). Returns only the HTTP status and the time taken. */
export async function probe(path: string, method = "GET", timeoutMs = 6000): Promise<{ status: number; ms: number; error?: "TIMEOUT" | "NETWORK" }> {
  const t0 = Date.now(), ac = new AbortController(), to = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(SUPABASE_URL.replace(/\/+$/, "") + path, { method, headers: { apikey: PUBLISHABLE }, signal: ac.signal });
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return { status: r.status, ms: Date.now() - t0 };
  } catch (e) { return { status: 0, ms: Date.now() - t0, error: (e as Error)?.name === "AbortError" ? "TIMEOUT" : "NETWORK" }; }
  finally { clearTimeout(to); }
}
export async function authenticate(req: Request, o: { allowAal1?: boolean; allowInactive?: boolean } = {}): Promise<Ctx> {
  const h = req.headers.get("authorization") ?? ""; const token = h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "UNAUTHENTICATED", "Please sign in.");
  // The profile is fetched alongside the token check; it is used only after Auth has verified the token AND the IDs match.
  const loadProfile = (id: string) => admin.from("profiles").select("id,user_code,full_name,role,active,status,must_change_password,mfa_required,phone").eq("id", id).maybeSingle();
  const claims0 = jwtClaims(token), sub = claims0.sub, sid = typeof claims0.session_id === "string" ? claims0.session_id : null;
  // Session management: a session that was revoked, signed out or has expired no longer exists in auth.sessions, and its (still unexpired) access token must stop working at once.
  // Supabase Auth refuses such a token itself; this independent check (same moment, no extra waiting) makes the rule hold on every Auth version. It also records "last active" (at most once a minute per session).
  // If the database function is not installed yet (migration 0025 pending) the answer is simply ignored.
  const [{ data, error }, early, live] = await Promise.all([admin.auth.getUser(token), typeof sub === "string" ? loadProfile(sub) : Promise.resolve(null),
    sid && typeof sub === "string" ? Promise.resolve(admin.rpc("bp_session_check", { p_session: sid, p_profile: sub })).catch(() => null) : Promise.resolve(null)]);
  if (error || !data?.user) throw new HttpError(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again. (token check failed: " + (error?.message ?? "no user") + ")");
  if (live && !live.error && live.data === false) throw new HttpError(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
  const { data: p, error: pe } = early && sub === data.user.id ? early : await loadProfile(data.user.id);
  if (pe) throw new HttpError(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again. (profile lookup failed: " + pe.message + "; backend key type: " + keyKind() + ")");
  if (!p) throw new HttpError(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again. (no profiles row for auth id " + data.user.id + ")");
  if (!o.allowInactive && !(p.active && p.status === "ACTIVE" && !p.must_change_password)) throw new HttpError(401, "ACCOUNT_INACTIVE", "This account cannot be used right now.");
  const c = jwtClaims(token); const aal = c.aal ?? "aal1";
  if (p.mfa_required && aal !== "aal2" && !o.allowAal1) throw new HttpError(403, "MFA_REQUIRED", "Two-step verification is required.");
  const has = async (perm: string) => (await admin.rpc("bp_has_perm", { p_id: p.id, p_key: perm })).data === true;
  return { id: p.id, profile: p, aal, sessionId: c.session_id ?? null, token, has, require: async (perm) => { if (!(await has(perm))) throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); } };
}
export async function requireAny(ctx: Ctx, perms: string[]) { for (const p of perms) if (await ctx.has(p)) return; throw new HttpError(403, "FORBIDDEN", "You do not have permission to do this."); }
export async function limit(kind: string, subject: string, ip: string, windowS: number, maxSubject: number, maxIp: number) {
  const over = await rpc<boolean>("bp_rate_check", { p_kind: kind, p_subject: subject, p_ip: ip, p_window_s: windowS, p_max_subject: maxSubject, p_max_ip: maxIp });
  if (over) throw new HttpError(429, "RATE_LIMITED", "Too many attempts. Please wait a while and try again.");
}
export const event = (name: string, sev: string, profile: string | null, code: string | null, actor: string | null, ip: string | null, detail: unknown = null) =>
  rpc("bp_log_event", { p_event: name, p_severity: sev, p_profile: profile, p_code: code, p_actor: actor, p_ip: ip, p_detail: detail });
// Password check against Supabase Auth using the random internal alias (never the User ID). Returns the session on success.
// keep=false: the call is only a password CHECK (re-confirmation). Supabase Auth creates a real session for every successful sign-in, so the check ends that session at once:
// nobody holds its token, but it would otherwise be listed as an "active session" of the account.
export async function passwordSignIn(alias: string, password: string, keep = true) {
  const { data, error } = await anonClient().auth.signInWithPassword({ email: alias, password });
  if (error || !data.session) return null;
  if (!keep && data.session.access_token) { try { await admin.auth.admin.signOut(data.session.access_token, "local"); } catch { /* the check result stands */ } }
  return data.session;
}

// ---------------------------------------------------------------- session management
/** True when the caller proved possession of the authenticator in the last `seconds` (an aal2 session whose TOTP step is recent). Call only after authenticate(). */
export function freshMfa(ctx: Ctx, seconds = 300): boolean {
  try {
    const c = jwtClaims(ctx.token), now = Date.now() / 1000;
    return ctx.aal === "aal2" && (c.amr ?? []).some((m: any) => (m.method === "totp" || m.method === "mfa/totp") && now - m.timestamp <= seconds);
  } catch { return false; }
}
/** Records WHO signed in from WHERE (browser, system, masked network) for a Supabase session. The browser's own User-Agent and address are only visible here:
 *  Supabase Auth, called from this server, sees the server. Safe to call twice (the first record wins). Never throws into the sign-in: the caller ignores failures. */
export async function trackSession(req: Request, profileId: string, sessionId: string, method: "password" | "password_change" = "password") {
  const ua = (req.headers.get("user-agent") ?? "").slice(0, 300), ip = firstIp(req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip"));
  const d = parseUserAgent(ua);
  return await rpc<{ flags: string[]; severity: string | null; new: boolean }>("bp_session_start", {
    p_session: sessionId, p_profile: profileId, p_ua: ua, p_ip_hash: await ipHash(req), p_ip_label: ip ? maskIp(ip) : null,
    p_net_hash: ip ? await sha256(netPrefix(ip) + "|" + PEPPER) : null, p_device: { browser: d.browser, os: d.os, type: d.type, label: d.label, key: d.key }, p_method: method });
}
export { sessionIdOf };
