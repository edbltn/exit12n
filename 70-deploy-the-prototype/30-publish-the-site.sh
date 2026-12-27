#!/usr/bin/env bash
# Publish dist/ (10-build-the-client.sh) on the site:
#
#   30-publish-the-site.sh [--env production|staging|riverside|pere-marquette] [--wait]
#
# production → https://sphericalharmonics.org/exit12n/, staging → /exit12n-staging/, riverside → /riverside/. Copies dist/ into that
# folder of the GitHub Pages repo, commits only that folder and pushes. The repo is the laptop's checkout
# (~/Documents/actogon/sphericalharmonics, or EXIT12N_SITE_REPO: the Actions point it at a fresh clone). That
# checkout holds other people's uncommitted work, so nothing outside the folder is staged, committed or
# rewritten. --wait then waits until GitHub Pages serves the new build (its build.json names it). On a laptop it also lets the Map
# Tiles key answer the site's referrer, once (the Actions skip that: they have no access to that project).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${EXIT12N_SITE_REPO:-$HOME/Documents/actogon/sphericalharmonics}"
ORIGIN=https://sphericalharmonics.org
KEY_PROJECT=exit12n-dev   # where the Map Tiles key lives (00-set-up/keys.md)
# what is published: dist/ of this checkout, or EXIT12N_DIST (a rollback publishes a build fetched back from the bucket)
DIST="${EXIT12N_DIST:-$ROOT/dist}"
ENVIRONMENT=production WAIT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --wait) WAIT=1; shift ;;
    *) echo "usage: $0 [--env production|staging|riverside|pere-marquette] [--wait]" >&2; exit 2 ;;
  esac
done
case "$ENVIRONMENT" in
  production) FOLDER=exit12n ;;
  staging) FOLDER=exit12n-staging ;;
  riverside) FOLDER=riverside ;;
  pere-marquette) FOLDER=pere-marquette ;;
  *) echo "--env is production, staging, riverside or pere-marquette, not '$ENVIRONMENT'" >&2; exit 2 ;;
esac

# An environment that only the fast lane publishes (fast-lane.json: Riverside) is published by 80-ship-a-fix.sh: its
# phones load the build the signed pointer names, so putting a build on the site alone changes nothing they see. That
# command runs this script afterwards, for the copy a phone falls back to. Exit 12N's staging and production are on the
# lane and are published by the Actions as well ("site": "newer"): their loader takes the site's copy when it was built
# after the pointer was signed, so this script publishes them as it always did.
if [ -z "${EXIT12N_SITE_COPY:-}" ] && python3 -c 'import json, sys; e = json.load(open(sys.argv[1]))["envs"].get(sys.argv[2]); sys.exit(0 if e is not None and e.get("site") != "newer" else 1)' "$ROOT/70-deploy-the-prototype/fast-lane.json" "$ENVIRONMENT" 2>/dev/null; then
  echo "$ENVIRONMENT is published through the fast lane: run  70-deploy-the-prototype/80-ship-a-fix.sh --env $ENVIRONMENT" >&2
  echo "(phones load the build its signed pointer names; this script alone would only change the copy they fall back to. EXIT12N_SITE_COPY=1 does just that.)" >&2
  exit 1
fi
[ -f "$DIST/index.html" ] || { echo "No dist/: run 10-build-the-client.sh first"; exit 1; }
# build.json (00-set-up/40-put-in-the-loader.ts) says which environment and which build dist/ is
built() { python3 -c 'import json, sys; print(json.load(open(sys.argv[1])).get(sys.argv[2], ""))' "$DIST/build.json" "$1"; }
[ -f "$DIST/build.json" ] && [ "$(built env)" = "$ENVIRONMENT" ] || { echo "dist/ was not built for $ENVIRONMENT: run 10-build-the-client.sh --env $ENVIRONMENT"; exit 1; }
# dist/ is whatever was built last, so it must be this checkout's commit (12/26: a publish sent out the morning's build again).
# A rollback's build (EXIT12N_DIST, 85-roll-back-a-release.sh) is another commit's on purpose.
SOURCE="$(built commit | cut -c1-7)"
if [ -z "${EXIT12N_DIST:-}" ] && { [ -z "$SOURCE" ] || [ "$(built commit)" != "$(git -C "$ROOT" rev-parse HEAD)" ]; }; then
  echo "dist/ was built from ${SOURCE:-no commit it names}, and this checkout is at $(git -C "$ROOT" rev-parse HEAD | cut -c1-7). Nothing was published. Run  70-deploy-the-prototype/10-build-the-client.sh --env $ENVIRONMENT  first" >&2
  exit 1
fi
BUILD_ID="$(built build)"
[ -z "$(built api)" ] || { echo "dist/build.json names an API of its own (a check's build): run 10-build-the-client.sh"; exit 1; }
if grep -lqE "https?://(127\.0\.0\.1|localhost):[0-9]+/api" "$DIST"/assets/index-*.js; then
  echo "dist/ calls a local API (a check-it-works build?): run 10-build-the-client.sh"; exit 1
fi

if [ "${GITHUB_ACTIONS:-}" = true ]; then
  echo "== Map Tiles key: skipped in the Actions (the Google layer is off; a laptop publish keeps the referrer)"
else
  echo "== Map Tiles key: referrer $ORIGIN/*"
  KEY="$(gcloud services api-keys list --project "$KEY_PROJECT" --filter='displayName~"Map Tiles"' --format='value(name)' | head -1)"
  if [ -z "$KEY" ]; then
    echo "  no Map Tiles key in $KEY_PROJECT: the Google layer will fail (it is off by default)"
  else
    REFS="$(gcloud services api-keys describe "$KEY" --format='value(restrictions.browserKeyRestrictions.allowedReferrers)' | tr ';' ',')"
    case ",$REFS," in
      *",$ORIGIN/*,"*) echo "  already allowed" ;;
      *) gcloud services api-keys update "$KEY" --allowed-referrers="$REFS,$ORIGIN/*" --quiet >/dev/null 2>&1 && echo "  added" ;;
    esac
  fi
fi

cd "$SITE"
[ "$(git branch --show-current)" = main ] || { echo "$SITE is not on main"; exit 1; }
git diff --cached --quiet || { echo "$SITE has staged changes of its own: commit or unstage them first"; exit 1; }
git fetch -q origin main
# Fast-forward only: other work in the checkout is uncommitted and must stay exactly as it is.
git merge -q --ff-only origin/main

echo "== copying dist/ into $SITE/$FOLDER/"
mkdir -p "$FOLDER"
if [ "$ENVIRONMENT" = pere-marquette ]; then
  # This new prototype is additive: retain any previously published assets on later publishes.
  rsync -a --exclude .DS_Store "$DIST/" "$FOLDER/"
else
  rsync -a --delete --exclude .DS_Store "$DIST/" "$FOLDER/"
fi
# An ordinary publish says when it was made, in the site's build.json (dist/ is left as it was built): the loader takes
# the site's copy ahead of a fast-lane pointer signed before that time (03-load-the-build.ts), which is how a deploy by
# the Actions, who sign no pointer, shows. The fast lane's own site copy (EXIT12N_SITE_COPY) says none, so the pointer
# that names that very build stays the later word.
[ -n "${EXIT12N_SITE_COPY:-}" ] || python3 -c '
import json, sys, time
with open(sys.argv[1]) as f:
    info = json.load(f)
info["publishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
with open(sys.argv[1], "w") as f:
    json.dump(info, f, indent=1)' "$FOLDER/build.json"
git add -- "$FOLDER"   # Git 2: new, changed and removed files, under this folder only
if git diff --cached --quiet -- "$FOLDER"; then
  echo "== nothing changed in $FOLDER/"
else
  git commit -q -m "exit12n: publish the Exit 12N prototype at /$FOLDER/

Built from exit12n ${SOURCE:-unknown} (build $BUILD_ID) by exit12n/70-deploy-the-prototype ($(du -sh "$FOLDER" | cut -f1) in $(find "$FOLDER" -type f | wc -l | tr -d ' ') files).

${EXIT12N_COMMIT_TRAILER:-Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>}" -- "$FOLDER"
  pushed=""
  for i in 1 2 3; do
    if git push -q origin main; then pushed=1; break; fi
    # The site's own workflow pushes too; take its commits (a merge: a rebase refuses with others' edits
    # uncommitted) and try again.
    git fetch -q origin main && git merge -q --no-edit origin/main
  done
  [ -n "$pushed" ] || { echo "Push refused three times: the commit is local only ($(git rev-parse --short HEAD))"; exit 1; }
  echo "== pushed $(git rev-parse --short HEAD); GitHub Pages serves it at $ORIGIN/$FOLDER/ in a minute or two"
fi

if [ -n "$WAIT" ]; then
  # The page asks for build.json past every cache (03-load-the-build.ts): the site is live when it names this build.
  echo "== waiting for $ORIGIN/$FOLDER/build.json to name $BUILD_ID"
  for i in $(seq 1 60); do
    if curl -fsS -H 'Cache-Control: no-cache' "$ORIGIN/$FOLDER/build.json?t=$i$RANDOM" 2>/dev/null | grep -qF "\"$BUILD_ID\""; then
      echo "  live after about $((i * 10)) s"; exit 0
    fi
    sleep 10
  done
  echo "GitHub Pages did not serve $BUILD_ID within 10 minutes" >&2; exit 1
fi
