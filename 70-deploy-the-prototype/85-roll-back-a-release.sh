#!/usr/bin/env bash
# Go back (or forward) to any release the fast lane has published, in seconds:
#
#   85-roll-back-a-release.sh --env riverside --list            the last ten releases, newest first (* is live)
#   85-roll-back-a-release.sh --env riverside --to SEQ          make release SEQ live again: its page and its API together
#   85-roll-back-a-release.sh --env riverside --previous        the release before the live one
#
# Like a ship, a rollback is one turn: it waits for the environment's ship turn (/tmp/exit12n-ship-turn-<env>.lock) and
# holds it to the end, so it never lands under someone's gate. Nothing is rebuilt and nothing is overwritten: every
# published build stays in the bucket and every API revision stays on Cloud Run. Going to a release moves the API's
# traffic from the revision that is serving (asked of Cloud Run, not of the records) to the one that release was
# published with, then signs and flips a new pointer (one sequence number higher, so every page accepts it) that names
# that release's page; if the pointer cannot be flipped, the traffic is put back. It prints what it moved from and to.
# Going forward again is the same command with the later number.
#
# Afterwards, not counted: the site's own copy (what a phone falls back to when the builds service is slow) is put back
# to the same build, fetched from the bucket and checked, so nobody is handed the build that was rolled back. If that
# cannot be done (a build published before the page itself was kept in the bucket), it says so loudly and how to do it.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"
ARGS=("$@")
ENVIRONMENT="" TO="" LIST="" PREVIOUS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --to) TO="$2"; shift 2 ;;
    --list) LIST=1; shift ;;
    --previous) PREVIOUS=1; shift ;;
    *) echo "usage: $0 --env riverside (--list | --to SEQ | --previous)" >&2; exit 2 ;;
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
[ -n "$TO" ] || [ -n "$PREVIOUS" ] || { echo "say which: --to SEQ, or --previous (see --list)" >&2; exit 2; }

# one ship or rollback at a time (see 80-ship-a-fix.sh)
TURN="/tmp/exit12n-ship-turn-$ENVIRONMENT.lock"
if [ "${EXIT12N_IN_TURN:-}" != "$ENVIRONMENT" ]; then
  echo "== asking for the ship turn of $ENVIRONMENT (one ship or rollback at a time: $TURN)"
  EXIT12N_TURN_ASKED="$(now)" EXIT12N_IN_TURN="$ENVIRONMENT" exec lockf -k -t 7200 "$TURN" "$HERE/85-roll-back-a-release.sh" "${ARGS[@]}"
fi
[ -z "${EXIT12N_TURN_ASKED:-}" ] || echo "== the turn is ours after $(since "$EXIT12N_TURN_ASKED") s"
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
PROJECT="$(conf 'c["project"]')" REGION="$(conf 'c["region"]')" SERVICE="$(conf 'e["apiService"]')"
RUN="$(mktemp -d "${TMPDIR:-/tmp}/exit12n-back-XXXXXX")"
trap 'rm -f "$RUN/pointer.json"' EXIT
GENERATION="$(releases current --env "$ENVIRONMENT" --with-generation | python3 -c 'import json, sys; print(json.load(sys.stdin)["generation"])')"
PLAN="$(releases back --env "$ENVIRONMENT" --to "$TO" --after "$GENERATION" --out "$RUN/pointer.json")"
REV="$(field "$PLAN" '(v["api"] or {}).get("revision")')" PAGE="$(field "$PLAN" 'v["client"]')"
WAS_PAGE="$(field "$PLAN" 'v["was"] and v["was"]["client"]')" WAS_SEQ="$(field "$PLAN" 'v["was"] and v["was"]["seq"]')" SEQ="$(field "$PLAN" 'v["seq"]')"
# the revision that is serving now, from Cloud Run itself: a full deploy by hand since the last release is in no record
SERVING="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json | python3 -c '
import json, sys
t = json.load(sys.stdin)["status"].get("traffic", [])
print(max(t, key=lambda x: x.get("percent", 0), default={}).get("revisionName", ""))')"
[ -n "$SERVING" ] || { echo "could not tell which API revision is serving; nothing was changed" >&2; exit 1; }
MOVED=""
if [ -n "$REV" ] && [ "$REV" != "$SERVING" ]; then
  gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$REV=100" > "$RUN/traffic.log" 2>&1 || { cat "$RUN/traffic.log"; echo "the API's traffic was not moved; the pointer was left alone" >&2; exit 1; }
  MOVED=1
  echo "API: traffic moved from $SERVING to $REV"
else
  echo "API: stays on $SERVING (the revision release $TO was published with)"
fi
if ! releases flip --env "$ENVIRONMENT" --file "$RUN/pointer.json" > /dev/null; then
  # the pointer still names the release that was live: put the API's traffic back beside it
  if [ -n "$MOVED" ]; then
    gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$SERVING=100" > "$RUN/traffic-back.log" 2>&1 \
      && echo "the pointer was not flipped; the API's traffic is back on $SERVING, so what is live is what was live" >&2 \
      || echo "!! THE POINTER WAS NOT FLIPPED AND THE API'S TRAFFIC IS STILL ON $REV: gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-revisions $SERVING=100" >&2
  else
    echo "the pointer was not flipped; nothing changed" >&2
  fi
  exit 1
fi
echo "page: from $WAS_PAGE (release $WAS_SEQ) to $PAGE (release $TO, published again as release $SEQ)"
echo "done in $(since "$T0") s. An open page takes it within about 10 s. Forward again: 70-deploy-the-prototype/85-roll-back-a-release.sh --env $ENVIRONMENT --to $WAS_SEQ"

# The site's own copy, afterwards: the same build, back from the bucket, so a phone that falls back is not handed the
# build that was just rolled back (and the next ship is not made to contain it).
echo "== now the site's own copy: $PAGE, fetched from the bucket and published the ordinary way, a minute or two"
if releases fetch --env "$ENVIRONMENT" --build "$PAGE" --out "$RUN/site" > "$RUN/fetch.log" 2>&1 \
   && EXIT12N_SITE_COPY=1 EXIT12N_DIST="$RUN/site" "$HERE/30-publish-the-site.sh" --env "$ENVIRONMENT" --wait > "$RUN/site-copy.log" 2>&1; then
  tail -2 "$RUN/site-copy.log" | sed 's/^/   /'
else
  for log in "$RUN/fetch.log" "$RUN/site-copy.log"; do [ ! -s "$log" ] || tail -5 "$log" >&2; done
  echo "!! THE SITE'S COPY WAS NOT PUT BACK. Release $SEQ is live through the fast lane, but a phone that falls back to the site still gets $WAS_PAGE." >&2
  echo "!! Check out the commit of $PAGE, then: 70-deploy-the-prototype/10-build-the-client.sh --env $ENVIRONMENT && EXIT12N_SITE_COPY=1 70-deploy-the-prototype/30-publish-the-site.sh --env $ENVIRONMENT --wait" >&2
  exit 4
fi
