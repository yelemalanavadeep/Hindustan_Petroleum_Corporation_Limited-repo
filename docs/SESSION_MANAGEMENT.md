# Advanced Session Management

Migration: `supabase/migrations/0025_session_management.sql`. Screens: **My Sessions** (every signed-in person; for Admins it is the "My sessions" tab of the Admin Dashboard) and **Admin Dashboard > Security monitoring > Active sessions** (all accounts: active sessions, history, suspicious activity). Owners see a staff member's sessions from **Account Management > Sessions**.

## What a person sees
* **Active sessions**: device, browser and system, network (masked, e.g. `49.37.x.x`), signed in, last active, expires, two-step status, risk flags. The session you are using is marked **This device**.
* **Sign out** one session, or **Sign out all other sessions**.
* **Session history** (180 days): every session, when it ended and why (signed out, ended by owner, by an administrator, password changed, security change, expired).
* **Suspicious activity**: flagged sessions and security events around sessions.

## Rules enforced on the server
| Action | Needs |
|---|---|
| View / end your own sessions | A live account. Accounts with two-step verification must be on an aal2 session. |
| End a session (own, or sign out all other) | **Accounts with two-step verification (all Admins): an authenticator code entered in the last 5 minutes. Everyone else: the account password** (rate limited, wrong attempts are logged). |
| View another account's sessions | `platform.security` (any account / all accounts, aal2 required for "all"), or permission to manage that account (`bp_can_manage`: Owner for staff). |
| End another account's sessions | The same permission as before (Owner: staff only; Admin accounts need `platform.admins`). Admins also need a fresh authenticator code. The Owner has no two-step verification by design, so for staff accounts the permission check applies. |

## How revocation really works
1. `bp_revoke_session` / `bp_revoke_sessions` / `bp_revoke_other_sessions` delete the rows in `auth.sessions` and `auth.refresh_tokens`: the device can no longer refresh.
2. The access token that device still holds is cryptographically valid for up to an hour. It is refused anyway: Supabase Auth rejects a token whose session is gone, and **every Edge Function request also checks the session exists** (`bp_session_check`, run alongside the token check, no extra wait).
3. Direct reads through the data API are checked by Postgres row-level security instead; `has_permission()`, `is_live()`, `my_permissions()` and the three policies that trusted `auth.uid()` alone now also require the token's session to exist (`is_session_alive()`).
4. A revoked browser is signed out at its next request or token refresh.

## Why there is a `user_sessions` table
Sign-in runs through the `auth-login` Edge Function, so Supabase Auth records **the server's** User-Agent and address. `user_sessions` stores the person's real browser/system and a masked network, plus the history. Sessions with no record (older ones, the admin console's direct email sign-in) are recorded the first time that browser contacts `auth-session`; until then they show "Older session: limited details". No full address, password or token is stored.

## Suspicious activity (decided in SQL when a session starts)
| Flag | Meaning |
|---|---|
| New device | first time this browser + system + device type is seen for the account (a browser update is not new) |
| New network | first time this network (IPv4 /24, IPv6 /48) is seen |
| After failed sign-ins | 4 or more wrong passwords in the 30 minutes before |
| Automated client | curl, scripts, headless browsers, etc. |
| Many open sessions | more than 5 |
| Two-step not completed | Admin session older than 15 min still at password level |

Severity: only New device or New network = info; two or more, automated client, many sessions = warning; failed sign-ins followed by a new device or network = **critical**. Warnings and critical are written to the security log (`suspicious_session`).

## Limits to know
* "Last active" is updated by server requests, at most once a minute; a tab that makes no request does not count as active.
* Device names come from the User-Agent, which the client supplies: they are for recognition, not proof.
* A first-ever sign-in is never flagged (there is nothing to compare with). The network comparison uses the first address in `X-Forwarded-For`.

## Deploy
1. `npm run db:push` (applies 0025).
2. `supabase functions deploy auth-login auth-session admin-accounts admin-mfa data-erase data-backup --no-verify-jwt` (all functions share `_shared/core.ts`, so deploying all is simplest: `npm run functions:deploy`).
3. Deploy the web app.
