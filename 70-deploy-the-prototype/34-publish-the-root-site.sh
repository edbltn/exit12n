#!/usr/bin/env bash
# Publish Exit 12N on its own domain, https://exit12n.org/ (GitHub Pages repo edbltn/exit12n-site, the site's root), and
# leave what else the site serves exactly as it is:
#
#   34-publish-the-root-site.sh [--push] [--wait]
#
# The root also holds results/ (the coding shepherd's page), final/ (the static final map, 32-publish-the-final-map.sh),
# CNAME, .nojekyll, README.md and 404.html. None of them is ever replaced or deleted here: they are excluded from the copy,
# every byte of them is hashed before and after, and the commit's diff against the site's head is checked to touch none of
# them. The copy is not a mirror of the site root: a top-level entry that is neither protected nor in the new build stops the
# run (it would be deleted), so a page someone else added is never taken away by accident.
#
# What it builds is the domain export (12-export-the-domain.sh): the production page with base /, the production API
# (exit12n-api's address, or EXIT12N_API_URL), the fast lane off (the page asks no pointer: its updates are this script's
# commits), and the receiver that takes a visitor's saved identity from the old origin (00-set-up/45-domain-handoff.ts).
# It refuses a build without that receiver. The old origin's own folder (sphericalharmonics.org/exit12n/) is not touched.
#
# Without --push it stops after the commit is made in the clone and prints what it would replace, add and delete. The
# clone is made over https from the public repository, which cannot push; --push points the push address at SSH (a 15 MB push over
# HTTPS gets HTTP 400), pulls again, re-checks everything against the newest head and pushes. --push publishes a commit that
# is on a branch of origin and a clean tree only. --wait waits until the site serves the build.
# For tests and rehearsal: EXIT12N_ROOT_SITE_URL (the repository to clone and push to, both), EXIT12N_ROOT_BUILD (a build
# folder to publish instead of building one), EXIT12N_ROOT_WORK (the work folder).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PUSH=0 WAIT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --push) PUSH=1; shift ;;
    --wait) WAIT=1; shift ;;
    *) echo "usage: $0 [--push] [--wait]" >&2; exit 2 ;;
  esac
done
PAGE=https://exit12n.org/
PROTECTED=(results final CNAME .nojekyll README.md 404.html)
READ_URL="${EXIT12N_ROOT_SITE_URL:-https://github.com/edbltn/exit12n-site.git}"
PUSH_URL="${EXIT12N_ROOT_SITE_URL:-git@github.com:edbltn/exit12n-site.git}"
WORK="${EXIT12N_ROOT_WORK:-$(mktemp -d -t exit12n-root)}"
DIST="$WORK/build"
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
  EXIT12N_DOMAIN_EXPORT=1 EXIT12N_BASE_PATH=/ EXIT12N_FAST_LANE=off \
    EXIT12N_API_URL="${EXIT12N_API_URL:-https://exit12n-api-katze52zaq-uc.a.run.app/api}" \
    bash "$ROOT/70-deploy-the-prototype/10-build-the-client.sh" --env production > "$WORK.build.log" 2>&1 || { tail -20 "$WORK.build.log"; exit 1; }
  rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$ROOT/dist/." "$DIST/"
else
  COMMIT="a prepared build"; rm -rf "$DIST"; mkdir -p "$DIST"; cp -R "$EXIT12N_ROOT_BUILD/." "$DIST/"
fi
[ -f "$DIST/index.html" ] && [ -f "$DIST/build.json" ] || fail "the build has no index.html and build.json"
grep -q '#handoff=' "$DIST/index.html" || fail "the build's page has no receiver for the old origin's handoff: it is not the domain export (EXIT12N_DOMAIN_EXPORT=1)"
BUILD_ID="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["build"])' "$DIST/build.json")"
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
  for p in "${PROTECTED[@]}"; do [ "$entry" = "$p" ] && keep=1; done
  [ -e "$DIST/$entry" ] && keep=1
  [ "$keep" = 1 ] || fail "the site's root has $entry, which is neither protected nor in the new build, so the copy would delete it; protect it here or remove it by hand first"
done

EXCLUDES=(--exclude .DS_Store --exclude /.git); for p in "${PROTECTED[@]}"; do EXCLUDES+=(--exclude "/$p"); done
rsync -a --checksum --delete "${EXCLUDES[@]}" "$DIST/" "$SITE/"
guarded > "$WORK/protected-after.txt"
cmp -s "$WORK/protected-before.txt" "$WORK/protected-after.txt" || { diff "$WORK/protected-before.txt" "$WORK/protected-after.txt" | head >&2; fail "a protected path changed"; }
git -C "$SITE" add -A -- .
touches_protected() { git -C "$SITE" diff --cached --name-only "$1" | grep -E "^($(IFS='|'; echo "${PROTECTED[*]}" | sed 's/\./\\./g'))(/|$)" || true; }
[ -z "$(touches_protected HEAD)" ] || fail "the staged change touches a protected path: $(touches_protected HEAD | head -3 | tr '\n' ' ')"

echo "== against $PAGE (site head $(git -C "$SITE" rev-parse --short HEAD), build $BUILD_ID):"
git -C "$SITE" diff --cached --name-status | awk '{c[$1]++} END {printf "== %d replaced, %d added, %d deleted\n", c["M"], c["A"], c["D"]}'
echo "== deleted:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "D" {print "  - " $2}' | head -80
echo "== added:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "A" {print "  + " $2}' | head -40
echo "== replaced:"; git -C "$SITE" diff --cached --name-status | awk '$1 == "M" {print "  ~ " $2}' | head -40
echo "== protected, byte for byte the same ($(wc -l < "$WORK/protected-before.txt" | tr -d ' ') files; lists in $WORK/protected-before.txt and -after.txt): ${PROTECTED[*]}"
if git -C "$SITE" diff --cached --quiet; then echo "== nothing to publish: $PAGE already has this build"; exit 0; fi
git -C "$SITE" commit -q -m "Publish the Exit 12N app at the root, $BUILD_ID

Built from edbltn/exit12n $COMMIT by 70-deploy-the-prototype/34-publish-the-root-site.sh. results/, final/, CNAME, .nojekyll, README.md and 404.html are untouched."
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
    if curl -fsS -H 'Cache-Control: no-cache' "${PAGE}build.json?t=$(date +%s)" 2>/dev/null | grep -q "\"$BUILD_ID\""; then echo "== $PAGE serves $BUILD_ID"; exit 0; fi
    sleep 10
  done
  echo "GitHub Pages did not serve $BUILD_ID within 10 minutes" >&2; exit 1
fi
