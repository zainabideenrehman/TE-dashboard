# Personal VPS deployment

The existing Next.js app, its server routes and official Codex/Claude subprocesses run together in one container. This is not a second backend. Vercel remains separate and keeps its existing MCP method.

## Isolation and storage

- Container traffic is published only to host `127.0.0.1:3100`; the container-private Next.js listener uses `0.0.0.0:3000`. Do not publish port 3100 publicly.
- Owner-authorized policy since 2026-12-02: this dashboard's HTTPS login is reachable from any client IP. Production dashboard login, MCP authentication and loopback-only backend publishing remain mandatory. Do not restore a fixed-IP allowlist or disable authentication. This policy change applies only to this dashboard, not other sites, SSH or firewall rules.
- One Node process/container only. Local execution ownership and metadata locks are not distributed.
- The container runs as UID/GID 1000, without Linux capabilities, with a read-only root filesystem, writable private state mounts and bounded memory/CPU/logs.
- Pre-create writable host directories owned by UID/GID 1000, mode 700: `shared/data`, `shared/proposals`, `shared/workspaces`, `shared/key` and `shared/tls`. Missing bind directories must not be left root-owned.
- `shared/runtime.env` and `shared/key/google-service-account.json` must be mode 600. They are runtime-only and never part of Git or the image.
- The named `te-dashboard_cli-home` volume is managed only by the official CLIs. Never inspect, copy, print, commit or upload CLI OAuth caches. Do not remove this volume when updating.
- Registry/SQLite, drafts, workspaces and CLI login state survive container replacement. Source Sheets remain read-only. Local Mac chat history is not automatically migrated.

## Initial configuration

From the configured local repository, use a fresh gitignored output directory:

```sh
node scripts/prepare-vps.mjs .data/vps-export https://dashboard.aiemulsion.com
```

This exports existing account hashes (not plaintext passwords), a new dashboard session secret, Google service-account credentials and published source mappings. It excludes model API keys, CLI authentication, GitHub OAuth, Blob settings and cached business records. It refuses to overwrite an existing export. Do not rerun it over active server configuration to rotate secrets accidentally.

Transfer the export over verified SSH to the application's private bootstrap directory, then install explicitly:

```sh
install -m 600 shared/bootstrap/runtime.env shared/runtime.env
install -m 600 shared/bootstrap/google-service-account.json shared/key/google-service-account.json
install -m 600 shared/bootstrap/registry-google.json shared/data/registry-google.json
```

Run these only for initial provisioning, not to overwrite a running registry during updates. Transfer selected saved routine folders to `shared/proposals` separately. Never upload the whole local environment, account handoff file or CLI home directory.

The VPS source clone lives at `/home/ubuntu/te-dashboard/repository` and tracks `feature/integrations-apply-workflow`. All new releases must come from committed/pushed code. The updater fast-forwards that branch and creates a detached Git worktree in `releases/git-<full-commit>`; do not deploy copied local snapshots or edit source directly on the VPS. See [the single operational workflow](../../DEPLOYMENT_WORKFLOW.md) for automatic pull deployment, recovery, and development from another computer.

## Build and start

For routine updates, push tested commits to the deployment branch. The application-specific systemd timer pulls and deploys them; no developer SSH session is needed. To run the same updater manually on the server:

```sh
bash /home/ubuntu/te-dashboard/repository/deploy/vps/update.sh
```

Initial provisioning uses the reviewed Git worktree's Compose file and the `te-dashboard` project name. Advance `current` only after verification. The Git updater performs lint, typechecks, the full tests, production build, active-writer draining and authenticated smoke checks, with app-only rollback on failure. Build typechecking uses a 3 GB heap and one worker; the running app has a separate 1.5 GB memory cap. Do not disable checks to bypass failures. Docker must already be enabled at boot; `unless-stopped` restarts this container without an SSH window.

Render [the Nginx template](nginx-ip.conf) with the actual server IP and absolute private state directory. Its HTTPS login is intentionally reachable from any client IP; production authentication must be configured and anonymous private-API denial verified before installation. Back up only the existing dashboard site, validate with `sudo nginx -t`, then gracefully reload Nginx. IP-only access uses port 8443 to avoid changing existing port-443 default TLS behaviour (IP clients may not send SNI). Leave existing sites and HTTP IP routes intact. The initial self-signed IP certificate is not browser-trusted and has an expiry; replace it with a trusted domain certificate before expiry. Do not disable TLS verification globally or publicly publish port 3100. Proxy changes are explicit operator actions, not automatically installed by the Git updater.

Codex 0.172's bubblewrap backend needs namespaces unavailable under this Docker profile. Keep its read-only policy and all container restrictions. For this text-only proposal/chat worker, disable the stable shell tool using `docker exec te-dashboard-dashboard-1 codex features disable shell_tool`; the CLI persists its own configuration. Do not enable privileged mode, disable sandboxing, or change shared-host kernel settings. Verify a real generation after login before claiming this compatibility configuration is working end to end.

## One-time CLI sign-in

On the VPS, authenticate the official CLI directly in the running container:

```sh
docker exec -it te-dashboard-dashboard-1 codex login --device-auth
docker exec te-dashboard-dashboard-1 codex login status
```

Follow the CLI's instructions in your own terminal/browser; do not send the code or tokens through chat. Device login may need enabling in ChatGPT security settings. If it is unavailable, use the [official SSH callback-forwarding fallback](https://learn.chatgpt.com/docs/auth#login-on-headless-devices), never the auth-cache-copy fallback. Container callback forwarding needs additional explicit loopback-only port configuration before using that fallback.

Claude is installed but remains unavailable until its owner signs in directly as well; check `docker exec te-dashboard-dashboard-1 claude auth --help` for its login command. Credentials are never needed in the app environment. CLI child processes receive a small environment allowlist, not dashboard credentials or model API keys. Codex uses a read-only sandbox and `--skip-git-repo-check` because each conversation has its own empty directory; this does not grant filesystem writes.

## Verification and operations

```sh
docker exec te-dashboard-dashboard-1 node scripts/vps-smoke.mjs
docker inspect --format '{{.State.Health.Status}} {{.RestartCount}}' te-dashboard-dashboard-1
docker logs --tail 50 te-dashboard-dashboard-1
```

The smoke check keeps a five-minute dashboard session in memory only. It checks unauthenticated rejection, authenticated Sheet reads, saved drafts, SQLite initialization and CLI readiness, and prints no secrets or employee records. CLI status must show logged in before claiming generation works. Finish verification by generating one real user-selected job and reviewing the result; nothing is submitted to Upwork automatically.

Back up private data and proposals securely. Do not copy CLI auth caches into backups managed by the dashboard. Never use `docker compose down -v`, broad prune commands or operations on other projects as part of an update. For a domain change, update the dashboard Nginx site and exact `DASHBOARD_ORIGIN`, then recreate only this container. A network/public-IP change must not require a dashboard configuration change under the current owner-approved policy. Keep HTTPS and sign-in checks enforced.

### Dashboard domain

The dashboard domain is `dashboard.aiemulsion.com`, with DNS pointing to this VPS. Use [the dedicated domain template](nginx-domain.conf), rendered with that host, `/var/www/te-dashboard-acme` and `/etc/letsencrypt/live/dashboard.aiemulsion.com`. First enable only its HTTP challenge server, issue a certificate with Certbot's webroot authenticator, then install both server blocks after the certificate exists. Validate `nginx -t` before every graceful reload. Keep all other site files and default virtual hosts intact. Certificate renewal must retain the webroot challenge location and reload Nginx after renewal.

Set only `DASHBOARD_ORIGIN` in the private runtime configuration to `https://dashboard.aiemulsion.com`. Under the deployment lock, check for active writers and recreate only the dashboard container using its recorded deployed image and release. Verify the trusted certificate, login, anonymous API denial and authenticated smoke checks using the domain before reporting the change complete. This is an explicit operator action, separate from automatic Git updates; never commit the runtime configuration or certificate keys.
