#!/usr/bin/env bash
# Go back (or forward) to any release the fast lane has published, in seconds:
#
#   85-roll-back-a-release.sh --env riverside --list            the last ten releases, newest first (* is live)
#   85-roll-back-a-release.sh --env riverside --to SEQ          make release SEQ live again: its page and its API together
#   85-roll-back-a-release.sh --env riverside --previous        the release before the live one
#   … --to SEQ --now   or   … --previous --now                  the same at once, for a site that is broken for visitors
#   85-roll-back-a-release.sh --env production --to SEQ --confirm TOKEN   Exit 12N itself: only on a go for going back
#                                                               (80-ship-a-fix.sh --env production --grant back gives it)
#
# Like a ship, a rollback takes the environment's ship turn (07-ship-in-turn.sh) and holds it to the end, so it does not
# land under someone's gate and send them back to ship again. That means it waits for a ship that is in progress: usually
# a few minutes, half an hour at the very most, after which it gives up and says who holds the turn.
#
# --now waits for nothing: the traffic and the pointer move at once, in about 15 s, whoever holds the turn. A ship that
# is gating meanwhile stops at its second look and publishes nothing (run it again afterwards). One that is between its
# second look and its flip loses the flip, and each command then leaves the API's traffic beside whichever pointer is
# live. Only the site's own copy, which is slow and which nobody is waiting on, then waits its turn.
#
# Nothing is rebuilt and nothing is overwritten: every published build stays in the bucket and every API revision stays
# on Cloud Run. Going to a release moves the API's traffic from the revision that is serving (asked of Cloud Run, not of
# the records) to the one that release was published with, then signs and flips a new pointer (one sequence number
# higher, so every page accepts it) that names that release's page; if the pointer cannot be flipped, the traffic goes
# back beside the pointer that is live. It prints what it moved from and to. Going forward again is the same command
# with the later number.
#
# Afterwards, not counted: the site's own copy (what a phone falls back to when the builds service is slow) is put back
# to the same build, fetched from the bucket and checked, so nobody is handed the build that was rolled back. If that
# cannot be done (a build published before the page itself was kept in the bucket), it says so loudly and how to do it.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"
SELF="$HERE/85-roll-back-a-release.sh"
ARGS=("$@")
ENVIRONMENT="" TO="" LIST="" PREVIOUS="" NOW="" SITE_COPY_OF="" CONFIRM=""
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --to) TO="$2"; shift 2 ;;
    --list) LIST=1; shift ;;
    --previous) PREVIOUS=1; shift ;;
    --now) NOW=1; shift ;;
    --site-copy-of) SITE_COPY_OF="$2"; shift 2 ;;   # the second half of --now: this script calls itself with it
    --confirm) CONFIRM="$2"; shift 2 ;;
    *) echo "usage: $0 --env ENV (--list | --to SEQ [--now] | --previous [--now]) [--confirm TOKEN]" >&2; exit 2 ;;
  esac
done
now() { perl -MTime::HiRes=time -e 'printf "%.1f\n", time'; }
since() { perl -e 'printf "%.1f", $ARGV[1] - $ARGV[0]' "$1" "$(now)"; }
conf() { python3 -c 'import json, sys; c = json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"c": c, "e": c["envs"].get(sys.argv[3], {})}))' "$HERE/fast-lane.json" "$1" "$ENVIRONMENT"; }
field() { python3 -c 'import json, sys; v = json.loads(sys.argv[1] or "null"); print(eval(sys.argv[2], {"v": v}) or "")' "$1" "$2"; }
[ -n "$ENVIRONMENT" ] && [ "$(conf '"yes" if e else ""')" = yes ] || { echo "--env names one of the fast lane's environments (fast-lane.json)" >&2; exit 2; }
TOKEN="${FAST_LANE_TOKEN:-$(gcloud auth print-access-token)}"
releases() { FAST_LANE_TOKEN="$TOKEN" node "$HERE/75-keep-the-releases.mjs" "$@"; }
if [ -n "$LIST" ]; then releases list --env "$ENVIRONMENT"; exit 0; fi
[ -n "$TO" ] || [ -n "$PREVIOUS" ] || [ -n "$SITE_COPY_OF" ] || { echo "say which: --to SEQ, or --previous (see --list)" >&2; exit 2; }
PROJECT="$(conf 'c["project"]')" REGION="$(conf 'c["region"]')" SERVICE="$(conf 'e["apiService"]')"
. "$HERE/07-ship-in-turn.sh"
# a guarded environment (fast-lane.json: "confirm") goes back, as it ships, only on a go: one given for going back
GUARDED="$(conf '"1" if e.get("confirm") else ""')"
[ -z "$GUARDED" ] || [ -n "$SITE_COPY_OF" ] || need_the_go "$ENVIRONMENT" back "$CONFIRM" || exit 3

# The site's own copy: build $1 (release $2), back from the bucket, so a phone that falls back is not handed the build
# that was rolled back (and the next ship is not made to contain it).
put_the_site_copy_back() {
  local page="$1" seq="$2" log
  echo "== now the site's own copy: $page, fetched from the bucket and published the ordinary way, a minute or two"
  if releases fetch --env "$ENVIRONMENT" --build "$page" --out "$RUN/site" > "$RUN/fetch.log" 2>&1 \
     && EXIT12N_SITE_COPY=1 EXIT12N_DIST="$RUN/site" "$HERE/30-publish-the-site.sh" --env "$ENVIRONMENT" --wait > "$RUN/site-copy.log" 2>&1; then
    [ ! -s "$RUN/site-copy.log" ] || tail -2 "$RUN/site-copy.log" | sed 's/^/   /'
    return 0
  fi
  for log in "$RUN/fetch.log" "$RUN/site-copy.log"; do [ ! -s "$log" ] || tail -5 "$log" >&2; done
  echo "!! THE SITE'S COPY WAS NOT PUT BACK. Release $seq is live through the fast lane, but a phone that falls back to the site still gets the build from before." >&2
  echo "!! Check out the commit of $page, then: 70-deploy-the-prototype/10-build-the-client.sh --env $ENVIRONMENT && EXIT12N_SITE_COPY=1 70-deploy-the-prototype/30-publish-the-site.sh --env $ENVIRONMENT --wait" >&2
  exit 4
}

# The second half of --now: the site's copy, in its turn, and only if that rollback's release is still the live one.
if [ -n "$SITE_COPY_OF" ]; then
  # however this half ends short of the site's copy being published (no turn in two hours, a bucket that does not
  # answer), it says so as loudly as the other path does, once, and how to try again
  trap 'rc=$?; if [ "$rc" != 0 ] && [ "$rc" != 4 ]; then
    echo "!! THE SITE'"'"'S COPY WAS NOT PUT BACK (this step ended with $rc). Release $SITE_COPY_OF is live through the fast lane, but a phone that falls back to the site still gets the build from before." >&2
    echo "!! Try again: 70-deploy-the-prototype/85-roll-back-a-release.sh --env $ENVIRONMENT --site-copy-of $SITE_COPY_OF" >&2
    exit 4; fi' EXIT
  take_the_ship_turn "$ENVIRONMENT" "the site's copy of release $SITE_COPY_OF" "$SELF" "${ARGS[@]}"
  RUN="$(mktemp -d "${TMPDIR:-/tmp}/exit12n-back-XXXXXX")"
  LIVE="$(releases current --env "$ENVIRONMENT" --with-generation)"
  LIVE_SEQ="$(field "$LIVE" 'v["payload"]["seq"]')" LIVE_PAGE="$(field "$LIVE" 'v["payload"]["client"]["build"]')"
  if [ "$LIVE_SEQ" != "$SITE_COPY_OF" ]; then
    echo "release $LIVE_SEQ is live now, published after release $SITE_COPY_OF: the site's copy is its ship's to refresh (a ship made with --no-site-copy leaves it to: EXIT12N_SITE_COPY=1 70-deploy-the-prototype/30-publish-the-site.sh --env $ENVIRONMENT --wait). Nothing to do here."
    exit 0
  fi
  put_the_site_copy_back "$LIVE_PAGE" "$LIVE_SEQ"
  exit 0
fi

# one ship or rollback at a time, unless the site is broken for visitors (--now)
[ -n "$NOW" ] || EXIT12N_TURN_WAIT_S="${EXIT12N_TURN_WAIT_S:-1800}" take_the_ship_turn "$ENVIRONMENT" "back to release ${TO:-before the live one}" "$SELF" "${ARGS[@]}"
T0="$(now)"
if [ -n "$PREVIOUS" ]; then
  # the newest release that is not the live one under another number
  TO="$(releases list --env "$ENVIRONMENT" --json -n 20 | python3 -c '
import json, sys
all = json.load(sys.stdin)
live = all[0] if all else None
same = lambda a, b: a["client"]["build"] == b["client"]["build"] and (a.get("api") or {}).get("revision") == (b.get("api") or {}).get("revision")
print(next((r["seq"] for r in all[1:] if not same(r, live)), ""))')"
  [ -n "$TO" ] || { echo "there is no earlier release to go back to" >&2; exit 1; }
fi
RUN="$(mktemp -d "${TMPDIR:-/tmp}/exit12n-back-XXXXXX")"
trap 'rm -f "$RUN/pointer.json"' EXIT
GENERATION="$(releases current --env "$ENVIRONMENT" --with-generation | python3 -c 'import json, sys; print(json.load(sys.stdin)["generation"])')"
PLAN="$(releases back --env "$ENVIRONMENT" --to "$TO" --after "$GENERATION" --out "$RUN/pointer.json")"
REV="$(field "$PLAN" '(v["api"] or {}).get("revision")')" PAGE="$(field "$PLAN" 'v["client"]')"
WAS_PAGE="$(field "$PLAN" 'v["was"] and v["was"]["client"]')" WAS_SEQ="$(field "$PLAN" 'v["was"] and v["was"]["seq"]')" SEQ="$(field "$PLAN" 'v["seq"]')"
# the revision that is serving now, from Cloud Run itself: a full deploy by hand since the last release is in no record
SERVING="$(serving_revision)"
[ -n "$SERVING" ] || { echo "could not tell which API revision is serving; nothing was changed" >&2; exit 1; }
MOVED=""
mind_an_interrupt SERVING GENERATION   # from here to the flip, an interrupt puts the traffic back (07-ship-in-turn.sh)
if [ -n "$REV" ] && [ "$REV" != "$SERVING" ]; then
  MOVED_TO="$REV"
  gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$REV=100" > "$RUN/traffic.log" 2>&1 || { cat "$RUN/traffic.log"; echo "the API's traffic was not moved; the pointer was left alone" >&2; exit 1; }
  MOVED=1
  echo "API: traffic moved from $SERVING to $REV"
else
  echo "API: stays on $SERVING (the revision release $TO was published with)"
fi
if ! releases flip --env "$ENVIRONMENT" --file "$RUN/pointer.json" > /dev/null; then
  # the pointer was not flipped by this command: the API's traffic goes beside whatever pointer is live, and only if it
  # is still where this command put it (07-ship-in-turn.sh)
  [ -z "$MOVED" ] || put_the_traffic_back "$REV" "$SERVING" "$GENERATION"
  echo "the pointer was not flipped: release $TO is not live. Look at what is (--list) and run this again" >&2
  exit 1
fi
MOVED_TO=""   # the pointer is flipped: the traffic is where it belongs
[ -z "$GUARDED" ] || use_the_go "$ENVIRONMENT"   # one go, one publish
echo "page: from $WAS_PAGE (release $WAS_SEQ) to $PAGE (release $TO, published again as release $SEQ)"
echo "done in $(since "$T0") s. An open page takes it within about 10 s. Forward again: 70-deploy-the-prototype/85-roll-back-a-release.sh --env $ENVIRONMENT --to $WAS_SEQ"

# The site's own copy, afterwards. Made with --now, it waits its turn (this script again, holding it).
if [ -n "$NOW" ]; then exec "$SELF" --env "$ENVIRONMENT" --site-copy-of "$SEQ"; fi
put_the_site_copy_back "$PAGE" "$SEQ"
