#!/usr/bin/env bash
# Ship a fix by the fast lane: from a pushed commit on this Mac to the code running on a phone that has the page open.
#
#   80-ship-a-fix.sh --env riverside [--dry-run] [--no-site-copy]
#
# It builds the page, runs the quick gate, publishes, and prints how long each stage took. The whole command is one turn:
# it waits for the environment's ship turn (07-ship-in-turn.sh) and holds it to the end, so ships and rollbacks go
# one at a time and nobody publishes while another gates (but a rollback made with --now, for a site that is broken). Merge what is live, and run your own checks,
# before you run it. What it does, in order:
#   1. refuses a tree with changes, a commit that is on no pushed branch, and a commit that does not contain what is
#      live now (the page's, the API's and the site copy's build each name a commit: all must be ancestors of HEAD);
#   2. builds the page (10-build-the-client.sh; the type check runs beside the other gates);
#   3. at once: the type check, the unit tests (vitest, pytest), the tree check; the build's new files into the
#      releases bucket and its signed manifest (75-keep-the-releases.mjs); when the API's files changed, their bundle
#      into the bundles bucket and a new revision of the same image, with no traffic, that names it (25-start-the-api.py
#      fetches and checks it), asked at its own address until /api/health names this build and this bundle; and, in one
#      hold of the machine's headless lock, the voice checks 74, 76 and 77 on a scratch API and 79, the load a phone
#      will make through the loader, the builds service and a signed pointer (check-it-works/06-pass-the-quick-gate.mjs);
#   4. only if every one passed: looks again at what is live and stops if it changed while the gate ran; then traffic to
#      the new API revision and the signed pointer flipped, only if the pointer is still the one that was looked at;
#   5. afterwards, not counted: the ordinary publish of the same build to the site (30-publish-the-site.sh), so the
#      copy a phone falls back to is never an older build. --no-site-copy leaves that out.
# --dry-run does everything but 4 and 5 and takes no turn (it does leave a new API revision, with no traffic, when the
# API changed).
#
# It stops, and names 20-deploy-the-api.sh, when the fix needs a new image (requirements, the Dockerfile, the start
# script) or a schema change that is more than additive: those go by the full path first. The full suite
# (check-it-works/05-serve-the-build.mjs) still runs before anything merges to main; this publishes one environment
# of the fast lane (fast-lane.json) and never Exit 12N. 85-roll-back-a-release.sh undoes a release in seconds.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"
cd "$ROOT"
ARGS=("$@")
ENVIRONMENT="" DRY="" SITE_COPY=1
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --no-site-copy) SITE_COPY=""; shift ;;
    *) echo "usage: $0 --env riverside [--dry-run] [--no-site-copy]" >&2; exit 2 ;;
  esac
done
now() { perl -MTime::HiRes=time -e 'printf "%.1f\n", time'; }
since() { perl -e 'printf "%.1f", $ARGV[1] - $ARGV[0]' "$1" "$(now)"; }
conf() { python3 -c 'import json, sys; c = json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"c": c, "e": c["envs"].get(sys.argv[3], {})}))' "$HERE/fast-lane.json" "$1" "$ENVIRONMENT"; }
field() { python3 -c 'import json, sys; v = json.loads(sys.argv[1] or "null"); print(eval(sys.argv[2], {"v": v}) or "")' "$1" "$2" 2>/dev/null || true; }
[ -n "$ENVIRONMENT" ] && [ "$(conf '"yes" if e else ""')" = yes ] || { echo "--env is one of: $(python3 -c 'import json,sys; print(", ".join(json.load(open(sys.argv[1]))["envs"]))' "$HERE/fast-lane.json") (the fast lane's environments; Exit 12N deploys from main)" >&2; exit 2; }
PROJECT="$(conf 'c["project"]')" REGION="$(conf 'c["region"]')" SERVICE="$(conf 'e["apiService"]')" AREA="$(conf 'e["area"]')" FOLDER="$(conf 'e["folder"]')"
VOICE_LOG="$(conf '"on" if e.get("voiceLog") else "off"')"   # whether this environment keeps the voice log (fast-lane.json), as its deploy scripts say
BUILDS="$(conf 'c["serviceUrl"]')" BUNDLES="$(conf 'c["apiBundles"]')" SITE="$(conf 'c["siteOrigin"]')"
# One ship or rollback of an environment at a time: the whole command runs holding the environment's turn
# (07-ship-in-turn.sh), so nobody publishes while this one gates and the second look below cannot find another release.
# Whoever asks while the turn is taken is told who holds it and waits, up to two hours; if this checkout's commit is
# another by the time the turn comes, nothing is shipped.
. "$HERE/07-ship-in-turn.sh"
[ -n "$DRY" ] || take_the_ship_turn "$ENVIRONMENT" "commit $(git rev-parse --short HEAD)" "$HERE/80-ship-a-fix.sh" "${ARGS[@]}"
RUN="$(mktemp -d "${TMPDIR:-/tmp}/exit12n-ship-XXXXXX")"
# what is signed or secret does not outlive the run: the gate's pointer is a good signature on a build that has not passed
# its gate yet, and the header file holds an owner's token
# (and the candidate API revision's tag comes off, however the command ends; until there is one, there is nothing to do)
untag() { :; }
trap 'rm -f "$RUN/gate-pointer.json" "$RUN/pointer-new.json" "$RUN/auth.header"; untag' EXIT
T0="$(now)"
TIMES=""
note() { TIMES="$TIMES$(printf '  %-34s %6s s' "$1" "$2")"$'\n'; }
stop() { echo; echo "STOPPED: $1" >&2; echo "(logs: $RUN)" >&2; exit 1; }

# ── 1. what may be shipped ───────────────────────────────────────────────
t="$(now)"
[ -z "$(git status --porcelain --untracked-files=no)" ] || stop "the tree has changes that are not committed: a release is made from a commit (git status)"
HEAD_SHA="$(git rev-parse HEAD)"
[ -n "$(git branch -r --contains "$HEAD_SHA" 2>/dev/null)" ] || stop "$(git rev-parse --short HEAD) is on no pushed branch: git push first, so main can be made the record of what is live"
BUILD="$("$HERE/05-name-the-build.sh")"
# An owner's token, for the bucket, the signing key and the upload, given only to the commands that need it: never
# exported, so the unit tests, the browsers and every package they load run without it.
TOKEN="$(gcloud auth print-access-token)"
( umask 077; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$RUN/auth.header" )
releases() { FAST_LANE_TOKEN="$TOKEN" node "$HERE/75-keep-the-releases.mjs" "$@"; }
# What is live: the pointer's release and page, the API's build, bundle and serving revision, the site copy's build.
read_what_is_live() {
  gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json > "$RUN/service.json" &
  releases current --env "$ENVIRONMENT" --with-generation > "$RUN/pointer-live.json" &
  ( curl -fsS -m 10 "$SITE/$FOLDER/build.json?t=$RANDOM$RANDOM" > "$RUN/site.json" 2>/dev/null || echo null > "$RUN/site.json" ) &
  wait
  API_URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["status"]["url"])' "$RUN/service.json")"
  python3 - "$RUN/service.json" > "$RUN/service.txt" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
serving = max(s["status"].get("traffic", []), key=lambda t: t.get("percent", 0), default={}).get("revisionName", "")
c = s["spec"]["template"]["spec"]["containers"][0]
env = {e["name"]: e.get("value", "") for e in c.get("env", [])}
print(serving or "-", c["image"], env.get("EXIT12N_IMAGE_KEY") or "-")
PY
  read -r SERVING IMAGE IMAGE_KEY < "$RUN/service.txt"
  HEALTH="$(curl -fsS -m 20 "$API_URL/api/health" || echo null)"
  LIVE_API_BUILD="$(field "$HEALTH" 'v.get("build")')" LIVE_BUNDLE="$(field "$HEALTH" 'v.get("bundle")')"
  # (the read above runs in the background, and `wait` does not say that it failed: an empty file is how it shows)
  POINTER="$(python3 -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))["payload"]))' "$RUN/pointer-live.json" 2>/dev/null)" || stop "could not read the live pointer (the releases bucket did not answer). Nothing was published"
  POINTER_GENERATION="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["generation"])' "$RUN/pointer-live.json" 2>/dev/null)" || stop "could not read the live pointer's generation. Nothing was published"
  LIVE_SEQ="$(field "$POINTER" 'v and v["seq"]')" LIVE_PAGE="$(field "$POINTER" 'v and v["client"]["build"]')"
  SITE_BUILD="$(field "$(cat "$RUN/site.json")" 'v and v.get("build")')"
}
read_what_is_live
WAS_LIVE="$LIVE_SEQ|$LIVE_PAGE|$LIVE_API_BUILD|$SERVING"
echo "== shipping $BUILD to $ENVIRONMENT"
echo "   live now: release ${LIVE_SEQ:-none}, page ${LIVE_PAGE:-(the site copy)}, API ${LIVE_API_BUILD:-?} on $SERVING, site copy ${SITE_BUILD:-?}"
# Everything that is live must be in what is about to go out: a build's name ends in its commit.
for live in "$LIVE_PAGE" "$LIVE_API_BUILD" "$SITE_BUILD"; do
  c="${live##*-}"
  [ -n "$live" ] && [ "$c" != dirty ] || continue
  git cat-file -e "$c^{commit}" 2>/dev/null || git fetch -q origin 2>/dev/null || true
  git cat-file -e "$c^{commit}" 2>/dev/null || stop "the live build $live is of a commit this checkout does not have, even after a fetch: find its branch and merge it first"
  git merge-base --is-ancestor "$c" HEAD || stop "the live build $live is not in HEAD: git fetch, merge the branch that holds $c ($(git branch -r --contains "$c" 2>/dev/null | head -3 | tr -s ' \n' ' ')), rerun what the merge touched, then ship"
done
note "preflight (git, what is live)" "$(since "$t")"

# ── 2. the page ──────────────────────────────────────────────────────────
t="$(now)"
EXIT12N_API_URL="$API_URL/api" EXIT12N_SKIP_TYPES=1 "$HERE/10-build-the-client.sh" --env "$ENVIRONMENT" > "$RUN/build.log" 2>&1 || { tail -30 "$RUN/build.log"; stop "the build failed"; }
note "build the page" "$(since "$t")"

# ── 3. the gates, the upload and the API revision, at once ──────────────
GATE0="$(now)"
job() { # job NAME COMMAND...: run it in the background, keep its output, its exit code and its seconds
  local name="$1"; shift
  ( s="$(now)"; if "$@" > "$RUN/$name.log" 2>&1; then echo 0 > "$RUN/$name.exit"; else echo 1 > "$RUN/$name.exit"; fi; since "$s" > "$RUN/$name.secs" ) &
}
VITEST_EXCLUDE=""
[ "$(git rev-parse --git-dir)" = .git ] || VITEST_EXCLUDE="--exclude 00-set-up/00-start-everything.test.ts"   # a worktree never runs the start script (it repoints the shared venv)
job types npx tsc --noEmit
job vitest npx vitest run $VITEST_EXCLUDE
job pytest .venv/bin/python -m pytest -q
job tree .venv/bin/python -I 00-set-up/07-check-the-tree.py . --strict

page_and_checks() {
  releases stage --env "$ENVIRONMENT" --dist dist > "$RUN/staged.json" || return 1
  cat "$RUN/staged.json"
  releases candidate --env "$ENVIRONMENT" --dist dist --out "$RUN/gate-pointer.json" || return 1
  now > "$RUN/lock.asked"
  lockf -k -t 900 /tmp/exit12n-headless.lock sh -c 'perl -MTime::HiRes=time -e "printf qq(%.1f\n), time" > "$1/lock.got"; exec node check-it-works/06-pass-the-quick-gate.mjs --dist dist --area "$2" --pointer "$1/gate-pointer.json" --shots "$1/shots/gate"' _ "$RUN" "$AREA"
}
job headless page_and_checks

api_revision() {
  "$HERE/15-stage-the-api.sh" "$RUN/api" || return 1
  local sha; sha="$(python3 "$HERE/72-pack-the-api.py" "$RUN/api" "$RUN/api.tgz")" || return 1
  [ ${#sha} = 64 ] || { echo "packing the API's files gave no hash"; return 1; }
  echo "$sha" > "$RUN/api.sha"
  if [ "$sha" = "$LIVE_BUNDLE" ]; then echo "the API's files are the ones running ($sha): no new revision"; echo same > "$RUN/api.state"; return 0; fi
  local key; key="$(python3 "$HERE/72-pack-the-api.py" --image-key)"
  if [ "$key" != "$IMAGE_KEY" ]; then
    echo "FULL PATH: the image the API runs on was built from other files (its key is $IMAGE_KEY, this commit's is $key): the requirements, the Dockerfile, the start script or the import hook changed."
    echo "Run  70-deploy-the-prototype/20-deploy-the-api.sh --env $ENVIRONMENT  (a full build, about 85 s), then this command again."
    echo full > "$RUN/api.state"; return 1
  fi
  local since_commit="${LIVE_API_BUILD##*-}"
  if ! releases schema --env "$ENVIRONMENT" --since "$since_commit"; then
    echo "FULL PATH: a schema change since $since_commit is more than additive (above). A rollback moves traffic to an older revision, which must still run on the newer schema."
    echo "Run  70-deploy-the-prototype/20-deploy-the-api.sh --env $ENVIRONMENT  and treat it as a release with no quick way back, then this command again."
    echo full > "$RUN/api.state"; return 1
  fi
  local code; code="$(curl -s -o "$RUN/upload.json" -w '%{http_code}' -X POST -H @"$RUN/auth.header" -H 'Content-Type: application/gzip' --data-binary "@$RUN/api.tgz" \
    "https://storage.googleapis.com/upload/storage/v1/b/$BUNDLES/o?uploadType=media&name=api/$sha.tgz&ifGenerationMatch=0")"
  case "$code" in 200|412) ;; *) echo "uploading the bundle answered $code: $(head -c 300 "$RUN/upload.json")"; return 1 ;; esac
  # the same image, no build: only what the revision names changes
  if ! gcloud run deploy "$SERVICE" --image "$IMAGE" --region "$REGION" --project "$PROJECT" --quiet --no-traffic --tag "$TAG" \
    --update-env-vars "EXIT12N_BUNDLE_URL=gs://$BUNDLES/api/$sha.tgz,EXIT12N_BUNDLE_SHA256=$sha,EXIT12N_BUILD=$BUILD,EXIT12N_VOICE_LOG=$VOICE_LOG" > "$RUN/api-deploy.log" 2>&1; then
    tail -12 "$RUN/api-deploy.log"; echo "the new revision did not come up (a bundle that cannot be fetched or checked fails its start): traffic stays on $SERVING"; return 1
  fi
  echo tagged > "$RUN/api.tagged"
  # the revision this run's own tag points at (another worker's candidate may be the newest one)
  local rev; rev="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json | python3 -c '
import json, sys
print(next((t["revisionName"] for t in json.load(sys.stdin)["status"].get("traffic", []) if t.get("tag") == sys.argv[1]), ""))' "$TAG")" || return 1
  [ -n "$rev" ] || { echo "no revision carries the tag $TAG after the deploy"; return 1; }
  # asked at its own address before it gets any traffic: it must be this build, running this bundle
  local tagged="https://$TAG---${API_URL#https://}" got=""
  for _ in $(seq 1 30); do
    got="$(curl -fsS -m 10 "$tagged/api/health" 2>/dev/null || true)"
    if [ "$(field "$got" 'v.get("build")')" = "$BUILD" ] && [ "$(field "$got" 'v.get("bundle")')" = "$sha" ]; then
      echo "$rev at $tagged says build $BUILD, bundle $sha"; echo "$rev" > "$RUN/api.rev"; echo new > "$RUN/api.state"; return 0
    fi
    sleep 2
  done
  echo "$rev at $tagged did not say build $BUILD with bundle $sha within a minute (it said: ${got:-nothing}): no traffic goes to it"; return 1
}
TAG="c-$(git rev-parse --short=7 HEAD)"   # this run's own address for its candidate revision
# the candidate's tag does its work in the gate (traffic goes by the revision's name); taken off afterwards, in the
# background, and by the EXIT trap if the command ends before then
untag() { [ ! -f "$RUN/api.tagged" ] || { rm -f "$RUN/api.tagged"; ( gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --remove-tags "$TAG" > "$RUN/untag.log" 2>&1 & ); }; }
job api api_revision
wait

failed=""
for j in types vitest pytest tree headless api; do
  [ "$(cat "$RUN/$j.exit" 2>/dev/null || echo 1)" = 0 ] || failed="$failed $j"
done
LOCK_WAIT="$(perl -e 'printf "%.1f", $ARGV[1] - $ARGV[0]' "$(cat "$RUN/lock.asked" 2>/dev/null || echo 0)" "$(cat "$RUN/lock.got" 2>/dev/null || cat "$RUN/lock.asked" 2>/dev/null || echo 0)")"
note "  type check" "$(cat "$RUN/types.secs")"
note "  unit tests (vitest)" "$(cat "$RUN/vitest.secs")"
note "  unit tests (pytest)" "$(cat "$RUN/pytest.secs")"
note "  tree check" "$(cat "$RUN/tree.secs")"
note "  upload, lock, 74 76 77 79" "$(cat "$RUN/headless.secs")"
note "    of which waiting for the lock" "$LOCK_WAIT"
note "  API bundle and revision" "$(cat "$RUN/api.secs")"
note "the quick gate, all at once" "$(since "$GATE0")"
grep -hE "^(7[4-9]|The quick gate)" "$RUN/headless.log" 2>/dev/null | sed 's/^/   /' || true
grep -hE "Tests |passed|failed" "$RUN/vitest.log" "$RUN/pytest.log" 2>/dev/null | sed 's/^/   /' | tail -3 || true
tail -1 "$RUN/api.log" 2>/dev/null | sed 's/^/   API: /' || true
if [ -n "$failed" ]; then
  for j in $failed; do echo; echo "---- $j ----"; tail -25 "$RUN/$j.log"; done
  echo; printf '%s' "$TIMES"
  untag
  stop "the quick gate failed:$failed. Nothing was published; whatever was uploaded or deployed has no traffic and no pointer"
fi

# ── 4. the flip ──────────────────────────────────────────────────────────
API_STATE="$(cat "$RUN/api.state")"
if [ "$API_STATE" = new ]; then API_REV="$(cat "$RUN/api.rev")" API_BUILD="$BUILD" API_BUNDLE="$(cat "$RUN/api.sha")"
else API_REV="$SERVING" API_BUILD="$LIVE_API_BUILD" API_BUNDLE="$LIVE_BUNDLE"; fi
if [ -n "$DRY" ]; then
  printf '%s' "$TIMES"; note "total, to the gate's end" "$(since "$T0")"
  untag
  echo "== dry run: nothing was published (the page build is staged, the API revision ${API_REV} has no traffic). Logs: $RUN"
  exit 0
fi
# A second look at what is live. Holding the turn, nobody can have published by this command meanwhile; this catches a
# publish made some other way (a full deploy by hand, an older copy of this script): what was tested is then not what
# would go out on top of it, so stop and let it be merged first. The pointer is flipped only if it is still this one.
t="$(now)"
read_what_is_live
if [ "$LIVE_SEQ|$LIVE_PAGE|$LIVE_API_BUILD|$SERVING" != "$WAS_LIVE" ]; then
  untag
  stop "someone published while the gate ran (live is now release ${LIVE_SEQ:-none}, page ${LIVE_PAGE:-?}, API ${LIVE_API_BUILD:-?}): git fetch, merge the branch that holds it, and run this again. Nothing was published"
fi
note "a second look at what is live" "$(since "$t")"
t="$(now)"
mind_an_interrupt SERVING POINTER_GENERATION   # from here to the flip, an interrupt puts the traffic back (07-ship-in-turn.sh)
if [ "$API_STATE" = new ]; then
  MOVED_TO="$API_REV"
  gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$API_REV=100" > "$RUN/traffic.log" 2>&1 || { cat "$RUN/traffic.log"; MOVED_TO=""; stop "moving traffic to $API_REV failed; the pointer was not flipped"; }
  note "traffic to the new API revision" "$(since "$t")"; t="$(now)"
fi
# signing the pointer and flipping it, as one step: if either fails, the API's traffic goes back
if ! { releases candidate --env "$ENVIRONMENT" --dist dist --out "$RUN/pointer-new.json" --after "$POINTER_GENERATION" --api-build "$API_BUILD" --api-revision "$API_REV" --api-bundle "$API_BUNDLE" > "$RUN/candidate.json" \
    && releases flip --env "$ENVIRONMENT" --file "$RUN/pointer-new.json" > "$RUN/flip.json"; }; then
  # the pointer was not flipped by this command: the API's traffic goes beside whatever pointer is live, and only if it
  # is still where this command put it (07-ship-in-turn.sh)
  [ "$API_STATE" != new ] || put_the_traffic_back "$API_REV" "$SERVING" "$POINTER_GENERATION"
  MOVED_TO=""
  stop "the pointer was not flipped (see above); nothing of this ship is live"
fi
MOVED_TO=""   # the pointer is flipped: the traffic is where it belongs
SEQ="$(field "$(cat "$RUN/flip.json")" 'v["seq"]')"
note "sign and flip the pointer" "$(since "$t")"
PUBLISHED="$(since "$T0")"
untag
SERVED="$(curl -fsS -m 10 "$BUILDS/$ENVIRONMENT/current.json" | python3 -c 'import json,sys; print(json.loads(json.load(sys.stdin)["payload"])["seq"])' 2>/dev/null || echo "?")"
echo
echo "== PUBLISHED release $SEQ of $ENVIRONMENT: page $BUILD, API $API_BUILD on $API_REV (the builds service now answers release $SERVED)"
printf '%s' "$TIMES"
printf '  %-34s %6s s\n' "TOTAL, command to published" "$PUBLISHED"
if [ "$(field "$(cat "$RUN/candidate.json")" 'v.get("samePage")')" = True ]; then
  echo "   The page's files are the same as the release before: an open page does not reload, it shows one line within about 10 s."
else
  echo "   An open page takes it within about 10 s, at a moment when nothing is in progress."
fi
echo "   Undo: 70-deploy-the-prototype/85-roll-back-a-release.sh --env $ENVIRONMENT --to ${LIVE_SEQ:-$SEQ}"
echo "   Logs: $RUN"

# ── 5. the site's copy, afterwards (not counted) ────────────────────────
if [ -n "$SITE_COPY" ]; then
  echo "== now the site's own copy (what a phone gets when the builds service is slow): the ordinary publish of this build, a minute or two"
  if EXIT12N_SITE_COPY=1 "$HERE/30-publish-the-site.sh" --env "$ENVIRONMENT" --wait > "$RUN/site-copy.log" 2>&1; then
    tail -2 "$RUN/site-copy.log" | sed 's/^/   /'
  else
    tail -15 "$RUN/site-copy.log"
    echo "!! THE SITE'S COPY WAS NOT UPDATED. Release $SEQ is live through the fast lane, but a phone that falls back to the site gets build ${SITE_BUILD:-?}." >&2
    echo "!! Run  EXIT12N_SITE_COPY=1 70-deploy-the-prototype/30-publish-the-site.sh --env $ENVIRONMENT --wait  until it passes." >&2
    exit 4
  fi
fi
