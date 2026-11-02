#!/usr/bin/env bash
# Install the numbered-module import hook into the venv, so `import serve_the_votes` finds
# `40-vote-on-proposals/50-serve-the-votes.py` (v1.1: numbered Python files). Writes one .pth into the
# venv's site-packages; idempotent. Run once after `uv pip install -r 00-set-up/requirements.txt`.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${1:-$ROOT/.venv/bin/python}"
[ -x "$PY" ] || { echo "No $PY: run  uv venv --python 3.12 && uv pip install -r 00-set-up/requirements.txt" >&2; exit 1; }
SITE="$("$PY" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
echo "import runpy; runpy.run_path('$ROOT/00-set-up/05-find-numbered-modules.py')" > "$SITE/purpose-tree-numbered-modules.pth"
echo "== import hook installed in $SITE"
