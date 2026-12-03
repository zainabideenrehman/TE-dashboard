# Dashboard users and personal accounts

Dashboard accounts are separate from employee records in Google Sheets. Account changes never write to Sheets. There is no public registration, Google OAuth, email delivery, email verification, MFA or automated password-recovery service. An administrator creates accounts and hands access details to each person through a private, secure channel.

## Roles

| Role | Workspace access |
| --- | --- |
| Admin | All sections: Overview, Employees, Attendance, Upwork BD, Calendar, Data Sources, Integrations, Local Chat and Users. Can create, edit, disable, delete and reset other dashboard accounts and manage calendar connections. |
| BD | **Upwork BD** only, including reports, applications, Apply Jobs, proposals and writing settings. The CLI readiness read needed by proposals is allowed; Local Chat and general Integrations navigation are not. |
| HR | People only: Employees and Attendance. |
| Social media | Calendar only: read the connected content calendars and scheduled posts. Cannot manage connections, read Sheets, or manage other users. |

Every signed-in role can use **Account** (`/account`) to view its own profile, change its display name or password, and upload or remove its own photo where storage is writable. Email and role are displayed but cannot be changed through self-service. Admins manage roles through **Users** (`/users`); existing account email addresses are not editable. Navigation and server API permissions both enforce role access; hiding a menu is not the access boundary. Assigned tabs remain visible during temporary-password setup, but lead to Account until the password change is complete. Page and API guards continue blocking workspace data during setup.

## Create, hand off and reset access

1. An Admin opens **Users**, enters the person's name and email, and explicitly chooses Admin, BD, HR or Social media.
2. The app creates an active account and returns one randomly generated temporary password in that successful response. The UI keeps it only in memory for handoff; it cannot be retrieved from the user list later. New managed records persist only a unique salt and scrypt hash, never that plaintext password.
3. Share the dashboard URL, email and temporary password manually through a secure private channel. No invitation or reset email is sent. Do not put passwords in source code, logs, tickets or shared documents. If the one-time result is lost, reset that account to generate a replacement.
4. The person signs in within **72 hours**, then uses **Account** to replace the temporary password. The current password is required. A user-chosen password must be **12–128 characters** and different from the current password. Until this succeeds, other workspace pages and APIs remain blocked. An expired temporary password requires another admin reset.

**Reset password** issues a new one-time temporary password, starts a fresh 72-hour period, forces another password change and revokes old sessions. Admins use **Account** to change their own password rather than resetting themselves. Disabling an account blocks sign-in; deleting removes the managed account. Role changes, disable/reenable, resets and password changes invalidate earlier sessions. A successful self-service password change issues a fresh session for the current browser. Name and photo edits do not revoke sessions. Normal sessions expire after eight hours.

The app prevents self-disable and self-delete. It also prevents demoting, disabling, deleting or resetting the last active Admin who has a permanent password. A second Admin still using a temporary password does not satisfy that safeguard: finish its first-login password change before transferring responsibility. Stale account revisions return a conflict; reload and review before retrying.

## Persistent VPS state and bootstrap configuration

The initial accounts come from `DASHBOARD_USERS_JSON`, an array of `{email,salt,hash}` with optional `name` and `role` (`admin`, `bd`, `hr`, `social`; omitted role defaults to Admin). Emails are lowercase; salts are 32 lowercase hex characters and scrypt hashes are 128. `DASHBOARD_SESSION_SECRET` must be at least 32 characters. Before management starts, existing bootstrap account IDs and passwords remain compatible.

Outside Vercel, an unset or whitespace-only `DASHBOARD_USERS_JSON` falls back to the private legacy `.data/dashboard-accounts.json`, including its signing secret if no environment secret is set. That older handoff file may contain plaintext initial passwords; only the approved account fields and secret are used by authentication. Plaintext handoff fields are never imported into managed state or returned by account reads. Keep the legacy file private and out of source control.

The first successful account mutation writes `.data/dashboard-users.json`, or `.data/dashboard-users-<REGISTRY_NAMESPACE>.json`. The namespace must match `[a-zA-Z0-9-]{1,64}`; it is validated rather than rewritten. The managed file becomes authoritative for users, password hashes, roles, disabled/deleted accounts and session revisions. Adding an environment entry or republishing an old bootstrap hash does not overwrite an existing managed file or restore a deleted owner. Account writes use a lock, revision checks and atomic file replacement; this is a single persistent runtime, not a shared multi-instance account database.

Bootstrap validation remains a fail-closed operator switch even after the managed file exists. An explicit `[]`, malformed JSON or otherwise invalid nonblank `DASHBOARD_USERS_JSON` disables authentication; a missing/short signing secret also disables it unless the permitted legacy fallback supplies a valid one. Vercel has no local bootstrap fallback. An invalid or unreadable managed file disables authentication rather than falling back to bootstrap users. Do not delete a damaged managed file as a repair: an absent file allows bootstrap seeding again and can revive obsolete access. Preserve the evidence and have an operator arrange recovery from verified private state. Automatic backups and off-server backups are **not configured**; no recoverable backup is guaranteed.

On the VPS, `/app/.data` is the existing private persistent data mount at `/home/ubuntu/te-dashboard/shared/data`. Managed users and photos stay there across image replacement; environment configuration remains in the private runtime environment file. They must never enter Git, image build context or public static assets. This change requires no new public port, volume or CLI sign-in. Follow [the deployment workflow](DEPLOYMENT_WORKFLOW.md) for release and rollback; rolling back application code does not roll back account state.

## Photos and privacy

Account photos accept JPEG or PNG up to **2 MB**, at most **4096 pixels per side** and **16 megapixels**. SVG is rejected. The server checks file signatures, container structure and dimensions; it does not fully decode/re-encode images or guarantee that metadata such as EXIF/GPS is scrubbed. Remove sensitive metadata before uploading.

Photos are stored as private versioned files under `.data/user-avatars/` or `.data/user-avatars-<REGISTRY_NAMESPACE>/`, on the same persistent mount. They are served through authenticated `/api/users/<id>/avatar` reads with private/no-store headers, not public file URLs; other signed-in users can read account photos. Users can change their own photo; Admins can also manage other users' photos. Removing/replacing a photo or deleting an account does not scrub every older file from disk. Retention, cleanup and secure backups need a separate operator plan. Public account JSON contains only profile/access metadata, never hashes, salts, signing secrets, session cookies, session revisions or temporary-password expiry internals.

## Vercel, Cloud Run and local development

Vercel and Cloud Run (`K_SERVICE`) ignore the managed disk file and expose bootstrap accounts read-only. User creation, profile edits, password changes/resets and photo uploads/removals require the persistent VPS runtime; a durable account store must be implemented before enabling them on these ephemeral hosts. Manage Vercel bootstrap configuration through its existing protected environment workflow; VPS managed changes do not synchronize there. Local development stays bound to loopback and has a personal Admin context without requiring sign-in; sign in explicitly to exercise a real personal account. Hosted/production authentication remains fail closed.

The existing VPS HTTPS login is reachable from any client IP under the owner-approved policy. Keep HTTPS, dashboard/MCP authentication and loopback-only backend publishing in place; private APIs still require authentication. This does not authorize exposing other services or changing SSH/firewall rules.

## Operational smoke checks

Run the existing read-only deployment smoke inside the configured app container:

```sh
docker exec te-dashboard-dashboard-1 node scripts/vps-smoke.mjs
```

The [session helper](scripts/dashboard-session.mjs) reads the current managed account state and selects an active Admin with a permanent, unexpired password. Only an absent managed file permits bootstrap selection; malformed state, deleted/disabled admins, unfinished password setup and invalid bootstrap configuration cannot be bypassed. The helper mirrors the server session revision: HMAC of the current hash for absent/zero `sessionVersion`, otherwise HMAC of `hash:sessionVersion`. Its five-minute cookie is returned only in memory and is never logged or stored. Treat these scripts as trusted operator tools with access to private signing material, not a public login API.

The [VPS smoke](scripts/vps-smoke.mjs) verifies sanitized authenticated session, user-directory and self-account reads plus unauthenticated denials. It performs no authenticated user/profile/password/photo writes and logs no account bodies. Its existing optional `--refresh` updates the dashboard snapshot from read-only Sheets; it does not change accounts. The [quality](scripts/proposal-quality-smoke.mjs) and [studio](scripts/proposal-studio-smoke.mjs) proposal checks share the helper with fifteen-minute sessions, but remain explicit opt-in live CLI checks: they create synthetic proposal work and must be separately authorized before running.

The [deployment drain probe](scripts/deployment-check.mjs) uses a one-minute helper session from the running image before and after replacement. The [catalog setup script](scripts/setup-project-catalog.mjs) uses a ten-minute helper session in production; it changes private source configuration and can publish mappings when explicitly requested, so it is not part of a read-only account smoke. Neither tool logs or persists its cookie.
