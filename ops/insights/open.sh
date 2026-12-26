#!/bin/sh
set -eu
umask 077
host="${1:-${HAYZEN_INSIGHTS_HOST:?Set HAYZEN_INSIGHTS_HOST or pass the SSH destination}}"
cd "$(dirname "$0")/../.."
dir="$HOME/hayzen-insights"
mkdir -p "$dir"
tmp="$(mktemp -d "$dir/.report.XXXXXX")"
trap 'rm -r "$tmp"' EXIT
pnpm exec tsx ops/insights/schools.ts >"$tmp/schools.json"
{
  cat ops/insights/stats.mjs
  cat <<'JS'
const { sql } = await import("./store.mjs");
process.stdout.write(JSON.stringify(await stats(sql)));
await sql.end();
JS
} | ssh -- "$host" 'docker exec -i hayzen-insights node --input-type=module -' >"$tmp/stats.json"
if ! ssh -- "$host" 'docker exec hayzen-feedback node demand.mjs' >"$tmp/demand.json"; then
  echo "University request totals unavailable." >&2
  echo null >"$tmp/demand.json"
fi
node --input-type=module - "$tmp" >"$tmp/index.html" <<'JS'
import {readFileSync} from "node:fs";
import {render} from "./ops/insights/page.mjs";
const read = name => JSON.parse(readFileSync(process.argv[2]+"/"+name+".json","utf8"));
process.stdout.write(render(read("stats"), new Date(), read("schools"), read("demand")));
JS
out="$dir/index.html"
mv "$tmp/index.html" "$out"
echo "$out"
if command -v wslpath >/dev/null; then
  explorer.exe "$(wslpath -w "$out")" || true
elif command -v xdg-open >/dev/null; then
  xdg-open "$out"
else
  open "$out"
fi
