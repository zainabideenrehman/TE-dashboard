# VPS deployment checkpoint

**Git consolidation:** the current operational contract is [GitHub → VPS deployment](DEPLOYMENT_WORKFLOW.md). The feature branch is the source of truth; the new updater deploys exact committed revisions using Git worktrees. Snapshot paths and file-transfer provisioning below are historical, not the routine update method. Check `shared/deployed-commit` or the running image's revision label for the live commit.

**1 December update:** Codex is now signed in with ChatGPT, and real proposal generation plus job-specific session-resumed revision have passed on the VPS. The proposal studio adds evidence manifests, review checks and versioned revision chat; see [the current proposal workflow and verification](PROPOSAL_WORKFLOW.md). The deployed release is `/home/ubuntu/te-dashboard/releases/2026-12-01-proposal-studio`. The original dashboard image remains tagged `te-dashboard:rollback-20261201`. Other containers, PM2 services and Nginx were not restarted for this update. The provisioning details below describe the original 30 November checkpoint.

Final 1 December image: `sha256:0dc33186d37d5dda0c0da037968d96edf5ea09223efae1a500ba3c1358a8da5c`. Dashboard health, persisted drafts, Codex login, authenticated reads and source refreshes passed after container replacement. Final local suite: **101 tests passed**, ESLint and TypeScript passed. Claude still requires its separate owner sign-in before use.

Target: `ubuntu@37.27.14.2`. Deployment date: 30 November 2026.

## Live dashboard

URL: **https://37.27.14.2:8443/**. Use the existing dashboard account credentials. Access is restricted by Nginx to the SSH connection's observed client IP, `192.140.148.217`, plus server loopback. A different network will receive 403 until the allowlist is deliberately updated. Port 3100 is not public.

The temporary self-signed IP certificate is not browser-trusted. Its SHA-256 fingerprint, verified through the pinned SSH connection, is:

`B2:F1:76:77:3E:85:ED:67:47:A1:BB:20:F5:B0:7E:55:0C:F6:09:7F:D6:49:04:65:F4:EC:20:DA:C8:8C:59:78`

Certificate expires **28 February 2027**. Replace it with a trusted certificate when the user provides a domain. Do not disable TLS checking globally. HTTPS uses 8443 because raw IP clients may not send SNI; this leaves existing port-443 default certificate selection and all original HTTP IP routes unchanged.

## Installed and verified

- Original personal GitHub repository is readable from the VPS. No agency migration, GitHub push or Vercel change was necessary.
- Git clone: `/home/ubuntu/te-dashboard/repository`.
- Exact tested working-tree snapshot: `/home/ubuntu/te-dashboard/releases/2026-11-30T12-12-25-895Z`, selected by `/home/ubuntu/te-dashboard/current`. Local uncommitted fixes are included; the GitHub branch alone does not yet contain all of them.
- Container: `te-dashboard-dashboard-1`; image manifest: `sha256:a16f6d7fec5b7625d2fa913fe9a4951846967ec01accc4049a52ec07bce72bbd`.
- Docker reports **healthy**, restart count **0** after final recreation. Host binding is only `127.0.0.1:3100 → container:3000`. Docker starts at boot and the container uses `unless-stopped`.
- Private persistent state: `/home/ubuntu/te-dashboard/shared`, mode 700. Runtime configuration and Google key are mode 600. Two existing hashed dashboard accounts were installed; no plaintext passwords, model API keys, GitHub OAuth secrets or CLI authentication were copied.
- Private CLI home volume: `te-dashboard_cli-home`; shared source mappings, SQLite, proposal results and workspaces have separate persistent mounts. The app runs as UID/GID 1000 with a read-only root filesystem, no Linux capabilities, no-new-privileges, and bounded CPU/memory/logs.
- Final authenticated smoke check: **9 Google sources**, **0 source errors**, **2,185 relevant jobs**, **3 saved drafts**. Job count is a live Sheet snapshot and can change. Saving/recreating the container preserved existing drafts. All source Sheet access stayed read-only.
- Unauthenticated dashboard/chat/routine/MCP requests return **401**. Authenticated dashboard/routine/chat reads return **200**. SQLite initialization works.
- HTTPS returned **200 from the Mac with certificate verification enabled using the pinned public certificate**. An unapproved loopback source returned **403**, including when spoofing the allowed IP in `X-Forwarded-For`.
- Existing containers retained their original IDs and multi-week/month uptimes; none was restarted. Only a new application-specific Nginx site was added and validated before reload. The existing JobTitans certificate-verification issue was observed before this site's activation and was not changed.
- Production build passed compilation, lint/type validation and static generation. Final local verification: **93 tests passed**, repository-wide ESLint passed, TypeScript passed.

## Original provisioning sign-in checkpoint (superseded above)

Both official CLIs are installed: Codex **0.172.0**, Claude Code **2.1.332**. Both currently report **not logged in**. The dashboard is deployed, but new AI proposal generation is **not yet verified end to end on the VPS**.

Run from your own Mac terminal:

```sh
ssh -t ubuntu@37.27.14.2 'docker exec -it te-dashboard-dashboard-1 codex login --device-auth'
```

Complete the official browser sign-in without sharing the device code or tokens. [Official headless login guidance](https://learn.chatgpt.com/docs/auth#login-on-headless-devices) explains enabling device login and the SSH callback-forwarding alternative. Never use the auth-cache-copy alternative. Claude requires a separate owner sign-in using `claude auth login` inside the same container when wanted.

Codex's bubblewrap shell sandbox could not create a namespace under this restricted Docker profile; its legacy Landlock switch also rejected filesystem-restricted execution. No host sysctl, privileged-container setting or sandbox bypass was enabled. Instead the official stable `shell_tool` feature is disabled in the CLI's own persisted configuration for this text-only worker; `codex features list` confirms false, and the app still selects a read-only sandbox. **A real generation after sign-in must confirm this configuration works**; do not claim the namespace compatibility issue is proven resolved until that succeeds.

After sign-in, verify `codex login status`, generate one proposal from the dashboard and confirm its saved output. Never submit to Upwork as a deployment check. Existing saved proposals are already reviewable independently of CLI sign-in. No live model call or Upwork submission was made during provisioning.

## Operations and source changes

See the [deployment guide](deploy/vps/README.md) for safe update, sign-in, smoke-check and persistence commands. Do not remove volumes or run broad prune/stop commands. Never overwrite the live registry with the bootstrap export during updates.

Changed files in this deployment milestone:

- [Container build](deploy/vps/Dockerfile), [Compose service](deploy/vps/compose.yaml), [Nginx template](deploy/vps/nginx-ip.conf), [deployment guide](deploy/vps/README.md), [.dockerignore](.dockerignore), [native production Next configuration](next.config.mjs).
- [Minimal private configuration exporter](scripts/prepare-vps.mjs), [credential-redacting VPS smoke check](scripts/vps-smoke.mjs).
- [Origin/authentication checks](lib/auth.ts), [middleware](middleware.ts), [dashboard API](app/api/dashboard/route.ts), [login](app/api/auth/login/route.ts), [logout](app/api/auth/logout/route.ts), [production MCP guard](app/api/mcp/route.ts).
- [CLI environment/flags/session parsing](lib/local-cli.ts), [auth regressions](tests/auth.test.ts), [CLI regressions](tests/local-cli.test.ts), [deployment regressions](tests/vps-deployment.test.mjs).
- [Main README](README.md), [environment example](.env.example), [previous checkpoint](APPLY_JOBS_REVIEW.md), and this report. The temporary TypeScript Next config introduced during deployment was replaced by the native JavaScript config; runtime compilation/package installation is no longer needed.

Sensitive exports, pinned connection metadata and the public test certificate remain under gitignored local `.data`; none was committed. Existing unrelated working-tree changes were preserved.
