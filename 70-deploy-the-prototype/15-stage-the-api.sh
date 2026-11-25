#!/usr/bin/env bash
# Stage the API's own files in a folder, in the numbered folders they are imported from: what the image is built with
# (20-deploy-the-api.sh) and what a fast-lane bundle carries (72-pack-the-api.py).
#
#   15-stage-the-api.sh FOLDER
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGE="$1"
mkdir -p "$STAGE/00-set-up" "$STAGE/40-vote-on-proposals/schema-changes"
cp "$ROOT/00-set-up/05-find-numbered-modules.py" "$STAGE/00-set-up/"
# every numbered API module (the Store, the routers for people, sign-in, the type resolver, live presence, and the app)
for f in "$ROOT"/40-vote-on-proposals/[0-9][0-9]-*.py; do case "$f" in *.test.py) ;; *) cp "$f" "$STAGE/40-vote-on-proposals/";; esac; done
# the type resolver reads the proposal types and families at import, the app the sizes each type may be given, and the
# voice index of kinds (58) its own data, with every area's own types beside the catalogue
cp "$ROOT/40-vote-on-proposals/nyc-proposal-types.json" "$ROOT/40-vote-on-proposals/proposal-families.json" "$ROOT/40-vote-on-proposals/proposal-sizes.json" \
  "$ROOT/40-vote-on-proposals/58-voice-kinds.json" "$ROOT/40-vote-on-proposals/what-brings-you.json" "$STAGE/40-vote-on-proposals/"
mkdir -p "$STAGE/10-fetch-the-ground/areas"
cp "$ROOT"/10-fetch-the-ground/areas/*.json "$STAGE/10-fetch-the-ground/areas/"
# every schema change, whatever the length of its number (100 and on follow 99: 45-keep-the-votes.py reads them the same way)
cp "$ROOT"/40-vote-on-proposals/schema-changes/[0-9]*-*.sql "$STAGE/40-vote-on-proposals/schema-changes/"
# the voice indexes /api/decide/place walks (53-walk-the-voice-index.py), every area's, as 65-speak-to-the-map/50 wrote them
(cd "$ROOT" && find 65-speak-to-the-map/data -name voice-index.json -print0 | xargs -0 -I{} sh -c 'mkdir -p "$1/$(dirname "$2")" && cp "$2" "$1/$2"' _ "$STAGE" {})
