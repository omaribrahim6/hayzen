#!/bin/sh
set -eu
umask 077
host="${1:-${HAYZEN_INSIGHTS_HOST:?Set HAYZEN_INSIGHTS_HOST or pass the SSH destination}}"
page="$(dirname "$0")/page.mjs"
dir="${XDG_CACHE_HOME:-$HOME/.cache}/hayzen-insights"
mkdir -p "$dir"
out="$dir/index.html"
{
  cat "$page"
  cat <<'JS'
const { stats, sql } = await import("./store.mjs");
process.stdout.write(render(await stats(), new Date()));
await sql.end();
JS
} | ssh -- "$host" 'docker exec -i hayzen-insights node --input-type=module -' >"$out.new"
mv "$out.new" "$out"
echo "$out"
if command -v wslpath >/dev/null; then
  explorer.exe "$(wslpath -w "$out")" || true
elif command -v xdg-open >/dev/null; then
  xdg-open "$out"
else
  open "$out"
fi
