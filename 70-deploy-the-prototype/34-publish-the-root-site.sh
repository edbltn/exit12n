#!/usr/bin/env bash
# Publish Exit 12N on its own domain, https://exit12n.org/ (GitHub Pages repo edbltn/exit12n-site), and leave what else the
# site serves exactly as it is:
#
#   34-publish-the-root-site.sh [--push] [--wait] [--retire-the-old-root]
#
# Since the front page (2026-11-23) the site is laid out as: the front page at the root (index.html, 404.html, logo.png, style/, data/ from
# 80-introduce-the-site), the app under map/ (built with base /map/), and results/, final/ and tactical/ (36) as before. The root holds,
# besides those, CNAME, .nojekyll and README.md. Never replaced or deleted here: results, final, tactical, CNAME, .nojekyll, README.md (every byte of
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
# HTTPS gets HTTP 400), checks that the site head has not moved, and pushes. --push publishes a commit that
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
API_URL="${EXIT12N_API_URL:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["api"])' "$ROOT/70-deploy-the-prototype/50-shield-the-api/production-endpoint.json")}"
export EXIT12N_API_URL="$API_URL"
PROTECTED=(results proposals final tactical CNAME .nojekyll README.md)
OWNED=(index.html 404.html logo.png style data map)
LEGACY=(assets build.json data-manifest.json draco 10-fetch-the-ground 15-scan-the-structures)
READ_URL="${EXIT12N_ROOT_SITE_URL:-https://github.com/edbltn/exit12n-site.git}"
PUSH_URL="${EXIT12N_ROOT_SITE_URL:-git@github.com:edbltn/exit12n-site.git}"
WORK="${EXIT12N_ROOT_WORK:-$(mktemp -d -t exit12n-root)}"
DIST="$WORK/build" FRONT="$WORK/front"
fail() { echo "Refused: $*" >&2; exit 1; }

# Read the site's history into a disposable, no-checkout repository before changing a site checkout.
# Visual inputs: 80-introduce-the-site/**/*.{html,htm,css,svg,png,jpg,jpeg,webp,gif,avif,ico,woff,woff2,ttf,otf},
# all files under posts/ (copied verbatim), and 40-build-the-front-page.mjs (generates the pages).
COMMIT="$(git rev-parse HEAD)"
mkdir -p "$WORK"
HISTORY="$WORK/site-history"
rm -rf "$HISTORY"
git clone -q --no-checkout "$READ_URL" "$HISTORY" || fail "cannot read the site's publish history"
BASE_HEAD="$(git -C "$HISTORY" rev-parse HEAD)"
# The last root publish, not a later one of final/ or tactical/, whose commits say "Built from" in their own words.
PUBLISHED="$(git -C "$HISTORY" log -1 --grep="Built from edbltn/exit12n [0-9a-f]* by 70-deploy-the-prototype/34-publish-the-root-site.sh" --format=%B | sed -n 's/.*Built from edbltn\/exit12n \([0-9a-f][0-9a-f]*\) by .*/\1/p')"
[ -n "$PUBLISHED" ] && git cat-file -e "$PUBLISHED^{commit}" 2>/dev/null || fail "cannot find the site's last published source commit locally; fetch its source history before publishing"
git diff --name-only -z --no-renames "$PUBLISHED" "$COMMIT" > "$WORK/source-changes"
VISUAL="$(python3 - "$WORK/source-changes" <<'PYCODE'
import sys
paths = open(sys.argv[1], 'rb').read().split(b'\0')
exts = (b'.html', b'.htm', b'.css', b'.svg', b'.png', b'.jpg', b'.jpeg', b'.webp', b'.gif', b'.avif', b'.ico', b'.woff', b'.woff2', b'.ttf', b'.otf')
prefix = b'80-introduce-the-site/'
print('1' if any(p.startswith(prefix) and (p.lower().endswith(exts) or p.startswith(prefix + b'posts/') or p == prefix + b'40-build-the-front-page.mjs') for p in paths) else '0')
PYCODE
)"
COMPARE_RECORD=""
if [ "$VISUAL" = 1 ]; then
  if [ -n "${PUBLISH_COMPARE_IMAGE:-}" ]; then
    IMAGE="$PUBLISH_COMPARE_IMAGE"
    case "$(basename "$IMAGE")" in compare-*-vs-*.png) ;; *) fail "PUBLISH_COMPARE_IMAGE must be named compare-<reference>-vs-<local>.png" ;; esac
    [[ "$(basename "$IMAGE")" =~ ^compare-.+-vs-.+\.png$ ]] || fail "PUBLISH_COMPARE_IMAGE must be named compare-<reference>-vs-<local>.png"
    [ -f "$IMAGE" ] || fail "PUBLISH_COMPARE_IMAGE must name an existing PNG file"
    python3 - "$IMAGE" "$(git show -s --format=%ct "$COMMIT")" <<'PYCODE' || fail "PUBLISH_COMPARE_IMAGE must be a PNG newer than HEAD's commit time"
import os, sys, struct, zlib
path, commit_time = sys.argv[1], int(sys.argv[2])
try:
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n' and os.stat(path).st_mtime > commit_time
    pos, types, compressed = 8, [], b''
    while pos < len(data):
        size = struct.unpack('>I', data[pos:pos+4])[0]
        kind, body = data[pos+4:pos+8], data[pos+8:pos+8+size]
        crc = struct.unpack('>I', data[pos+8+size:pos+12+size])[0]
        assert len(body) == size and zlib.crc32(kind + body) == crc
        types.append(kind)
        if kind == b'IDAT': compressed += body
        pos += size + 12
        if kind == b'IEND': break
    assert types[0] == b'IHDR' and types[-1] == b'IEND' and compressed and pos == len(data)
    assert zlib.decompress(compressed)
except (OSError, AssertionError, ValueError, IndexError, struct.error, zlib.error):
    sys.exit(1)
PYCODE
    case "$IMAGE" in *$'\n'*|*$'\r'*) fail "PUBLISH_COMPARE_IMAGE path must be one line" ;; esac
    COMPARE_RECORD="Visual comparison: $IMAGE"
  elif [ -n "${PUBLISH_NO_REFERENCE:-}" ]; then
    case "$PUBLISH_NO_REFERENCE" in *$'\n'*|*$'\r'*) fail "PUBLISH_NO_REFERENCE must be a one-line reason" ;; esac
    [[ "$PUBLISH_NO_REFERENCE" =~ [^[:space:]] ]] || fail "PUBLISH_NO_REFERENCE must be a one-line reason"
    COMPARE_RECORD="Visual comparison unavailable: $PUBLISH_NO_REFERENCE"
  else
    fail "visual front-page changes require PUBLISH_COMPARE_IMAGE=compare-<reference>-vs-<local>.png (a fresh PNG newer than HEAD), or PUBLISH_NO_REFERENCE=<one-line reason>"
  fi
  echo "== $COMPARE_RECORD"
fi

if [ -z "${EXIT12N_ROOT_BUILD:-}" ]; then
  [ -z "$(git status --porcelain)" ] || fail "the tree has changes; commit them (only a commit is published)"
  if [ "$PUSH" = 1 ]; then
    git fetch -q origin
    [ -n "$(git branch -r --contains "$COMMIT" 2>/dev/null)" ] || fail "$COMMIT is on no branch of origin; push it first"
  fi
  BUILD_ID="$("$ROOT/70-deploy-the-prototype/05-name-the-build.sh")"
  echo "== building the root site $BUILD_ID ($COMMIT) for $PAGE"
  EXIT12N_DOMAIN_EXPORT=1 EXIT12N_BASE_PATH="$MAP" EXIT12N_FAST_LANE=off \
    EXIT12N_API_URL="$API_URL" \
    bash "$ROOT/70-deploy-the-prototype/10-build-the-client.sh" --env production > "$WORK.build.log" 2>&1 || { tail -20 "$WORK.build.log"; exit 1; }
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$ROOT/dist/." "$DIST/"
else
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$EXIT12N_ROOT_BUILD/." "$DIST/"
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
git clone -q "$HISTORY" "$SITE"
git -C "$SITE" remote set-url origin "$READ_URL"
git -C "$SITE" config user.name "$(git config user.name || echo exit12n)"
git -C "$SITE" config user.email "$(git config user.email || echo exit12n@users.noreply.github.com)"
BRANCH="$(git -C "$SITE" branch --show-current)"
[ "$(git -C "$SITE" rev-parse HEAD)" = "$BASE_HEAD" ] || fail "the site changed while checking its history; run again"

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

Built from edbltn/exit12n $COMMIT by 70-deploy-the-prototype/34-publish-the-root-site.sh.
$COMPARE_RECORD
results/, final/, CNAME, .nojekyll and README.md are untouched."
[ -z "$(touches_protected "$BASE_HEAD")" ] || fail "the commit touches a protected path"
if [ "$PUSH" != 1 ]; then echo "== not pushed (no --push): the commit waits in $SITE"; exit 0; fi

git -C "$SITE" remote set-url --push origin "$PUSH_URL"
pushed=0
for _ in 1 2 3; do
  git -C "$SITE" fetch -q origin
  if [ "$(git -C "$SITE" rev-parse "origin/$BRANCH")" != "$BASE_HEAD" ]; then
    fail "the site changed after the visual comparison check; run again"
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
