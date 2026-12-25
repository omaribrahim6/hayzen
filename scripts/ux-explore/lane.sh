#!/usr/bin/env bash
# One isolated Hayzen lane (local server + built web UI + throwaway data) per tester.
# usage: lane.sh <n> build|start|stop|restart|reset
#   build    bake the lane's server URL and token into its own web build
#   restart  stop and start, keeping data (like quitting and reopening the app)
#   reset    wipe the lane's data and start fresh (first run again)
# Lane n serves the app at http://127.0.0.1:518n/ and its server on port 3790n.
# All state lives under $UX_RUN_DIR (default: $TMPDIR/hayzen-ux), never in a real hayzen-data folder.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
RUN="${UX_RUN_DIR:-${TMPDIR:-/tmp}/hayzen-ux}"
N=${1:?lane number}; CMD=${2:?command}
L="$RUN/lane$N"; SERVER_PORT=$((37900+N)); WEB_PORT=$((5180+N))
mkdir -p "$L"

# Servers run as plain node processes, so the recorded pid is the server itself on every OS.
stop_server() {
  local pid; pid="$(cat "$L/$1.pid" 2>/dev/null)" || return 0
  kill "$pid" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  rm -f "$L/$1.pid"
}
answers() { curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$1/"; }

case "$CMD" in
  build)
    cd "$REPO/apps/web" && VITE_HAYZEN_WS_URL="ws://127.0.0.1:$SERVER_PORT/rpc" VITE_HAYZEN_TOKEN="ux-lane-$N-token" \
      npx vite build --outDir "$L/web" --emptyOutDir >"$L/build.log" 2>&1 && echo "built lane $N" || { tail -20 "$L/build.log"; exit 1; } ;;
  start)
    [ -d "$L/web" ] || bash "$HERE/lane.sh" "$N" build || exit 1
    stop_server server; stop_server web
    mkdir -p "$L/data" "$L/shots"
    (cd "$REPO/apps/server" && LANE=$N LANE_DATA="$L/data" LANE_WEB="$L/web" exec nohup node --import tsx "$HERE/lane-server.mts") >"$L/server.log" 2>&1 </dev/null &
    echo $! >"$L/server.pid"
    (cd "$REPO/apps/web" && exec nohup node node_modules/vite/bin/vite.js preview --outDir "$L/web" --host 127.0.0.1 --port "$WEB_PORT" --strictPort) >"$L/web.log" 2>&1 </dev/null &
    echo $! >"$L/web.pid"
    for _ in $(seq 100); do answers "$SERVER_PORT" && answers "$WEB_PORT" && break; sleep 0.2; done
    cat "$L/server.log"
    answers "$SERVER_PORT" && answers "$WEB_PORT" || { cat "$L/web.log"; echo "lane $N did not start" >&2; exit 1; }
    echo "app: http://127.0.0.1:$WEB_PORT/  (data: $L/data)" ;;
  stop) stop_server server; stop_server web; echo "stopped lane $N" ;;
  restart) bash "$HERE/lane.sh" "$N" stop; bash "$HERE/lane.sh" "$N" start ;;
  reset) bash "$HERE/lane.sh" "$N" stop; rm -rf "$L/data"; bash "$HERE/lane.sh" "$N" start ;;
  *) echo "unknown command: $CMD" >&2; exit 2 ;;
esac
