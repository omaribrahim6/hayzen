#!/usr/bin/env bash
# Drive lane n's headless browser: ux.sh <n> <playwright-cli command...>
#   ux.sh 2 open http://127.0.0.1:5182/   ux.sh 2 snapshot   ux.sh 2 click e14   ux.sh 2 console   ux.sh 2 --help
# The CLI is fetched on demand, never installed into the repo (AGENTS.md: no Playwright dependency).
HERE="$(cd "$(dirname "$0")" && pwd)"; N=${1:?lane number}; shift
case "$N" in *[!0-9]*|0?*) echo "lane must be a number: $N" >&2; exit 2 ;; esac
PLAYWRIGHT_CLI="@playwright/cli@0.1.26"
# npx takes longer to find the CLI than most commands take to run, so remember where it put it.
# This file names a program to run, so it lives in the home folder, not in the shared temp folder.
FOUND="${XDG_CACHE_HOME:-$HOME/.cache}/hayzen-ux/${PLAYWRIGHT_CLI//[@\/]/_}.path"
CLI="$(cat "$FOUND" 2>/dev/null)"
if [ ! -f "$CLI" ] || [ ! -x "$CLI" ]; then
  CLI="$(npx --yes --package="$PLAYWRIGHT_CLI" -c 'command -v playwright-cli')" && [ -f "$CLI" ] && [ -x "$CLI" ] || exit 1
  mkdir -p -m 700 "$(dirname "$FOUND")" && echo "$CLI" >"$FOUND"
fi
cd "$HERE" && exec "$CLI" -s="lane$N" "$@"
