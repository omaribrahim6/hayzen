#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -r "$tmp"' EXIT
pnpm exec tsx ops/insights/schools.ts >"$tmp/schools.json"
cd ops/insights
tar -czf - Dockerfile compose.yml init.sql package*.json *.mjs *.html check.sh telemetry.ts -C "$tmp" schools.json
