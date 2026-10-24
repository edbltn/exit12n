#!/usr/bin/env bash
# Build the client for https://sphericalharmonics.org/exit12n/ against the live votes API, and check the
# bundle fits GitHub Pages (every file under 100 MB, the folder under 60 MB).
# The API URL is the Cloud Run service's (20-deploy-the-api.sh), or EXIT12N_API_URL when set.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
BASE="${EXIT12N_BASE_PATH:-/exit12n/}"
API_URL="${EXIT12N_API_URL:-$(gcloud run services describe exit12n-api --region us-central1 \
  --project "${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" --format='value(status.url)')/api}"
for f in 10-fetch-the-ground/data/heights.json 15-scan-the-structures/data/scan.json; do
  [ -f "$f" ] || { echo "Missing $f: fetch and scan the ground first (00-set-up/README.md)"; exit 1; }
done
echo "== building for $BASE with the API at $API_URL"
VITE_BASE_PATH="$BASE" VITE_API_URL="$API_URL" npm run build

big="$(find dist -type f -size +100M)"
[ -z "$big" ] || { echo "Over GitHub's 100 MB file limit: $big"; exit 1; }
kb="$(du -sk dist | cut -f1)"
echo "== dist: $((kb / 1024)) MB in $(find dist -type f | wc -l | tr -d ' ') files; largest:"
find dist -type f -exec ls -l {} + | sort -k5 -n -r | head -5 | awk '{printf "  %.2f MB  %s\n", $5 / 1e6, $9}'
[ "$kb" -lt $((60 * 1024)) ] || { echo "dist is over the 60 MB budget"; exit 1; }
