#!/usr/bin/env bash
# Publish dist/ (10-build-the-client.sh) as https://sphericalharmonics.org/exit12n/: copy it into the GitHub
# Pages repo's exit12n/ folder, commit only that folder, push. The repo holds other people's uncommitted
# work, so nothing outside exit12n/ is staged, committed or rewritten. Also lets the Map Tiles key answer
# the site's referrer, once.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${EXIT12N_SITE_REPO:-$HOME/Documents/actogon/sphericalharmonics}"
FOLDER=exit12n
ORIGIN=https://sphericalharmonics.org
KEY_PROJECT=exit12n-dev   # where the Map Tiles key lives (00-set-up/keys.md)

[ -f "$ROOT/dist/index.html" ] || { echo "No dist/: run 10-build-the-client.sh first"; exit 1; }
grep -q "/$FOLDER/assets/" "$ROOT/dist/index.html" || { echo "dist/ was not built for /$FOLDER/: run 10-build-the-client.sh"; exit 1; }
if grep -lqE "https?://(127\.0\.0\.1|localhost):[0-9]+/api" "$ROOT"/dist/assets/index-*.js; then
  echo "dist/ calls a local API (a check-it-works build?): run 10-build-the-client.sh"; exit 1
fi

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

cd "$SITE"
[ "$(git branch --show-current)" = main ] || { echo "$SITE is not on main"; exit 1; }
git diff --cached --quiet || { echo "$SITE has staged changes of its own: commit or unstage them first"; exit 1; }
git fetch -q origin main
# Fast-forward only: other work in the checkout is uncommitted and must stay exactly as it is.
git merge -q --ff-only origin/main

echo "== copying dist/ into $SITE/$FOLDER/"
mkdir -p "$FOLDER"
rsync -a --delete --exclude .DS_Store "$ROOT/dist/" "$FOLDER/"
git add -- "$FOLDER"   # Git 2: new, changed and removed files, under this folder only
if git diff --cached --quiet -- "$FOLDER"; then echo "== nothing changed in $FOLDER/"; exit 0; fi
git commit -q -m "exit12n: publish the Exit 12N prototype at /$FOLDER/

Built by exit12n/70-deploy-the-prototype ($(du -sh "$FOLDER" | cut -f1) in $(find "$FOLDER" -type f | wc -l | tr -d ' ') files).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "$FOLDER"
pushed=""
for i in 1 2 3; do
  if git push -q origin main; then pushed=1; break; fi
  # The site's own workflow pushes too; take its commits (a merge: a rebase refuses with others' edits
  # uncommitted) and try again.
  git fetch -q origin main && git merge -q --no-edit origin/main
done
[ -n "$pushed" ] || { echo "Push refused three times: the commit is local only ($(git rev-parse --short HEAD))"; exit 1; }
echo "== pushed $(git rev-parse --short HEAD); GitHub Pages serves it at $ORIGIN/$FOLDER/ in a minute or two"
