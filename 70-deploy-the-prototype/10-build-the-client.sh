#!/usr/bin/env bash
# Build the client for one environment and check the payload:
#
#   10-build-the-client.sh [--env production|staging]
#
# production: https://sphericalharmonics.org/exit12n/ against exit12n-api; staging: /exit12n-staging/ against
# exit12n-api-staging. The API URL is the Cloud Run service's (20-deploy-the-api.sh), or EXIT12N_API_URL when
# set (the Actions' check build sets it, so it needs no gcloud); EXIT12N_BASE_PATH overrides the base.
# Checks: every data file in the bundle is tracked in git (so a fresh checkout and the Actions build the same
# bundle), no file over GitHub's 100 MB, dist/ under 20 MiB and its data under 16 MiB.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ENVIRONMENT=production
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    *) echo "usage: $0 [--env production|staging]" >&2; exit 2 ;;
  esac
done
case "$ENVIRONMENT" in
  production) FOLDER=exit12n SERVICE=exit12n-api ;;
  staging) FOLDER=exit12n-staging SERVICE=exit12n-api-staging ;;
  *) echo "--env is production or staging, not '$ENVIRONMENT'" >&2; exit 2 ;;
esac
BASE="${EXIT12N_BASE_PATH:-/$FOLDER/}"
API_URL="${EXIT12N_API_URL:-$(gcloud run services describe "$SERVICE" --region us-central1 \
  --project "${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" --format='value(status.url)')/api}"
[ "$API_URL" != /api ] || { echo "No URL for $SERVICE: deploy it first (20-deploy-the-api.sh --env $ENVIRONMENT)"; exit 1; }
for f in 10-fetch-the-ground/data/heights.json 15-scan-the-structures/data/scan.json; do
  [ -f "$f" ] || { echo "Missing $f: fetch and scan the ground first (00-set-up/README.md)"; exit 1; }
done
echo "== building for $BASE with the API at $API_URL"
VITE_BASE_PATH="$BASE" VITE_API_URL="$API_URL" npm run build

# The web copies of the data are tracked (see .gitignore); one that is not would be missing from the Actions' build.
untracked=""
for f in $(cd dist && find 10-fetch-the-ground 15-scan-the-structures -type f); do
  [ -f "$f" ] && ! git ls-files --error-unmatch -- "$f" >/dev/null 2>&1 && untracked="$untracked $f"
done
[ -z "$untracked" ] || { echo "Not tracked in git, so the Actions' build would lack them (add a ! line to .gitignore):$untracked"; exit 1; }

big="$(find dist -type f -size +100M)"
[ -z "$big" ] || { echo "Over GitHub's 100 MB file limit: $big"; exit 1; }
sizes="$(find dist -type f -exec stat -c '%s %n' {} + 2>/dev/null || find dist -type f -exec stat -f '%z %N' {} +)"
read -r all data <<<"$(echo "$sizes" | awk '{t += $1; if ($2 ~ /^dist\/(10|15)-/) d += $1} END {print t, d}')"
echo "== dist: $(awk "BEGIN {printf \"%.2f\", $all / 1048576}") MiB in $(find dist -type f | wc -l | tr -d ' ') files," \
  "of which data $(awk "BEGIN {printf \"%.2f\", $data / 1048576}") MiB (budgets 20 and 16); largest:"
echo "$sizes" | sort -n -r | head -5 | awk '{printf "  %.2f MiB  %s\n", $1 / 1048576, $2}'
[ "$all" -lt $((20 * 1048576)) ] || { echo "dist is over the 20 MiB budget"; exit 1; }
[ "$data" -lt $((16 * 1048576)) ] || { echo "the data in dist is over the 16 MiB budget"; exit 1; }
[ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "dist $(awk "BEGIN {printf \"%.2f\", $all / 1048576}") MiB, data $(awk "BEGIN {printf \"%.2f\", $data / 1048576}") MiB (budgets 20 and 16), base $BASE, API $API_URL" >> "$GITHUB_STEP_SUMMARY"
