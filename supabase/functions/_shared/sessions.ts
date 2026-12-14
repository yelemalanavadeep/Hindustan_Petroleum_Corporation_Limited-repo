// Session management helpers. PURE functions only (no Deno, no network, no database), so they can be unit-tested in Node.
// Used by _shared/core.ts (recording a session when it starts) and by the auth-session / admin-accounts Edge Functions (describing it).

export type DeviceType = "desktop" | "mobile" | "tablet" | "bot" | "unknown";
export interface Device { browser: string; os: string; type: DeviceType; label: string; key: string; }

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** Browser, operating system and device type from a User-Agent header. Best effort: a User-Agent is supplied by the client and is for display only. */
export function parseUserAgent(raw: string | null | undefined): Device {
  const ua = clip(String(raw ?? "").trim(), 300);
  if (!ua) return { browser: "Unknown browser", os: "Unknown system", type: "unknown", label: "Unknown device", key: "" };

  // Programs that are not web browsers. They are shown as automated clients and flagged when they sign in.
  const bot = ua.match(/(?:^|[^a-z])(curl|wget|python-requests|python-urllib|aiohttp|httpx|axios|node-fetch|undici|okhttp|go-http-client|libwww|postmanruntime|insomnia|deno|supabase-js|headlesschrome|phantomjs|puppeteer|playwright|selenium|java|got)(?![a-z])[\/ ]?[\d.]*/i)
    ?? ua.match(/([a-z]*(?:bot|spider|crawler))(?![a-z])/i);
  if (bot) {
    const name = bot[1].toLowerCase() === "headlesschrome" ? "Headless Chrome" : bot[1];
    return { browser: name, os: "Unknown system", type: "bot", label: `Automated client (${name})`, key: `bot|${name.toLowerCase()}` };
  }

  let browser = "Unknown browser", ver = "";
  const pick = (re: RegExp, name: string) => { const m = ua.match(re); if (m) { browser = name; ver = (m[1] ?? "").split(".")[0]; return true; } return false; };
  // order matters: Edge, Opera and Samsung also say "Chrome"; Chrome also says "Safari"
  pick(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/, "Edge") || pick(/OPR\/([\d.]+)/, "Opera") || pick(/SamsungBrowser\/([\d.]+)/, "Samsung Internet")
    || pick(/(?:Firefox|FxiOS)\/([\d.]+)/, "Firefox") || pick(/(?:Chrome|CriOS)\/([\d.]+)/, "Chrome")
    || (/Safari\//.test(ua) && pick(/Version\/([\d.]+)/, "Safari")) || (/Safari\//.test(ua) && (browser = "Safari", true));

  let os = "Unknown system";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/(iPhone|iPad|iPod)/.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/CrOS/.test(ua)) os = "Chrome OS";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/Linux|X11/.test(ua)) os = "Linux";

  let type: DeviceType = "desktop";
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) type = "tablet";
  else if (/Mobi|iPhone|iPod|Android/i.test(ua)) type = "mobile";
  if (browser === "Unknown browser" && os === "Unknown system") type = "unknown";

  const shown = ver ? `${browser} ${ver}` : browser;
  const label = browser === "Unknown browser" && os === "Unknown system" ? "Unknown device" : `${shown} on ${os}`;
  return { browser: shown, os, type, label, key: `${browser}|${os}|${type}` };   // the key has no version: a browser update is not a "new device"
}

/** First client address of an X-Forwarded-For style header, or "". */
export function firstIp(xff: string | null | undefined): string {
  const f = String(xff ?? "").split(",")[0].trim();
  return /^[0-9a-fA-F:.]{2,45}$/.test(f) ? f : "";
}

function expandV6(ip: string): string[] | null {
  let s = ip.toLowerCase().split("%")[0];
  const m4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);                       // ::ffff:1.2.3.4
  if (m4) { const p = m4[2].split(".").map(Number); if (p.some((n) => n > 255)) return null; s = m4[1] + ((p[0] << 8) | p[1]).toString(16) + ":" + ((p[2] << 8) | p[3]).toString(16); }
  const halves = s.split("::"); if (halves.length > 2) return null;
  const a = halves[0] ? halves[0].split(":") : [], b = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - a.length - b.length : 0;
  if (fill < 0 || (halves.length === 1 && a.length !== 8)) return null;
  const all = [...a, ...Array(fill).fill("0"), ...b];
  return all.length === 8 && all.every((h) => /^[0-9a-f]{1,4}$/.test(h)) ? all.map((h) => h.padStart(4, "0")) : null;
}
const dotted = (ip: string) => { const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/); return m && m.slice(1).every((n) => +n <= 255) ? m.slice(1).map(Number) : null; };
/** IPv4 as four numbers; an IPv4-mapped IPv6 address (::ffff:a.b.c.d) counts as IPv4. */
const v4 = (ip: string) => {
  const d = dotted(ip); if (d) return d;
  const h = ip.includes(":") ? expandV6(ip) : null;
  if (h && h.slice(0, 5).every((x) => x === "0000") && h[5] === "ffff") { const a = parseInt(h[6], 16), b = parseInt(h[7], 16); return [a >> 8, a & 255, b >> 8, b & 255]; }
  return null;
};

/** Display form that hides the host part: 49.37.x.x  /  2401:4900:x:x:x:x:x:x  (never the full address). */
export function maskIp(ip: string | null | undefined): string {
  const s = String(ip ?? "").trim(); if (!s) return "Unknown network";
  const a = v4(s); if (a) return `${a[0]}.${a[1]}.x.x`;
  const h = expandV6(s); if (h) return `${h[0].replace(/^0+(?=.)/, "")}:${h[1].replace(/^0+(?=.)/, "")}:x:x:x:x:x:x`;
  return "Unknown network";
}
/** Stable network identity used to recognise "the same place": IPv4 /24, IPv6 /48. Returned as text; the caller hashes it with the server secret before storing. */
export function netPrefix(ip: string | null | undefined): string {
  const s = String(ip ?? "").trim(); if (!s) return "";
  const a = v4(s); if (a) return `v4:${a[0]}.${a[1]}.${a[2]}`;
  const h = expandV6(s); return h ? `v6:${h[0]}:${h[1]}:${h[2]}` : "";
}

/** The session_id claim of an access token (Supabase Auth puts the session's id in every user JWT). Unverified decode: call it only on a token this server just received from Supabase Auth. */
export function sessionIdOf(token: string | null | undefined): string | null {
  try {
    const c = JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof c.session_id === "string" && /^[0-9a-f-]{36}$/i.test(c.session_id) ? c.session_id : null;
  } catch { return null; }
}

/** What each risk flag means. The flags themselves are decided in SQL (bp_session_start) and are listed here only so the Edge Functions can describe them. */
export const FLAGS: Record<string, { label: string; level: "info" | "warn" | "critical"; text: string }> = {
  NEW_DEVICE: { label: "New device", level: "info", text: "First sign-in from this browser and device type for this account." },
  NEW_NETWORK: { label: "New network", level: "info", text: "First sign-in from this network location for this account." },
  AFTER_FAILED_LOGINS: { label: "After failed sign-ins", level: "warn", text: "Several wrong passwords were entered for this account just before this sign-in." },
  AUTOMATED_CLIENT: { label: "Automated client", level: "warn", text: "This session was opened by a program, not by a normal web browser." },
  MANY_SESSIONS: { label: "Many open sessions", level: "warn", text: "This account has more than 5 open sessions." },
  MFA_NOT_COMPLETED: { label: "Two-step not completed", level: "warn", text: "The password was accepted but the authenticator step was never completed." },
};

// ---------------------------------------------------------------- shaping what the SQL functions return, for the browser
const flagInfo = (codes: unknown) => (Array.isArray(codes) ? codes : []).filter((c) => typeof c === "string" && FLAGS[c]).map((c: string) => ({ code: c, ...FLAGS[c] }));
const UNKNOWN_DEVICE = { label: "Unknown device", browser: "Unknown browser", os: "Unknown system", type: "unknown" };

/** One active session as the browser sees it. Raw User-Agent and address never leave the server: a tracked session shows what was recorded at sign-in;
 *  a session with no record shows what Supabase Auth saw, which is only meaningful when the browser signed in directly (a server-side sign-in shows our server). */
export function shapeSession(row: any) {
  let device = row.device ?? null, network: string | null = row.network ?? null;
  if (!device) {
    const d = parseUserAgent(row.authUa);
    if (d.type === "bot" || d.type === "unknown") { device = UNKNOWN_DEVICE; network = null; }
    else { device = { label: d.label, browser: d.browser, os: d.os, type: d.type }; network = row.authIp ? maskIp(row.authIp) : null; }
  }
  const { authUa: _ua, authIp: _ip, ...rest } = row;
  return { ...rest, device, network: network ?? "Unknown network", flagInfo: flagInfo(row.flags) };
}
export const shapeList = (r: any) => ({ sessions: (r?.sessions ?? []).map(shapeSession), summary: r?.summary ?? { active: 0, flagged: 0 } });
export const shapeHistory = (rows: any) => (Array.isArray(rows) ? rows : []).map((x: any) => ({ ...x, flagInfo: flagInfo(x.flags) }));
export const shapeAlerts = (r: any) => ({
  days: r?.days ?? 30, failedLogins24h: r?.failedLogins24h ?? 0,
  flagged: (r?.flagged ?? []).map((x: any) => ({ ...x, flagInfo: flagInfo(x.flags) })),
  events: (r?.events ?? []).map((e: any) => (e.detail?.flags ? { ...e, flagInfo: flagInfo(e.detail.flags) } : e)),
});
