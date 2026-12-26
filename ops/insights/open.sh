#!/bin/sh
set -eu
umask 077
host="${1:-${HAYZEN_INSIGHTS_HOST:?Set HAYZEN_INSIGHTS_HOST or pass the SSH destination}}"
cd "$(dirname "$0")/../.."
directory="$(pnpm exec tsx ops/insights/schools.ts)"
dir="$HOME/hayzen-insights"
mkdir -p "$dir"
out="$dir/index.html"
{
  cat ops/insights/stats.mjs ops/insights/page.mjs
  printf '\nconst directory = %s;\n' "$directory"
  cat <<'JS'
const { sql } = await import("./store.mjs");
process.stdout.write(render(await stats(sql), new Date(), directory));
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
