#!/usr/bin/env bash
# Publish Exit 12N Tactical (40-vote-on-proposals/14-keep-it-tactical.ts; Eric, 2026-12-07) beside Exit 12N, in its own folder
# and nothing else:
#
#   36-publish-the-tactical-map.sh [--final] [--push] [--wait]
#
# With --final it publishes the final map instead (40-vote-on-proposals/16-show-only-the-top.ts; Eric, 2026-12-14): the same
# app with VITE_VIEW=final at https://exit12n.org/final/, keeping there the files the results pages read (KEEP below).
#
# https://exit12n.org/tactical/ (GitHub Pages repo edbltn/exit12n-site, folder tactical/), against the same API as the map at
# /map/ (the shield's address in 50-shield-the-api/production-endpoint.json, or EXIT12N_API_URL): the same proposals, read
# through the tactical view, and the same votes. Nothing links to it and the map at /map/ is not changed; 34 leaves the folder
# alone (it is protected there, like results/ and final/).
#
# It builds the domain export of the app (12-export-the-domain.sh's settings, as 34 does) with base /tactical/ and
# VITE_VIEW=tactical, clones the site, copies the build into the folder and commits that folder only. It refuses when anything
# outside the folder would change: every other file's bytes are hashed before and after, and the commit's diff against the
# site's head is checked to touch the folder alone. Without --push it stops there and prints what it would push; --push
# fetches again (re-checking the rest of the site against the newest head) and pushes over SSH; --wait waits until the site
# serves the build. Only a commit that is on a branch of origin and a clean tree are published.
# For tests and rehearsal: EXIT12N_TACTICAL_SITE_URL (the repository to clone and push to), EXIT12N_TACTICAL_BUILD (a build folder
# to publish instead of building one), EXIT12N_TACTICAL_WORK (the work folder).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PUSH=0 WAIT=0 VIEW=tactical NAME="Exit 12N Tactical" KEEP=()
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1; shift ;;
    --wait) WAIT=1; shift ;;
    --final) VIEW=final NAME="Exit 12N: the final map" KEEP=(top-proposals.js top-proposals.json final-ground.json); shift ;;
    *) echo "usage: $0 [--final] [--push] [--wait]" >&2; exit 2 ;;
  esac
done
FOLDER=$VIEW PAGE=https://exit12n.org/$VIEW/ BASE=/$VIEW/
READ_URL="${EXIT12N_TACTICAL_SITE_URL:-https://github.com/edbltn/exit12n-site.git}"
PUSH_URL="${EXIT12N_TACTICAL_SITE_URL:-git@github.com:edbltn/exit12n-site.git}"
WORK="${EXIT12N_TACTICAL_WORK:-$(mktemp -d -t exit12n-tactical)}"
DIST="$WORK/build"
fail() { echo "Refused: $*" >&2; exit 1; }

COMMIT="$(git rev-parse HEAD)"
if [ -z "${EXIT12N_TACTICAL_BUILD:-}" ]; then
  [ -z "$(git status --porcelain)" ] || fail "the tree has changes; commit them (only a commit is published)"
  if [ "$PUSH" = 1 ]; then
    git fetch -q origin
    [ -n "$(git branch -r --contains "$COMMIT" 2>/dev/null)" ] || fail "$COMMIT is on no branch of origin; push it first"
  fi
  API_URL="${EXIT12N_API_URL:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["api"])' "$ROOT/70-deploy-the-prototype/50-shield-the-api/production-endpoint.json")}"
  echo "== building $NAME ($COMMIT) for $PAGE with the API at $API_URL"
  EXIT12N_DOMAIN_EXPORT=1 EXIT12N_BASE_PATH="$BASE" EXIT12N_FAST_LANE=off VITE_VIEW=$VIEW EXIT12N_API_URL="$API_URL" \
    bash "$ROOT/70-deploy-the-prototype/10-build-the-client.sh" --env production > "$WORK.build.log" 2>&1 || { tail -20 "$WORK.build.log"; exit 1; }
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$ROOT/dist/." "$DIST/"
else
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$EXIT12N_TACTICAL_BUILD/." "$DIST/"
fi
[ -f "$DIST/index.html" ] && [ -f "$DIST/build.json" ] || fail "the build has no index.html and build.json"
grep -q "<title>$NAME</title>" "$DIST/index.html" || fail "the build is not $NAME's (build it with VITE_VIEW=$VIEW)"
grep -q "rel=\"canonical\" href=\"https://exit12n.org${BASE}\"" "$DIST/index.html" || fail "the build is not for $BASE (build with EXIT12N_BASE_PATH=$BASE)"
grep -q '#handoff=' "$DIST/index.html" || fail "the build's page is not the domain export (EXIT12N_DOMAIN_EXPORT=1)"
BUILD_ID="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["build"])' "$DIST/build.json")"
du -sh "$DIST" | sed 's/^/== build: /'

SITE="$WORK/site"
rm -rf "$SITE"
git clone -q "$READ_URL" "$SITE" || fail "cannot read the site"
git -C "$SITE" config user.name "$(git config user.name || echo exit12n)"
git -C "$SITE" config user.email "$(git config user.email || echo exit12n@users.noreply.github.com)"
BRANCH="$(git -C "$SITE" branch --show-current)"
BASE_HEAD="$(git -C "$SITE" rev-parse HEAD)"
# every file outside the folder, by its bytes (the working tree as Pages will serve it, .git aside)
outside() { (cd "$SITE" && find . -path ./.git -prune -o -path "./$FOLDER" -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256); }
outside > "$WORK/outside-before.txt"
mkdir -p "$SITE/$FOLDER"
for f in ${KEEP[@]+"${KEEP[@]}"}; do [ -f "$SITE/$FOLDER/$f" ] || fail "$FOLDER/$f, which the results pages read, is not on the site"; done
rsync -a --checksum --delete --exclude .DS_Store ${KEEP[@]+"${KEEP[@]/#/--exclude=/}"} "$DIST/" "$SITE/$FOLDER/"
outside > "$WORK/outside-after.txt"
cmp -s "$WORK/outside-before.txt" "$WORK/outside-after.txt" || { diff "$WORK/outside-before.txt" "$WORK/outside-after.txt" | head >&2; fail "files outside $FOLDER/ changed"; }
git -C "$SITE" add -A -- "$FOLDER"
stray="$(git -C "$SITE" status --porcelain | grep -v "^.. $FOLDER/" || true)"
[ -z "$stray" ] || fail "changes outside $FOLDER/: $stray"
ABOUT="Tactical urbanism changes only: the Exit 12N proposals that can be done with paint or other low-touch changes."
[ "$VIEW" != final ] || ABOUT="The map with the same controls, held to the top proposals: the most voted that fit together."
if git -C "$SITE" diff --cached --quiet; then echo "== nothing to publish: $PAGE already has this build"; exit 0; fi
git -C "$SITE" commit -q -m "Publish $NAME at /$FOLDER/ ($BUILD_ID)

$ABOUT
Read from the same API as /map/. Built from edbltn/exit12n $COMMIT by 36-publish-the-tactical-map.sh. Only $FOLDER/ changes."
[ -z "$(git -C "$SITE" diff --name-only "$BASE_HEAD" HEAD | grep -v "^$FOLDER/" || true)" ] || fail "the commit touches files outside $FOLDER/"
echo "== $(git -C "$SITE" diff --shortstat "$BASE_HEAD" HEAD) (all under $FOLDER/) on top of $BASE_HEAD"
echo "== outside $FOLDER/: $(wc -l < "$WORK/outside-before.txt" | tr -d ' ') files, byte for byte the same (sha256 lists in $WORK/outside-before.txt and -after.txt)"
if [ "$PUSH" != 1 ]; then echo "== not pushed (no --push): the commit waits in $SITE"; exit 0; fi

git -C "$SITE" remote set-url --push origin "$PUSH_URL"
for attempt in 1 2 3; do
  git -C "$SITE" fetch -q origin "$BRANCH"
  if [ "$(git -C "$SITE" rev-parse "origin/$BRANCH")" != "$BASE_HEAD" ]; then
    # the site moved meanwhile (results/ and map/ are others'): put this one commit on the newest head, then check again
    git -C "$SITE" rebase -q "origin/$BRANCH" || { git -C "$SITE" rebase --abort; fail "the site's head changed $FOLDER/ meanwhile; run again"; }
    BASE_HEAD="$(git -C "$SITE" rev-parse HEAD~1)"
    [ -z "$(git -C "$SITE" diff --name-only "$BASE_HEAD" HEAD | grep -v "^$FOLDER/" || true)" ] || fail "after the rebase the commit touches files outside $FOLDER/"
  fi
  if git -C "$SITE" push -q origin "HEAD:$BRANCH"; then pushed=1; break; fi
done
[ "${pushed:-0}" = 1 ] || fail "the push failed three times"
echo "== pushed $(git -C "$SITE" rev-parse --short HEAD) to the site on top of $(git -C "$SITE" rev-parse --short HEAD~1)"
if [ "$WAIT" = 1 ]; then
  for _ in $(seq 1 60); do
    if curl -fsS "${PAGE}build.json?t=$(date +%s)" 2>/dev/null | grep -q "\"$BUILD_ID\""; then echo "== $PAGE serves $BUILD_ID"; exit 0; fi
    sleep 10
  done
  echo "GitHub Pages did not serve $BUILD_ID within 10 minutes" >&2; exit 1
fi
