# Source of truth and deployment workflow

This is the current operational guide. Earlier milestone reports describe historical snapshots; do not use their file-transfer steps for updates.

## One source of application code

- GitHub repository: https://github.com/zainabideenrehman/TE-dashboard
- Deployment branch: `feature/integrations-apply-workflow`.
- VPS: `ubuntu@37.27.14.2`.
- Dashboard: https://dashboard.aiemulsion.com (trusted HTTPS and dashboard login; reachable from any client IP, as explicitly authorized by the owner on 2026-12-02). Use this configured origin rather than the legacy self-signed IP endpoint.
- Architecture: one Next.js container containing the UI, routes and official subscription CLIs. Vercel remains a separate deployment using the existing MCP method. This change does not deploy a second backend or change Vercel configuration.

```text
Any development computer
  → test, commit and push the feature branch to GitHub
  → VPS timer pulls that same branch (fast-forward only)
  → lint + typecheck + tests + Docker production build
  → defer replacement if proposal/chat writers are active
  → replace only the dashboard container + authenticated smoke checks
  → record the exact commit, or restore the previous image on failure
```

No development computer is part of runtime or deployment. No source snapshots, `rsync`, manual server source edits, GitHub Actions SSH secrets or model API keys are needed for routine updates. The VPS checks GitHub about every two minutes **after the previous check completes**; tests and image building add time. This is a server-side pull deployment pipeline, not a GitHub Actions workflow. Test/build failures appear in the VPS service journal, not as GitHub status checks.

## Developing from another computer

```sh
git clone --branch feature/integrations-apply-workflow https://github.com/zainabideenrehman/TE-dashboard.git
cd TE-dashboard
npm ci
cp .env.example .env.local
npm run dev
```

The example configuration uses synthetic/demo data by default. Access to production Sheets requires separately authorized local configuration; it is not downloaded from GitHub. The live VPS already has its own configuration and CLI login, so a new developer computer does not need a model sign-in to deploy code or to use the hosted dashboard. Local AI generation requires that computer's own official CLI login.

For every implementation milestone:

```sh
git pull --ff-only
npm run lint
npm run typecheck
npm test
git status --short
git add <reviewed-source-files>
node scripts/check-source.mjs --staged
git commit -m "Describe the completed change"
git push origin feature/integrations-apply-workflow
```

Review staged files before committing. Never force-push this deployment branch. A diverged or dirty VPS checkout stops instead of deleting edits or resetting Git. Pushes to another branch do not deploy this service. Changes to the tracked deployment branch are trusted to run on the VPS: restrict repository write access accordingly.

Do not run a production build into a running local server's `.next` directory. The VPS production build runs in an isolated Docker build stage, using `npm ci` and the committed lockfile. The Node base image digest and both CLI package versions are pinned in the Dockerfile; upgrades need a reviewed code change. It receives no live runtime configuration. No AI requests or source-Sheet writes are part of tests or deployment checks.

## Server layout

| Server path | Purpose |
| --- | --- |
| `/home/ubuntu/te-dashboard/repository` | Clean Git checkout tracking the feature branch; fast-forwarded by the updater |
| `/home/ubuntu/te-dashboard/releases/git-<full-commit>` | Detached Git worktree for one immutable source revision; not a copied snapshot |
| `/home/ubuntu/te-dashboard/current` | Symlink to the last verified running release |
| `/home/ubuntu/te-dashboard/shared/runtime.env` | Private dashboard/Google runtime configuration; never Git/image content |
| `/home/ubuntu/te-dashboard/shared/data` | Source registry, local chat SQLite, temporary deployment drain marker |
| `/home/ubuntu/te-dashboard/shared/proposals` | Job briefs, current proposals, screening answers, research notes, revision histories, attachments |
| `/home/ubuntu/te-dashboard/shared/workspaces` | Empty per-conversation CLI working directories |
| `/home/ubuntu/te-dashboard/shared/deployed-commit` | Last successful full Git commit |
| `/home/ubuntu/te-dashboard/shared/failed-commit` | Last failed candidate, if any; prevents retrying the same failure forever |
| Docker volume `te-dashboard_cli-home` | Official CLIs' own persistent sign-in and configuration; never inspect/copy/export its auth files |

Replacing an image does not erase data or require signing in on each deployment. The official CLIs can still require renewed owner sign-in when their own sessions expire. Claude cannot be used until its owner completes its separate sign-in; installing deployment automation does not activate a subscription.

Runtime state and local secret folders are gitignored and excluded from Docker build context. Private brand source PDFs/archives are also excluded; the application-ready logo is committed under [public/brand](public/brand). Model credentials, account handoff files, Google keys, browser cookies, chat history and saved proposals are not part of the source commit.

## Deployment safety and recovery

The tracked updater is [update.sh](deploy/vps/update.sh). The app image is tagged `te-dashboard:git-<full-commit>` and embeds that revision in its OCI label and `APP_REVISION`. The authenticated `/api/internal/deployment` endpoint exposes only revision/drain/activity counts, not environment values or job content.

The deployer runs the source safety scanner against the Git-only release before building. The live container stays up during the candidate build. Before replacement, a private drain marker temporarily returns `503` with `Retry-After` for new authenticated API writes (except sign-in/out) and prevents new CLI processes. Existing proposal batches, revisions and chat processes are counted. Drain probes run `docker exec te-dashboard-dashboard-1 node scripts/deployment-check.mjs --drained` using the running image's own script/authentication implementation, both before and after replacement. Candidate source is not piped into the old image: its helper imports and session contract may differ. If any writer remains active, the check removes the marker and defers deployment; it does not cancel the writer. Reads remain available. There is a short normal restart window when an idle app is replaced; this is not zero-downtime hosting. An exclusive subsequent check clears a stale drain marker left by a killed updater, including on an unchanged-commit check.

An authenticated post-start smoke check verifies login guards, saved-routine reads, SQLite, CLI readiness and source reads. A failing candidate restores only the previous dashboard image. The successful-release pointer/commit is not advanced on failure. A failed SHA is not automatically rebuilt repeatedly: push a fix or inspect the cause and explicitly retry. Existing releases and rollback images are retained; automatic pruning and off-server backups are **not configured**. Monitor disk space and plan secure backups separately.

The updater does not restart Nginx, PM2 or other containers; it never runs broad stop/prune commands, removes volumes or resets Git. Runtime memory/CPU/PID limits, loopback publishing, read-only container filesystem, Google read-only scope, HTTPS and production authentication stay in place. The owner explicitly removed this dashboard's client-IP allowlist on 2026-12-02 so existing account holders can sign in from other networks. Do not silently restore a fixed-IP rule. This exception does not authorize opening backend port 3100, disabling authentication, changing SSH/firewalls or modifying other Nginx sites.

### Operator checks (not needed for routine pushes)

```sh
sudo systemctl status te-dashboard-update.timer --no-pager
sudo journalctl -u te-dashboard-update.service -n 100 --no-pager
cat /home/ubuntu/te-dashboard/shared/deployed-commit
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' te-dashboard-dashboard-1
```

If a test/build/smoke failure needs a deliberate retry after investigation:

```sh
bash /home/ubuntu/te-dashboard/repository/deploy/vps/update.sh --retry
```

The file lock prevents manual and scheduled deployment overlap. A corrected new commit is picked up automatically. In an emergency, an operator can stop just `te-dashboard-update.timer`; this does not stop the dashboard. Re-enable it after resolving the issue. Every supported running image already includes its own deployment-check script. The old one-time `--allow-legacy` migration is no longer supported for prehistoric images without that script; it cannot supply missing code to a running image.

## One-time timer installation

The repository must already be a clean checkout of the feature branch and the existing private state, proxy, Docker setup and current release must be present. Initial provisioning is documented in [the VPS setup guide](deploy/vps/README.md). Once the reviewed deployment commit is pushed and pulled, run on the VPS:

```sh
bash /home/ubuntu/te-dashboard/repository/deploy/vps/update.sh
sudo install -m 644 /home/ubuntu/te-dashboard/repository/deploy/vps/te-dashboard-update.service /etc/systemd/system/te-dashboard-update.service
sudo install -m 644 /home/ubuntu/te-dashboard/repository/deploy/vps/te-dashboard-update.timer /etc/systemd/system/te-dashboard-update.timer
sudo systemctl daemon-reload
sudo systemctl enable --now te-dashboard-update.timer
```

Only these two dashboard-specific units are installed. Code updates to `update.sh` are used on the next invocation. Systemd unit definition changes and secret/proxy changes intentionally require an operator review/reload; they are not applied silently by a source push. No inbound deployment endpoint or developer SSH key is stored in GitHub.

## Next stage

The project/case-study/demo catalog is now a supported source type. See [catalog setup and evidence selection](PROJECT_CATALOG.md) and [dashboard-managed writing settings and job conversations](WRITING_WORKSPACE.md). Code deployment and explicit source registration remain separate actions: a Git update never replaces private registry state. Source business records remain in Sheets; proposals, their revisions, writing settings and conversation messages remain private VPS state, not Git history. Writing configuration is stored at the root of the existing persistent proposals mount; it needs no new volume or infrastructure change.

For dashboard roles, one-time password handoff, personal profiles/photos and persistent account recovery limitations, see [User management](USER_MANAGEMENT.md). Managed users and versioned photos use the existing private data mount; code deployment does not overwrite them. The smoke scripts use current managed hashes/session revisions rather than stale bootstrap hashes. Vercel/Cloud Run account management stays read-only until a durable store exists; automatic/off-server backups remain unconfigured.
