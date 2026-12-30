#!/usr/bin/env bash
# Run from a dedicated clone. A normal Git push triggers the existing CI/deploy workflows.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
repo=$(git rev-parse --show-toplevel)
state="$repo/.newsroom"
mkdir -p "$state"
command -v flock >/dev/null || { echo 'Install flock to run the newsroom' >&2; exit 1; }
exec 9>"$state/worker.lock"
flock -n 9 || { echo 'Newsroom is already running'; exit 0; }
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=15'
branch=${NEWS_BRANCH:-main}
git check-ref-format --branch "$branch" >/dev/null
case ${NEWS_PUBLISH:-0} in 0|1) ;; *) echo 'NEWS_PUBLISH must be 0 or 1' >&2; exit 2;; esac
rm -f "$state/tested-pack.json"
git fetch --quiet origin "refs/heads/$branch"
base=$(git rev-parse FETCH_HEAD)
if [[ -n ${NEWS_EXPECT_REV:-} && $base != "$NEWS_EXPECT_REV" ]]; then
  echo 'Upstream revision changed; refusing to run an unexpected checkout' >&2
  exit 1
fi
work=$(mktemp -d)
outcome=failed
cleanup() {
  if [[ -f $work/packages/newsroom/monitor.mjs ]]; then
    (cd "$work" && node packages/newsroom/monitor.mjs record "$state" "$outcome") || echo 'Could not record worker status' >&2
  fi
  cd "$repo"
  git worktree remove --force "$work" 2>/dev/null || rmdir "$work" 2>/dev/null || true
}
trap cleanup EXIT
git worktree add --quiet --detach "$work" "$base"
cd "$work"
[[ -f packages/newsroom/publish.mjs ]] || { echo 'Waiting for the newsroom changes to merge'; exit 0; }
mkdir -p .newsroom
for name in history rolling; do
  if [[ -f $state/$name.json ]]; then cp "$state/$name.json" .newsroom/; fi
done
npm ci --no-audit --no-fund
npm run build -w packages/shared
# Preserve fresh feed history even when the model is busy or rejects the batch.
result=0
npm run newsroom -- stage || result=$?
for name in history rolling report editorial-log evidence current-events; do
  if [[ -f .newsroom/$name.json ]]; then
    cp ".newsroom/$name.json" "$state/$name.tmp"
    mv "$state/$name.tmp" "$state/$name.json"
  elif [[ $name != history && $name != rolling ]]; then
    rm -f "$state/$name.json"
  fi
done
if [[ $result == 75 ]]; then outcome=busy; echo 'Model busy; skipping run'; exit 0; fi
if [[ $result != 0 ]]; then exit "$result"; fi
pack=packages/shared/src/questions/current-events.json
if git diff --quiet -- "$pack"; then outcome=unchanged; echo 'No publishable change'; exit 0; fi
npm run build
NEWS_CHECK_STAGED_PACK=1 npm test
[[ $(git diff --name-only) == "$pack" ]] || { echo 'Unexpected tracked changes' >&2; exit 1; }
git diff --check -- "$pack"
if [[ ${NEWS_PUBLISH:-0} != 1 ]]; then
  cp "$pack" "$state/tested-pack.json"
  outcome=tested
  echo 'Dry run passed; nothing pushed.'
  exit 0
fi
git add -- "$pack"
git commit --only -m 'chore: refresh current events from the local newsroom' -- "$pack"
# No force, no rebase: if the remote moved, discard this checkout and try next run.
git push origin "HEAD:refs/heads/$branch"
outcome=published
