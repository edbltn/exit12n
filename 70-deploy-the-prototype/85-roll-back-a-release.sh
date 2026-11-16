#!/usr/bin/env bash
# Go back (or forward) to any release the fast lane has published, in seconds:
#
#   85-roll-back-a-release.sh --env riverside --list            the last ten releases, newest first (* is live)
#   85-roll-back-a-release.sh --env riverside --to SEQ          make release SEQ live again: its page and its API together
#   85-roll-back-a-release.sh --env riverside --previous        the release before the live one
#
# It takes the environment's publish lock first (07-take-the-publish-lock.sh). Nothing is rebuilt and nothing is overwritten: every published build stays in the bucket and every API revision stays
# on Cloud Run. Going to a release moves the API's traffic to the revision that release was published with, then signs
# and flips a new pointer (one sequence number higher, so every page accepts it) that names that release's page. It
# prints what it moved from and to. Going forward again is the same command with the later number. The site's own copy
# (what a phone falls back to) is not touched: after a rollback that is meant to last, publish the commit you went back
# to by the ordinary path as well.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"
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
conf() { python3 -c 'import json, sys; c = json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"c": c, "e": c["envs"].get(sys.argv[3], {})}))' "$HERE/fast-lane.json" "$1" "$ENVIRONMENT"; }
field() { python3 -c 'import json, sys; v = json.loads(sys.argv[1] or "null"); print(eval(sys.argv[2], {"v": v}) or "")' "$1" "$2"; }
[ -n "$ENVIRONMENT" ] && [ "$(conf '"yes" if e else ""')" = yes ] || { echo "--env names one of the fast lane's environments (fast-lane.json)" >&2; exit 2; }
export FAST_LANE_TOKEN="${FAST_LANE_TOKEN:-$(gcloud auth print-access-token)}"
if [ -n "$LIST" ]; then exec node "$HERE/75-keep-the-releases.mjs" list --env "$ENVIRONMENT"; fi
. "$HERE/07-take-the-publish-lock.sh"; take_the_publish_lock "$ENVIRONMENT"
T0="$(now)"
if [ -n "$PREVIOUS" ]; then
  # the newest release that is not the live one and is not itself the live page under another number
  TO="$(node "$HERE/75-keep-the-releases.mjs" list --env "$ENVIRONMENT" --json -n 20 | python3 -c '
import json, sys
all = json.load(sys.stdin)
live = all[0] if all else None
same = lambda a, b: a["client"]["build"] == b["client"]["build"] and (a.get("api") or {}).get("revision") == (b.get("api") or {}).get("revision")
print(next((r["seq"] for r in all[1:] if not same(r, live)), ""))')"
  [ -n "$TO" ] || { echo "there is no earlier release to go back to" >&2; exit 1; }
fi
[ -n "$TO" ] || { echo "say which: --to SEQ, or --previous (see --list)" >&2; exit 2; }
PROJECT="$(conf 'c["project"]')" REGION="$(conf 'c["region"]')" SERVICE="$(conf 'e["apiService"]')"
RUN="$(mktemp -d "${TMPDIR:-/tmp}/exit12n-back-XXXXXX")"
PLAN="$(node "$HERE/75-keep-the-releases.mjs" back --env "$ENVIRONMENT" --to "$TO" --out "$RUN/pointer.json")"
REV="$(field "$PLAN" '(v["api"] or {}).get("revision")')" WAS_REV="$(field "$PLAN" 'v["was"] and (v["was"]["api"] or {}).get("revision")')"
PAGE="$(field "$PLAN" 'v["client"]')" WAS_PAGE="$(field "$PLAN" 'v["was"] and v["was"]["client"]')" WAS_SEQ="$(field "$PLAN" 'v["was"] and v["was"]["seq"]')" SEQ="$(field "$PLAN" 'v["seq"]')"
if [ -n "$REV" ] && [ "$REV" != "$WAS_REV" ]; then
  gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$REV=100" > "$RUN/traffic.log" 2>&1 || { cat "$RUN/traffic.log"; echo "the API's traffic was not moved; the pointer was left alone" >&2; exit 1; }
  echo "API: traffic moved from $WAS_REV to $REV"
else
  echo "API: stays on ${REV:-$WAS_REV} (the same revision)"
fi
if ! node "$HERE/75-keep-the-releases.mjs" flip --env "$ENVIRONMENT" --file "$RUN/pointer.json" > /dev/null; then
  # the pointer still names the release that was live: put the API's traffic back beside it
  if [ -n "$REV" ] && [ "$REV" != "$WAS_REV" ] && [ -n "$WAS_REV" ]; then
    gcloud run services update-traffic "$SERVICE" --region "$REGION" --project "$PROJECT" --quiet --to-revisions "$WAS_REV=100" > "$RUN/traffic-back.log" 2>&1 \
      && echo "the pointer was not flipped; the API's traffic is back on $WAS_REV, so what is live is what was live" >&2 \
      || echo "!! THE POINTER WAS NOT FLIPPED AND THE API'S TRAFFIC IS STILL ON $REV: gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-revisions $WAS_REV=100" >&2
  else
    echo "the pointer was not flipped; nothing changed" >&2
  fi
  exit 1
fi
echo "page: from $WAS_PAGE (release $WAS_SEQ) to $PAGE (release $TO, published again as release $SEQ)"
echo "done in $(perl -e 'printf "%.1f", $ARGV[1] - $ARGV[0]' "$T0" "$(now)") s. An open page takes it within about 10 s. Forward again: $0 --env $ENVIRONMENT --to $WAS_SEQ"
