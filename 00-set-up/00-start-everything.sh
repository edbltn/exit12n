#!/usr/bin/env bash
# Start everything: build ground data if missing, then the Python API, the local fake Tales room, and the Vite dev server.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
export PYTHONPATH="$ROOT/10-fetch-the-ground:$ROOT/15-scan-the-structures:$ROOT/40-vote-on-proposals:$ROOT/60-describe-hotspots${PYTHONPATH:+:$PYTHONPATH}"
PY="$ROOT/.venv/bin/python"
[ -x "$PY" ] || { echo "No .venv: run  uv venv --python 3.12 && uv pip install -r 00-set-up/requirements.txt"; exit 1; }
# Numbered Python files (v1.1): a .pth in the venv installs the import hook so `import serve_the_votes`
# finds `40-vote-on-proposals/50-serve-the-votes.py`. Idempotent; see 00-set-up/05-find-numbered-modules.py.
SITE="$("$PY" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
echo "import runpy; runpy.run_path('$ROOT/00-set-up/05-find-numbered-modules.py')" > "$SITE/purpose-tree-numbered-modules.pth"
[ -d node_modules ] || { echo "No node_modules: run  npm install"; exit 1; }
if [ ! -f 10-fetch-the-ground/data/site.json ]; then
  echo "== fetching the ground and the site (first run, about two minutes)"; "$PY" 10-fetch-the-ground/00-fetch-the-ground.py
fi
PORT="${EXIT12N_API_PORT:-5112}"
export TALES_BASE_URL="${TALES_BASE_URL:-http://localhost:5151}"
PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null || true' EXIT
"$PY" -m uvicorn serve_the_votes:app --port "$PORT" --host 127.0.0.1 --app-dir 40-vote-on-proposals --log-level warning &
PIDS+=($!)
if [ "$TALES_BASE_URL" = "http://localhost:5151" ]; then
  TALES_NAMESPACE=exit12n:local "$PY" 60-describe-hotspots/20-fake-a-tales-room.py &
  PIDS+=($!)
  echo "== fake Tales room on $TALES_BASE_URL (local only)"
fi
echo "== API on http://127.0.0.1:$PORT"
npm run dev
