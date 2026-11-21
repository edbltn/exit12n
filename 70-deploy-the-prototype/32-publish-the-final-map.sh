#!/usr/bin/env bash
# Publish the static final map (47-show-the-final-map, Eric 11/21) beside a site, in its own folder and nothing else:
#
#   32-publish-the-final-map.sh --env production|staging [--push] [--wait]
#
# production: https://exit12n.org/final/ (GitHub Pages repo edbltn/exit12n-site, folder final/) against exit12n-api;
# staging: https://sphericalharmonics.org/exit12n-staging-final/ (desire-path-mapper/sphericalharmonics, its own folder:
# the staging publishes rsync exit12n-staging/ with --delete, which would take a final/ inside it away) against
# exit12n-api-staging. The API URL is the Cloud Run service's, or EXIT12N_API_URL.
#
# It builds the page (the app's bundle with VITE_VIEW=final, the loader told there is no fast lane), the module
# top-proposals.js (35-build-the-module.config.ts) and the files beside them (40-write-the-final-files.ts: final-ground.json,
# and top-proposals.json from one GET /submissions), clones the site (EXIT12N_FINAL_SITE: a checkout of your own instead),
# pulls, copies the build into the folder, and commits that folder only. It refuses when anything outside the folder
# would change: every other file's bytes are hashed before and after, and the commit's diff against the site's head is
# checked to touch the folder alone. Without --push it stops there and prints what it would push; --push pulls again
# (re-checking the rest of the site against the newest head) and pushes; --wait waits until the site serves the build.
# Only a commit that is pushed to origin and a clean tree are published.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ENVIRONMENT=production PUSH=0 WAIT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --push) PUSH=1; shift ;;
    --wait) WAIT=1; shift ;;
    *) echo "usage: $0 --env production|staging [--push] [--wait]" >&2; exit 2 ;;
  esac
done
case "$ENVIRONMENT" in
  production) REPO=edbltn/exit12n-site FOLDER=final PAGE=https://exit12n.org/final/ SERVICE=exit12n-api ;;
  staging) REPO=desire-path-mapper/sphericalharmonics FOLDER=exit12n-staging-final PAGE=https://sphericalharmonics.org/exit12n-staging-final/ SERVICE=exit12n-api-staging ;;
  *) echo "--env is production or staging, not '$ENVIRONMENT'" >&2; exit 2 ;;
esac
[ -z "$(git status --porcelain)" ] || { echo "Refused: the tree has changes; commit them (only a pushed commit is published)" >&2; exit 1; }
COMMIT="$(git rev-parse HEAD)"
git fetch -q origin
[ -n "$(git branch -r --contains "$COMMIT" 2>/dev/null)" ] || { echo "Refused: $COMMIT is on no branch of origin; push it first" >&2; exit 1; }
API_URL="${EXIT12N_API_URL:-$(gcloud run services describe "$SERVICE" --region us-central1 \
  --project "${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" --format='value(status.url)')/api}"
[ "$API_URL" != /api ] || { echo "No URL for $SERVICE" >&2; exit 1; }
WORK="${EXIT12N_FINAL_WORK:-$(mktemp -d -t exit12n-final)}"
DIST="$WORK/build"
BUILD_ID="$("$ROOT/70-deploy-the-prototype/05-name-the-build.sh")"
echo "== building the final map $BUILD_ID ($COMMIT) for $PAGE with the API at $API_URL"
rm -rf "$DIST"
VITE_VIEW=final EXIT12N_DEPLOY_ENV="final-$ENVIRONMENT" EXIT12N_FAST_LANE=off VITE_API_URL="$API_URL" VITE_BUILD_ID="$BUILD_ID" \
  EXIT12N_COMMIT="$COMMIT" npx vite build --outDir "$DIST" --emptyOutDir > "$WORK/build.log" 2>&1 || { tail -20 "$WORK/build.log"; exit 1; }
FINAL_MODULE_OUT="$DIST" VITE_API_URL="$API_URL" npx vite build --config 47-show-the-final-map/35-build-the-module.config.ts > "$WORK/module.log" 2>&1 || { tail -20 "$WORK/module.log"; exit 1; }
npx vite-node 47-show-the-final-map/40-write-the-final-files.ts -- --out "$DIST" --api "$API_URL"
grep -q "final-map-nobody" "$DIST"/assets/index-*.js || { echo "Refused: the bundle is not the final map's (VITE_VIEW=final)" >&2; exit 1; }
du -sh "$DIST" | sed 's/^/== build: /'

SITE="${EXIT12N_FINAL_SITE:-$WORK/site}"
if [ ! -d "$SITE/.git" ]; then git clone -q --depth 1 "git@github.com:$REPO.git" "$SITE"; fi
git -C "$SITE" fetch -q origin
# a checkout kept from an earlier run starts again from the site's head: what it committed without --push is dropped and
# made again from this build, so a --push after a dry run always pushes
git -C "$SITE" reset -q --hard origin/main
BASE_HEAD="$(git -C "$SITE" rev-parse HEAD)"
# every file outside the folder, by its bytes (the working tree as Pages will serve it, .git aside)
outside() { (cd "$SITE" && find . -path ./.git -prune -o -path "./$FOLDER" -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256); }
outside > "$WORK/outside-before.txt"
mkdir -p "$SITE/$FOLDER"
rsync -a --delete --exclude .DS_Store "$DIST/" "$SITE/$FOLDER/"
outside > "$WORK/outside-after.txt"
cmp -s "$WORK/outside-before.txt" "$WORK/outside-after.txt" || { echo "Refused: files outside $FOLDER/ changed" >&2; diff "$WORK/outside-before.txt" "$WORK/outside-after.txt" | head; exit 1; }
git -C "$SITE" add -A -- "$FOLDER"
stray="$(git -C "$SITE" status --porcelain | grep -v "^.. $FOLDER/" || true)"
[ -z "$stray" ] || { echo "Refused: changes outside $FOLDER/:"; echo "$stray"; exit 1; } >&2
if git -C "$SITE" diff --cached --quiet; then echo "== nothing to publish: $PAGE already has this build"; exit 0; fi
git -C "$SITE" -c user.name="$(git config user.name)" -c user.email="$(git config user.email)" commit -q -m "Publish the Exit 12N final map at /$FOLDER/ ($BUILD_ID)

The static final map: the top map at the last phase with the DFS tiebreak, vote only. Built from edbltn/exit12n $COMMIT.
Only $FOLDER/ changes."
[ -z "$(git -C "$SITE" diff --name-only "$BASE_HEAD" HEAD | grep -v "^$FOLDER/" || true)" ] || { echo "Refused: the commit touches files outside $FOLDER/" >&2; exit 1; }
echo "== $(git -C "$SITE" diff --shortstat "$BASE_HEAD" HEAD) (all under $FOLDER/) on top of $BASE_HEAD"
echo "== outside $FOLDER/: $(wc -l < "$WORK/outside-before.txt" | tr -d ' ') files, byte for byte the same (sha256 lists in $WORK/outside-before.txt and -after.txt)"
if [ "$PUSH" != 1 ]; then echo "== not pushed (no --push): the commit waits in $SITE"; exit 0; fi

for attempt in 1 2 3; do
  git -C "$SITE" fetch -q origin
  if [ "$(git -C "$SITE" rev-parse origin/main)" != "$BASE_HEAD" ]; then
    # the site moved meanwhile (results/ is someone else's): put this one commit on the newest head, then check again
    git -C "$SITE" rebase -q origin/main || { git -C "$SITE" rebase --abort; echo "Refused: the site's head changed $FOLDER/ meanwhile and this commit does not rebase onto it; run again" >&2; exit 1; }
    BASE_HEAD="$(git -C "$SITE" rev-parse HEAD~1)"
    [ "$(git -C "$SITE" diff --name-only "$BASE_HEAD" HEAD | grep -cv "^$FOLDER/")" = 0 ] || { echo "Refused after the rebase: the commit touches files outside $FOLDER/" >&2; exit 1; }
    git -C "$SITE" diff --quiet "$BASE_HEAD" HEAD -- . ":(exclude)$FOLDER" || { echo "Refused after the rebase: files outside $FOLDER/ differ from the site's head" >&2; exit 1; }
  fi
  if git -C "$SITE" push -q origin HEAD:main; then pushed=1; break; fi
done
[ "${pushed:-0}" = 1 ] || { echo "The push failed three times" >&2; exit 1; }
echo "== pushed $(git -C "$SITE" rev-parse --short HEAD) to $REPO on top of $(git -C "$SITE" rev-parse --short HEAD~1)"
if [ "$WAIT" = 1 ]; then
  for _ in $(seq 1 60); do
    if curl -fsS "${PAGE}build.json?t=$(date +%s)" 2>/dev/null | grep -q "\"$BUILD_ID\""; then echo "== $PAGE serves $BUILD_ID"; exit 0; fi
    sleep 10
  done
  echo "GitHub Pages did not serve $BUILD_ID within 10 minutes" >&2; exit 1
fi
