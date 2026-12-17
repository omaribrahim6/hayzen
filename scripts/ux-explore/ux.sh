#!/usr/bin/env bash
# Drive lane n's headless browser: ux.sh <n> <playwright-cli command...>
#   ux.sh 2 open http://127.0.0.1:5182/   ux.sh 2 snapshot   ux.sh 2 click e14   ux.sh 2 console   ux.sh 2 --help
HERE="$(cd "$(dirname "$0")" && pwd)"; N=${1:?lane number}; shift
[ -x "$HERE/node_modules/.bin/playwright-cli" ] || { echo "run: npm --prefix scripts/ux-explore install && $HERE/node_modules/.bin/playwright-cli install-browser chromium" >&2; exit 1; }
cd "$HERE" && exec ./node_modules/.bin/playwright-cli -s="lane$N" "$@"
