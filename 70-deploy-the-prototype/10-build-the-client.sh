#!/usr/bin/env bash
# Build the client for one environment and check the payload:
#
#   10-build-the-client.sh [--env production|staging|riverside|pere-marquette]
#
# production: https://sphericalharmonics.org/exit12n/ against exit12n-api; staging: /exit12n-staging/ against
# exit12n-api-staging; riverside: /riverside/ against exit12n-api-riverside, built for the area riverside-85-120 (its data
# folders, 10-fetch-the-ground/05-pick-the-area.py). The API URL is the Cloud Run service's (20-deploy-the-api.sh), or EXIT12N_API_URL when
# set (the Actions' check build sets it, so it needs no gcloud). The page carries the loader (00-set-up/40-put-in-the-loader.ts)
# and build.json sits beside it; the bundle is one script with a relative base, so it runs from any folder. The bundle carries the
# build's name (05-name-the-build.sh: the commit's time and hash), which the page shows and every voice record keeps.
# Writes dist/data-manifest.json (each data file's bytes and sha256) and diffs it against the live folder's.
# Checks: every data file in the bundle is tracked in git (so a fresh checkout and the Actions build the same
# bundle), no file over GitHub's 100 MB, dist/ under 22 MiB and its data under 18 MiB (raised from 20/16 for streets.json, 2026-11-01).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ENVIRONMENT=production
AREA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    *) echo "usage: $0 [--env production|staging|riverside|pere-marquette]" >&2; exit 2 ;;
  esac
done
case "$ENVIRONMENT" in
  # VOICE_LOG: whether the page keeps a record of each line said to the map (65-speak-to-the-map/35-record-each-turn.ts);
  # off unless an environment turns it on, and the same word as in 20-deploy-the-api.sh
  production) FOLDER=exit12n SERVICE=exit12n-api VOICE_LOG=on ;;
  staging) FOLDER=exit12n-staging SERVICE=exit12n-api-staging VOICE_LOG=on ;;
  riverside) FOLDER=riverside SERVICE=exit12n-api-riverside AREA=riverside-85-120 VOICE_LOG=on ;;
  pere-marquette) FOLDER=pere-marquette SERVICE=exit12n-api-pere-marquette AREA=pere-marquette VOICE_LOG=off ;;
  *) echo "--env is production, staging, riverside or pere-marquette, not '$ENVIRONMENT'" >&2; exit 2 ;;
esac
BASE="${EXIT12N_BASE_PATH:-/$FOLDER/}"
if [ "$ENVIRONMENT" = production ]; then
  API_URL="${EXIT12N_API_URL:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["api"])' "$ROOT/70-deploy-the-prototype/50-shield-the-api/production-endpoint.json")}"
else
  API_URL="${EXIT12N_API_URL:-$(gcloud run services describe "$SERVICE" --region us-central1 \
    --project "${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" --format='value(status.url)')/api}"
fi
[ "$API_URL" != /api ] || { echo "No URL for $SERVICE: deploy it first (20-deploy-the-api.sh --env $ENVIRONMENT)"; exit 1; }
UNDER="${AREA:+/$AREA}"   # an area's data is in a folder of its key
for f in "10-fetch-the-ground/data$UNDER/heights.json" "15-scan-the-structures/data$UNDER/scan.json"; do
  [ -f "$f" ] || { echo "Missing $f: fetch and scan the ground first (00-set-up/README.md)"; exit 1; }
done
BUILD_ID="$("$ROOT/70-deploy-the-prototype/05-name-the-build.sh")"
echo "== building $BUILD_ID for $BASE with the API at $API_URL"
# The bundle is the same wherever it is served from (a relative base); EXIT12N_DEPLOY_ENV tells the loader in its page
# which environment it is (and so whether there is a fast lane to ask). EXIT12N_SKIP_TYPES=1 leaves the type check to
# the caller (80-ship-a-fix.sh runs it beside the other gates).
export EXIT12N_AREA="$AREA" EXIT12N_DEPLOY_ENV="$ENVIRONMENT" VITE_API_URL="$API_URL" VITE_BUILD_ID="$BUILD_ID" VITE_VOICE_LOG="$VOICE_LOG" EXIT12N_COMMIT="$(git rev-parse HEAD)"
if [ -n "${EXIT12N_SKIP_TYPES:-}" ]; then "$ROOT/00-set-up/50-wait-for-room.sh" npx vite build; else npm run build; fi   # one build or full suite at a time on the Mac

# The web copies of the data are tracked (see .gitignore); one that is not would be missing from the Actions' build.
untracked=""
for f in $(cd dist && find 10-fetch-the-ground 15-scan-the-structures -type f); do
  [ -f "$f" ] && ! git ls-files --error-unmatch -- "$f" >/dev/null 2>&1 && untracked="$untracked $f"
done
[ -z "$untracked" ] || { echo "Not tracked in git, so the Actions' build would lack them (add a ! line to .gitignore):$untracked"; exit 1; }

python3 - "$BASE" "$API_URL" "https://sphericalharmonics.org/$FOLDER/data-manifest.json" <<'EOF'
import hashlib, json, os, sys, urllib.request
# The data manifest: every data file the bundle carries, with its size and sha256, served beside the page so the
# next build can say what it changes against what is live.
manifest = {}
for d, _, fs in os.walk("dist"):
    for f in fs:
        path = os.path.join(d, f)
        if path.startswith(("dist/10-", "dist/15-")):
            with open(path, "rb") as fh:
                manifest[path[len("dist/"):]] = {"bytes": os.path.getsize(path), "sha256": hashlib.sha256(fh.read()).hexdigest()}
manifest = dict(sorted(manifest.items()))
with open("dist/data-manifest.json", "w") as fh:
    json.dump(manifest, fh, indent=1)
print(f"== data manifest: {len(manifest)} files")
for name, m in manifest.items():
    print(f"  {m['bytes']:>9}  {m['sha256'][:12]}  {name}")
try:
    with urllib.request.urlopen(sys.argv[3], timeout=15) as r:
        live = json.load(r)
except Exception as e:
    print(f"== against live: no manifest at {sys.argv[3]} ({e.__class__.__name__}: {e}); the first publish puts one there")
else:
    added = [n for n in manifest if n not in live]
    removed = [n for n in live if n not in manifest]
    changed = [n for n in manifest if n in live and manifest[n]["sha256"] != live[n].get("sha256")]
    print(f"== against live ({sys.argv[3]}): {len(added)} added, {len(removed)} removed, {len(changed)} changed")
    for n in added: print(f"  + {n} ({manifest[n]['bytes']} bytes)")
    for n in removed: print(f"  - {n}")
    for n in changed: print(f"  ~ {n} ({live[n].get('bytes')} → {manifest[n]['bytes']} bytes)")
files = [(os.path.getsize(os.path.join(d, f)), os.path.join(d, f)) for d, _, fs in os.walk("dist") for f in fs]
mib = lambda n: n / 1048576
total = sum(n for n, _ in files)
data = sum(n for n, f in files if f.startswith(("dist/10-", "dist/15-")))
line = f"dist {mib(total):.2f} MiB in {len(files)} files, of which data {mib(data):.2f} MiB (budgets 22 and 18)"
print(f"== {line}; largest:")
for n, f in sorted(files, reverse=True)[:5]:
    print(f"  {mib(n):.2f} MiB  {f}")
if os.environ.get("GITHUB_STEP_SUMMARY"):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as fh:
        fh.write(f"{line}; base {sys.argv[1]}, API {sys.argv[2]}\n")
fail = [f"{f} is over GitHub's 100 MB file limit" for n, f in files if n >= 100 * 10**6]
fail += ["dist is over the 22 MiB budget"] * (total >= 22 * 1048576) + ["the data in dist is over the 18 MiB budget"] * (data >= 18 * 1048576)
sys.exit("\n".join(fail) or None)
EOF
