#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# The only source of deployable code is the configured Git branch. Runtime data
# and official CLI authentication never enter a checkout, release or image.
root="${TE_DASHBOARD_ROOT:-/home/ubuntu/te-dashboard}"
branch="feature/integrations-apply-workflow"
retry=false
legacy=false
for option in "$@"; do
  case "$option" in
    --retry) retry=true ;;
    --allow-legacy) legacy=true ;;
    *) echo "Usage: update.sh [--retry] [--allow-legacy]" >&2; exit 2 ;;
  esac
done
[[ "$root" = /* && "$root" != / && -d "$root/repository/.git" && -d "$root/shared/data" && -d "$root/releases" ]] || { echo "Invalid dashboard installation." >&2; exit 1; }
repository="$root/repository"
state="$root/shared"
container="te-dashboard-dashboard-1"
marker="$state/data/deployment-drain"
export GIT_TERMINAL_PROMPT=0 TE_DASHBOARD_STATE_DIR="$state"
exec 9>"$state/deployment.lock"
flock -n 9 || { echo "Another dashboard deployment owns the lock."; exit 0; }
# Holding the exclusive lock proves a marker from a killed prior updater is
# stale. Clear it even when this invocation will be an unchanged-commit no-op.
if [[ -f "$marker" ]]; then rm -f -- "$marker"; fi
[[ "$(git -C "$repository" branch --show-current)" = "$branch" ]] || { echo "Unexpected VPS branch; refusing to switch it silently." >&2; exit 1; }
[[ -z "$(git -C "$repository" status --porcelain)" ]] || { echo "VPS checkout has local changes; refusing to overwrite them." >&2; exit 1; }
git -C "$repository" pull --ff-only --no-rebase origin "$branch"
commit="$(git -C "$repository" rev-parse HEAD)"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || exit 1
if [[ -f "$state/deployed-commit" && "$(<"$state/deployed-commit")" = "$commit" ]]; then
  echo "Dashboard is already at $commit."; exit 0
fi
if ! "$retry" && [[ -f "$state/failed-commit" && "$(<"$state/failed-commit")" = "$commit" ]]; then
  echo "Commit $commit previously failed. Push a fix, or inspect and run --retry."; exit 0
fi
release="$root/releases/git-$commit"
if [[ ! -e "$release" ]]; then git -C "$repository" worktree add --detach "$release" "$commit"; fi
[[ "$(git -C "$release" rev-parse HEAD)" = "$commit" && -z "$(git -C "$release" status --porcelain)" ]] || { echo "Release checkout does not match the commit." >&2; exit 1; }
previous="$(readlink -f "$root/current")"
[[ "$previous" = "$root/releases/"* && -f "$previous/deploy/vps/compose.yaml" && -L "$root/current" ]] || { echo "Cannot identify a safe rollback release." >&2; exit 1; }
previous_image="$(docker inspect --format '{{.Image}}' "$container")"
previous_revision="$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")"
rollback="te-dashboard:rollback-$(date -u +%Y%m%dT%H%M%SZ)"
docker image tag "$previous_image" "$rollback"
image="te-dashboard:git-$commit"
switched=false
draining=false
record_failure=true
compose() {
  TE_DASHBOARD_IMAGE="$image" TE_DASHBOARD_REVISION="$commit" docker compose -p te-dashboard -f "$release/deploy/vps/compose.yaml" "$@"
}
cleanup() {
  result=$?
  trap - EXIT INT TERM
  if (( result != 0 )); then
    if "$record_failure"; then printf '%s\n' "$commit" > "$state/failed-commit"; fi
    if "$switched"; then
      echo "Candidate failed; restoring only the previous dashboard image." >&2
      if TE_DASHBOARD_IMAGE="$rollback" TE_DASHBOARD_REVISION="$previous_revision" docker compose -p te-dashboard -f "$previous/deploy/vps/compose.yaml" up -d --no-build --no-deps --wait --wait-timeout 180 dashboard; then
        ln -sfnT "$previous" "$root/current"
        echo "Previous dashboard restored." >&2
      else echo "CRITICAL: dashboard rollback needs operator attention." >&2; fi
    fi
  fi
  if "$draining"; then rm -f -- "$marker"; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The live container stays up while lint, typechecks, tests and the production
# build run in an isolated image. No live credentials are passed into the build.
(cd "$release" && node scripts/check-source.mjs)
compose build dashboard
printf '%s\n' "$commit" > "$marker"
draining=true
check_args=(--drained)
if "$legacy"; then check_args+=(--allow-legacy); fi
# Probe with the running image's own authentication implementation. In
# particular, managed password/role revisions must not be signed with an
# obsolete bootstrap hash or a candidate helper absent from the old image.
if docker exec "$container" node scripts/deployment-check.mjs "${check_args[@]}"; then
  :
else
  status=$?
  if (( status == 75 )); then
    record_failure=false
    echo "An AI writer is active; deployment deferred until a later check."; exit 0
  fi
  exit "$status"
fi
# Defense in depth, including the one-time legacy migration. Do not print CLI
# arguments, because those contain private prompts.
process_list="$(docker top "$container" -eo pid,comm)"
if printf '%s\n' "$process_list" | tail -n +2 | grep -Eiq 'codex|claude'; then
  record_failure=false
  echo "A CLI process is active; deployment deferred."; exit 0
fi
switched=true
compose up -d --no-build --no-deps --wait --wait-timeout 180 dashboard
docker exec "$container" node scripts/deployment-check.mjs --drained
docker exec "$container" node scripts/vps-smoke.mjs
[[ "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$commit" ]] || { echo "Running image revision mismatch." >&2; exit 1; }
ln -sfnT "$release" "$root/current"
printf '%s\n' "$commit" > "$state/deployed-commit"
if [[ -f "$state/failed-commit" ]]; then rm -f -- "$state/failed-commit"; fi
echo "Deployed and verified Git commit $commit. Other services were not restarted."
