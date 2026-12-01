#!/usr/bin/env bash
# Publish Exit 12N on its own domain, https://exit12n.org/ (GitHub Pages repo edbltn/exit12n-site), and leave what else the
# site serves exactly as it is:
#
#   34-publish-the-root-site.sh [--push] [--wait] [--retire-the-old-root]
#
# Since the front page (2026-11-23) the site is laid out as: the front page at the root (index.html, 404.html, logo.png, style/, data/ from
# 80-introduce-the-site), the app under map/ (built with base /map/), and results/ and final/ as before. The root holds, besides
# those, CNAME, .nojekyll and README.md. Never replaced or deleted here: results, final, CNAME, .nojekyll, README.md (every byte of
# them is hashed before and after, and the commit's diff against the site's head is checked to touch none of them). Owned here:
# index.html, 404.html, logo.png, style/, data/ and map/. The app's old home, the site's root itself (assets, build.json, data-manifest.json,
# draco, 10-fetch-the-ground, 15-scan-the-structures), is legacy: the cutover leaves those entries where they are (a tab open on
# the old root app keeps working for a day; nothing links to them) and a later publish with --retire-the-old-root deletes them.
# A top-level entry that is none of protected, owned or legacy stops the run, so a page someone else added is never touched by
# accident.
#
# What it builds is the domain export (12-export-the-domain.sh) with base /map/: the production page, the production API
# (exit12n-api's address, or EXIT12N_API_URL), the fast lane off (the page asks no pointer: its updates are this script's
# commits), and the receiver that takes a visitor's saved identity from the old origin (00-set-up/45-domain-handoff.ts). It
# refuses a build without that receiver. The front page carries the same receiver, because the old origin's forward lands on the
# root, and its dispatcher sends any address the app made (?p=, ?view=, #signed-in, ...) to the same query and hash under /map/.
# The old origin's own folder (sphericalharmonics.org/exit12n/) is not touched.
#
# Without --push it stops after the commit is made in the clone and prints what it would replace, add and delete. The
# clone is made over https from the public repository, which cannot push; --push points the push address at SSH (a 15 MB push over
# HTTPS gets HTTP 400), pulls again, re-checks everything against the newest head and pushes. --push publishes a commit that
# is on a branch of origin and a clean tree only. --wait waits until the site serves the build.
# For tests and rehearsal: EXIT12N_ROOT_SITE_URL (the repository to clone and push to, both), EXIT12N_ROOT_BUILD (an app build
# folder to publish instead of building one), EXIT12N_ROOT_FRONT (a front-page folder, likewise), EXIT12N_ROOT_WORK (the work folder).
# EXIT12N_RETAIN_EXISTING_FILES=1 publishes additively, retaining older map assets and front-page files; any deletion is refused.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PUSH=0 WAIT=0 RETIRE=0
RETAIN="${EXIT12N_RETAIN_EXISTING_FILES:-0}"
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1; shift ;;
    --wait) WAIT=1; shift ;;
    --retire-the-old-root) RETIRE=1; shift ;;
    *) echo "usage: $0 [--push] [--wait] [--retire-the-old-root]" >&2; exit 2 ;;
  esac
done
PAGE=https://exit12n.org/
MAP=/map/
PROTECTED=(results final CNAME .nojekyll README.md)
OWNED=(index.html 404.html logo.png style data map)
LEGACY=(assets build.json data-manifest.json draco 10-fetch-the-ground 15-scan-the-structures)
READ_URL="${EXIT12N_ROOT_SITE_URL:-https://github.com/edbltn/exit12n-site.git}"
PUSH_URL="${EXIT12N_ROOT_SITE_URL:-git@github.com:edbltn/exit12n-site.git}"
WORK="${EXIT12N_ROOT_WORK:-$(mktemp -d -t exit12n-root)}"
DIST="$WORK/build" FRONT="$WORK/front"
fail() { echo "Refused: $*" >&2; exit 1; }

if [ -z "${EXIT12N_ROOT_BUILD:-}" ]; then
  [ -z "$(git status --porcelain)" ] || fail "the tree has changes; commit them (only a commit is published)"
  COMMIT="$(git rev-parse HEAD)"
  if [ "$PUSH" = 1 ]; then
    git fetch -q origin
    [ -n "$(git branch -r --contains "$COMMIT" 2>/dev/null)" ] || fail "$COMMIT is on no branch of origin; push it first"
  fi
  BUILD_ID="$("$ROOT/70-deploy-the-prototype/05-name-the-build.sh")"
  echo "== building the root site $BUILD_ID ($COMMIT) for $PAGE"
  EXIT12N_DOMAIN_EXPORT=1 EXIT12N_BASE_PATH="$MAP" EXIT12N_FAST_LANE=off \
    EXIT12N_API_URL="${EXIT12N_API_URL:-https://exit12n-api-katze52zaq-uc.a.run.app/api}" \
    bash "$ROOT/70-deploy-the-prototype/10-build-the-client.sh" --env production > "$WORK.build.log" 2>&1 || { tail -20 "$WORK.build.log"; exit 1; }
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$ROOT/dist/." "$DIST/"
else
  COMMIT="a prepared build"; rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$EXIT12N_ROOT_BUILD/." "$DIST/"
fi
rm -rf "$FRONT"
if [ -z "${EXIT12N_ROOT_FRONT:-}" ]; then
  node "$ROOT/80-introduce-the-site/40-build-the-front-page.mjs" "$FRONT" --map "$MAP" > "$WORK.front.log" 2>&1 || { tail -20 "$WORK.front.log"; exit 1; }
else
  mkdir -p "$FRONT"; cp -R "$EXIT12N_ROOT_FRONT/." "$FRONT/"
fi
for f in index.html 404.html; do [ -f "$FRONT/$f" ] || fail "the front-page build has no $f"; done
grep -q '#handoff=' "$FRONT/index.html" || fail "the front page has no receiver for the old origin's handoff"
grep -q "location.replace" "$FRONT/index.html" || fail "the front page has no dispatcher for the app's old addresses"
grep -q "$MAP" "$FRONT/index.html" || fail "the front page does not name the app's path $MAP"
[ -f "$DIST/index.html" ] && [ -f "$DIST/build.json" ] || fail "the build has no index.html and build.json"
grep -q '#handoff=' "$DIST/index.html" || fail "the build's page has no receiver for the old origin's handoff: it is not the domain export (EXIT12N_DOMAIN_EXPORT=1)"
BUILD_ID="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["build"])' "$DIST/build.json")"
grep -q "rel=\"canonical\" href=\"https://exit12n.org${MAP}\"" "$DIST/index.html" || fail "the app's build is not for $MAP (its page does not name https://exit12n.org${MAP} as its own address; build with EXIT12N_BASE_PATH=$MAP)"
for p in "${PROTECTED[@]}"; do [ ! -e "$DIST/$p" ] || fail "the build has a top-level $p, a path this script never replaces"; done

SITE="$WORK/site"
rm -rf "$SITE"
git clone -q --depth 1 "$READ_URL" "$SITE"
git -C "$SITE" config user.name "$(git config user.name || echo exit12n)"
git -C "$SITE" config user.email "$(git config user.email || echo exit12n@users.noreply.github.com)"
BRANCH="$(git -C "$SITE" branch --show-current)"
BASE_HEAD="$(git -C "$SITE" rev-parse HEAD)"

# every protected path by its bytes (names, then sha256), as Pages will serve it
guarded() { (cd "$SITE" && for p in "${PROTECTED[@]}"; do [ -e "$p" ] && find "$p" -type f -print0; done | LC_ALL=C sort -z | xargs -0 shasum -a 256 || true); }
guarded > "$WORK/protected-before.txt"
# what is at the root that this run would delete without a name: refuse before touching anything
for entry in $(cd "$SITE" && ls -A | grep -vx .git); do
  keep=0
  for p in "${PROTECTED[@]}" "${OWNED[@]}" "${LEGACY[@]}"; do [ "$entry" = "$p" ] && keep=1; done
  [ "$keep" = 1 ] || fail "the site's root has $entry, which is not protected, owned or legacy here, so this script would not know whether to leave it; name it in this script or remove it by hand first"
done

mkdir -p "$SITE/map"
if [ "$RETAIN" = 1 ]; then
  rsync -a --checksum --exclude .DS_Store "$DIST/" "$SITE/map/"
else
  rsync -a --checksum --delete --exclude .DS_Store "$DIST/" "$SITE/map/"
fi
for f in index.html 404.html logo.png; do [ ! -f "$FRONT/$f" ] || cp "$FRONT/$f" "$SITE/$f"; done
# The front page's own folders (its stylesheet and fonts, the data posts) are replaced whole.
for d in style data; do
  if [ "$RETAIN" = 1 ]; then
    mkdir -p "$SITE/$d"
    [ ! -d "$FRONT/$d" ] || rsync -a --checksum "$FRONT/$d/" "$SITE/$d/"
  else
    rm -rf "$SITE/$d"; [ ! -d "$FRONT/$d" ] || cp -R "$FRONT/$d" "$SITE/$d"
  fi
done
[ "$RETIRE" != 1 ] || for r in "${LEGACY[@]}"; do rm -rf "${SITE:?}/$r"; done
guarded > "$WORK/protected-after.txt"
cmp -s "$WORK/protected-before.txt" "$WORK/protected-after.txt" || { diff "$WORK/protected-before.txt" "$WORK/protected-after.txt" | head >&2; fail "a protected path changed"; }
git -C "$SITE" add -A -- .
if [ "$RETAIN" = 1 ]; then
  [ -z "$(git -C "$SITE" diff --cached --diff-filter=D --name-only)" ] || fail "retaining existing files forbids deleting a site file"
fi
touches_protected() { git -C "$SITE" diff --cached --name-only "$1" | grep -E "^($(IFS='|'; echo "${PROTECTED[*]}" | sed 's/\./\\./g'))(/|$)" || true; }
[ -z "$(touches_protected HEAD)" ] || fail "the staged change touches a protected path: $(touches_protected HEAD | head -3 | tr '\n' ' ')"

echo "== layout: front page at $PAGE, the app at $PAGE${MAP#/}; the app's old root files (${LEGACY[*]}) $([ "$RETIRE" = 1 ] && echo deleted || echo left in place)"
echo "== against $PAGE (site head $(git -C "$SITE" rev-parse --short HEAD), build $BUILD_ID):"
git -C "$SITE" diff --cached --name-status | awk '{c[$1]++} END {printf "== %d replaced, %d added, %d deleted\n", c["M"], c["A"], c["D"]}'
echo "== deleted:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "D" {print "  - " $2}' | head -80
echo "== added:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "A" {print "  + " $2}' | head -40
echo "== replaced:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "M" {print "  ~ " $2}' | head -40
echo "== protected, byte for byte the same ($(wc -l < "$WORK/protected-before.txt" | tr -d ' ') files; lists in $WORK/protected-before.txt and -after.txt): ${PROTECTED[*]}"
if git -C "$SITE" diff --cached --quiet; then echo "== nothing to publish: $PAGE already has this build"; exit 0; fi
git -C "$SITE" commit -q -m "Publish the Exit 12N front page at the root and the app at ${MAP}, $BUILD_ID

Built from edbltn/exit12n $COMMIT by 70-deploy-the-prototype/34-publish-the-root-site.sh. results/, final/, CNAME, .nojekyll and README.md are untouched."
[ -z "$(touches_protected "$BASE_HEAD")" ] || fail "the commit touches a protected path"
if [ "$PUSH" != 1 ]; then echo "== not pushed (no --push): the commit waits in $SITE"; exit 0; fi

git -C "$SITE" remote set-url --push origin "$PUSH_URL"
pushed=0
for _ in 1 2 3; do
  git -C "$SITE" fetch -q origin
  if [ "$(git -C "$SITE" rev-parse "origin/$BRANCH")" != "$BASE_HEAD" ]; then
    # the site moved meanwhile (results/ is someone else's): put this one commit on the newest head, then check again
    git -C "$SITE" rebase -q "origin/$BRANCH" || { git -C "$SITE" rebase --abort; fail "the site's head moved and this commit does not rebase onto it; run again"; }
    BASE_HEAD="$(git -C "$SITE" rev-parse HEAD~1)"
    [ -z "$(touches_protected "$BASE_HEAD")" ] || fail "after the rebase the commit touches a protected path"
  fi
  if git -C "$SITE" push -q origin "HEAD:$BRANCH"; then pushed=1; break; fi
done
[ "$pushed" = 1 ] || fail "the push failed three times"
echo "== pushed $(git -C "$SITE" rev-parse --short HEAD) to the site, on top of $(git -C "$SITE" rev-parse --short HEAD~1)"
if [ "$WAIT" = 1 ]; then
  for _ in $(seq 1 60); do
    if curl -fsS -H 'Cache-Control: no-cache' "${PAGE}${MAP#/}build.json?t=$(date +%s)" 2>/dev/null | grep -q "\"$BUILD_ID\""; then echo "== $PAGE serves $BUILD_ID"; exit 0; fi
    sleep 10
  done
  echo "GitHub Pages did not serve $BUILD_ID within 10 minutes" >&2; exit 1
fi
