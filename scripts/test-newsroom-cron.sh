#!/usr/bin/env bash
# Exercise the production Git path against a throwaway local remote. No feeds or inference.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/worker"/{scripts,packages/newsroom,packages/shared/src/questions} "$tmp/bin"
cp scripts/newsroom-cron.sh "$tmp/worker/scripts/"
cp packages/newsroom/monitor.mjs "$tmp/worker/packages/newsroom/"
cd "$tmp/worker"
export NEWS_BRANCH=main NEWS_PUBLISH=0 GIT_ALLOW_PROTOCOL=file
pack=packages/shared/src/questions/current-events.json
git init -q -b main
git config user.name 'Newsroom test'
git config user.email 'worker@example.invalid'
git config commit.gpgsign false
touch packages/newsroom/publish.mjs
echo '[]' > "$pack"
git add .
git commit -qm initial
git init -q --bare "$tmp/remote"
git remote add origin "$tmp/remote"
git push -q origin main
base=$(git rev-parse HEAD)
printf '%s\n' '#!/bin/bash' 'set -eu' \
  'if [[ $1 == test ]]; then [[ $NEWS_CHECK_STAGED_PACK == 1 ]]; exit "${FAIL_TESTS:-0}"; fi' \
  'if [[ ${2:-} == newsroom ]]; then' \
  '  if [[ ${BUSY:-0} == 1 ]]; then exit 75; fi' \
  '  echo "[1]" > packages/shared/src/questions/current-events.json' \
  'fi' > "$tmp/bin/npm"
chmod +x "$tmp/bin/npm"
export PATH="$tmp/bin:$PATH"
if NEWS_EXPECT_REV=wrong bash scripts/newsroom-cron.sh; then exit 1; fi
export NEWS_EXPECT_REV="$base"
check() {
  node -e 'if (require("./.newsroom/status.json").outcome !== process.argv[1]) process.exit(1)' "$1"
}
bash scripts/newsroom-cron.sh
check tested
test -s .newsroom/tested-pack.json
export NEWS_PUBLISH=1
BUSY=1 bash scripts/newsroom-cron.sh
check busy
test ! -e .newsroom/tested-pack.json
if FAIL_TESTS=1 bash scripts/newsroom-cron.sh; then exit 1; fi
check failed
test "$(git --git-dir="$tmp/remote" rev-parse main)" = "$base"
bash scripts/newsroom-cron.sh
check published
unset NEWS_EXPECT_REV
test "$(git --git-dir="$tmp/remote" diff --name-only "$base" main)" = "$pack"
bash scripts/newsroom-cron.sh
check unchanged
test "$(git rev-parse HEAD)" = "$base"
git diff --exit-code -- "$pack"
echo 'Passed isolated dry run, busy skip, failed tests, pack-only push and no-op checks.'
