#!/usr/bin/env bash
# Start everything: build ground data if missing, then the Python API, the local fake Tales room, and the Vite dev server.
# Ports: EXIT12N_API_PORT (default 5112), EXIT12N_WEB_PORT (default 5173), the fake room's TALES_FAKE_PORT (5151).
# EXIT12N_NEIGHBOURS (default 3, 0 for none) simulated neighbours circle the ramp on the live channel, presence only
# (check-it-works/60-simulate-the-neighbours.py), so their ghosts are on the map from the start. Local only: the
# build and deploy paths never run this script. A SIGTERM or Ctrl-C to the script stops every child it started.
# Each must be free: a port another process already holds stops the script with a message, rather than
# proxying to whatever answers there. Variables set by the caller win over .env.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [ -f .env ]; then CALLER_ENV="$(export -p)"; set -a; . ./.env; set +a; eval "$CALLER_ENV"; fi
export PYTHONPATH="$ROOT/10-fetch-the-ground:$ROOT/15-scan-the-structures:$ROOT/40-vote-on-proposals:$ROOT/60-describe-hotspots:$ROOT/65-render-the-votes${PYTHONPATH:+:$PYTHONPATH}"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { echo "No .venv: run  uv venv --python 3.12 && uv pip install -r 00-set-up/requirements.txt"; exit 1; }
"$ROOT/00-set-up/10-install-the-hook.sh" "$PY" >/dev/null
[ -d node_modules ] || { echo "No node_modules: run  npm install"; exit 1; }
if [ ! -f 10-fetch-the-ground/data/site.json ]; then
  echo "== fetching the ground and the site (first run, about two minutes)"; "$PY" 10-fetch-the-ground/00-fetch-the-ground.py
fi
PORT="${EXIT12N_API_PORT:-5112}"
export EXIT12N_WEB_PORT="${EXIT12N_WEB_PORT:-5173}"
TALES_PORT="${TALES_FAKE_PORT:-5151}"
export TALES_BASE_URL="${TALES_BASE_URL:-http://localhost:$TALES_PORT}"

# Something already accepts connections on this port (IPv4 or IPv6 loopback).
taken() { nc -z 127.0.0.1 "$1" 2>/dev/null || nc -z ::1 "$1" 2>/dev/null; }
refuse_taken() { # name port
  if taken "$2"; then
    echo "!! port $2 is already in use by another process, so the $1 cannot start there." >&2
    echo "   Stop that process, or pick another port (${3})." >&2
    exit 1
  fi
}
# Wait about 5 s for the child to answer its URL; stop the script if it died first.
wait_healthy() { # name pid url
  for _ in $(seq 1 25); do
    kill -0 "$2" 2>/dev/null || { echo "!! the $1 (pid $2) exited during start-up; see its error above." >&2; exit 1; }
    curl -s -m 1 -o /dev/null "$3" && return 0
    sleep 0.2
  done
  echo "!! the $1 (pid $2) did not answer $3 within 5 s." >&2
  exit 1
}

refuse_taken API "$PORT" "EXIT12N_API_PORT=..."
refuse_taken "Vite dev server" "$EXIT12N_WEB_PORT" "EXIT12N_WEB_PORT=..."
FAKE_TALES=0
if [ "$TALES_BASE_URL" = "http://localhost:$TALES_PORT" ]; then FAKE_TALES=1; refuse_taken "fake Tales room" "$TALES_PORT" "TALES_FAKE_PORT=... and TALES_BASE_URL=http://localhost:..."; fi

PIDS=()
# Stop every child and its descendants (npm's vite and esbuild, uvicorn's workers), not only the direct children:
# on Linux a killed npm leaves vite running and a killed uvicorn takes a moment, so each tree is told, waited for
# (about 3 s) and then killed outright. Nothing of the stack may survive the script.
stop_tree() { for c in $(pgrep -P "$1" 2>/dev/null); do stop_tree "$c"; done; kill "$1" 2>/dev/null || true; }
stop_all() {
  for p in "${PIDS[@]}"; do stop_tree "$p"; done
  for _ in $(seq 1 15); do alive=0; for p in "${PIDS[@]}"; do kill -0 "$p" 2>/dev/null && alive=1; done; [ "$alive" = 0 ] && break; sleep 0.2; done
  for p in "${PIDS[@]}"; do for c in $(pgrep -P "$p" 2>/dev/null); do kill -9 "$c" 2>/dev/null || true; done; kill -9 "$p" 2>/dev/null || true; done
}
trap 'stop_all' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
"$PY" -m uvicorn serve_the_votes:app --port "$PORT" --host 127.0.0.1 --app-dir 40-vote-on-proposals --log-level warning &
PIDS+=($!)
wait_healthy API "$!" "http://127.0.0.1:$PORT/api/health"
echo "== API on http://127.0.0.1:$PORT"
if [ "$FAKE_TALES" = 1 ]; then
  EXIT12N_API_URL="http://127.0.0.1:$PORT" TALES_FAKE_PORT="$TALES_PORT" TALES_NAMESPACE=exit12n:local "$PY" 60-describe-hotspots/20-fake-a-tales-room.py &
  PIDS+=($!)
  wait_healthy "fake Tales room" "$!" "http://127.0.0.1:$TALES_PORT/_fake/state"
  echo "== fake Tales room on $TALES_BASE_URL (local only)"
fi
NEIGHBOURS="${EXIT12N_NEIGHBOURS:-3}"
if [ "$NEIGHBOURS" != 0 ]; then
  "$PY" check-it-works/60-simulate-the-neighbours.py --url "ws://127.0.0.1:$PORT/api/live" --agents "$NEIGHBOURS" >/dev/null &
  PIDS+=($!)
  echo "== $NEIGHBOURS neighbours circling the ramp (EXIT12N_NEIGHBOURS=0 turns them off)"
fi
# in the background and waited for, so a SIGTERM reaches the trap at once rather than after Vite exits
npm run dev &
PIDS+=($!)
wait "$!"
