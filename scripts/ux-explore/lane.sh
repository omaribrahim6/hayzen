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
RUN="${UX_RUN_DIR:-${TMPDIR:-/tmp}/hayzen-ux}"; RUN="${RUN%/}"
N=${1:?lane number}; CMD=${2:?command}
case "$N" in *[!0-9]*|0?*) echo "lane must be a number: $N" >&2; exit 2 ;; esac
L="$RUN/lane$N"; SERVER_PORT=$((37900+N)); WEB_PORT=$((5180+N))
mkdir -p -m 700 "$RUN"
[ -d "$RUN" ] && [ ! -L "$RUN" ] && [ -O "$RUN" ] && chmod go-w "$RUN" ||
  { echo "$RUN is not a folder of yours; set UX_RUN_DIR to one that is" >&2; exit 1; }
mkdir -p "$L"

# Servers run as plain node processes, so the recorded pid is the server itself.
# A pid can be reused after a crash or reboot, so stop it only if its command line has the lane's own arguments, $2.
command_line() { { tr '\0' ' ' <"/proc/$1/cmdline" || ps -ww -p "$1" -o args=; } 2>/dev/null; }
runs() { case "$(command_line "$1") " in *" $2 "*) ;; *) return 1 ;; esac; }
child_pids() {
  if [ -r "/proc/$1/task/$1/children" ]; then cat "/proc/$1/task/$1/children"; else
    ps -ww -o pid=,ppid= -A 2>/dev/null | awk -v parent="$1" '$2 == parent { print $1 }'
  fi
}
kill_tree() {
  local pid="$1" child
  for child in $(child_pids "$pid"); do
    case "$child" in ""|*[!0-9]*|0|1) continue ;; esac
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null
}
stop_server() {
  local pid; pid="$(cat "$L/$1.pid" 2>/dev/null)" || return 0
  case "$pid" in ""|*[!0-9]*|0*|1) rm -f "$L/$1.pid"; return 0 ;; esac
  if kill -0 "$pid" 2>/dev/null && [ -z "$(command_line "$pid")" ]; then
    echo "cannot tell whether pid $pid is lane $N's $1; stop it yourself and delete $L/$1.pid" >&2; return 1
  fi
  if runs "$pid" "$2"; then
    kill_tree "$pid"
    for _ in 1 2 3 4 5 6 7 8 9 10; do runs "$pid" "$2" || break; sleep 0.5; done
    ! runs "$pid" "$2" || { echo "lane $N $1 (pid $pid) did not stop" >&2; return 1; }
  fi
  rm -f "$L/$1.pid"
}
stop_lane() {
  local failed=0
  stop_server server "$HERE/lane-server.mts --lane=$N" || failed=1
  stop_server web "--outDir $L/web" || failed=1
  return $failed
}
# Ask Node whether anything accepts TCP connections on the port, with no extra tools and no HTTP request.
listening() {
  node -e '
    const socket = require("node:net").connect({ host: "127.0.0.1", port: Number(process.argv[1]) });
    const finish = (code) => { socket.destroy(); process.exit(code); };
    socket.setTimeout(500, () => finish(1));
    socket.once("connect", () => finish(0));
    socket.once("error", () => finish(1));
  ' "$1" >/dev/null 2>&1
}
answers() { curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$1/"; }

case "$CMD" in
  build)
    cd "$REPO/apps/web" && VITE_HAYZEN_WS_URL="ws://127.0.0.1:$SERVER_PORT/rpc" VITE_HAYZEN_TOKEN="ux-lane-$N-token" \
      npx vite build --outDir "$L/web" --emptyOutDir >"$L/build.log" 2>&1 && echo "built lane $N" || { tail -20 "$L/build.log"; exit 1; } ;;
  start)
    [ -d "$L/web" ] || bash "$HERE/lane.sh" "$N" build || exit 1
    stop_lane || exit 1
    for port in "$SERVER_PORT" "$WEB_PORT"; do
      ! listening "$port" || { echo "port $port is already in use" >&2; exit 1; }
    done
    mkdir -p "$L/data" "$L/shots"
    (cd "$REPO/apps/server" && LANE=$N LANE_DATA="$L/data" LANE_WEB="$L/web" exec nohup node --import tsx "$HERE/lane-server.mts" "--lane=$N") >"$L/server.log" 2>&1 </dev/null &
    echo $! >"$L/server.pid"
    (cd "$REPO/apps/web" && exec nohup node node_modules/vite/bin/vite.js preview --outDir "$L/web" --host 127.0.0.1 --port "$WEB_PORT" --strictPort) >"$L/web.log" 2>&1 </dev/null &
    echo $! >"$L/web.pid"
    for _ in $(seq 100); do answers "$SERVER_PORT" && answers "$WEB_PORT" && break; sleep 0.2; done
    cat "$L/server.log"
    answers "$SERVER_PORT" && answers "$WEB_PORT" || { cat "$L/web.log"; echo "lane $N did not start" >&2; exit 1; }
    echo "app: http://127.0.0.1:$WEB_PORT/  (data: $L/data)" ;;
  stop) stop_lane && echo "stopped lane $N" ;;
  restart) bash "$HERE/lane.sh" "$N" stop && bash "$HERE/lane.sh" "$N" start ;;
  reset) bash "$HERE/lane.sh" "$N" stop && rm -rf "$L/data" && bash "$HERE/lane.sh" "$N" start ;;
  *) echo "unknown command: $CMD" >&2; exit 2 ;;
esac
