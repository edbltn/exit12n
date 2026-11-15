#!/usr/bin/env bash
# Take something down from the live Riverside Park prototype (an owner's tool; run it from this checkout):
#
#   60-take-something-down.sh --submission ID   remove one drawing with its votes and its photo (an abusive pin, a photo)
#   60-take-something-down.sh --photo ID        remove only a drawing's photo (the drawing and its votes stay)
#   60-take-something-down.sh --offline         take the whole page offline: remove riverside/ from the site repo and push
#   60-take-something-down.sh --online          put it back: revert that removal (the most recent "take riverside offline" commit) and push
#   (add --dry-run to --offline or --online to do everything but the push)
#
# The ids are what the page and GET https://exit12n-api-riverside-katze52zaq-uc.a.run.app/api/submissions show (a drawing's
# `id`; its photo has the same id). The database has a private address only, so --submission and --photo run one short
# Cloud Run job, exit12n-riverside-takedown, from the API's own image with the riverside database secret (nothing of
# Exit 12N's is read or changed; the job holds no other secret). The API caches its list for a few seconds, so a removal
# shows on the page within about 10 seconds; the live channel tells open pages to look again.
set -euo pipefail
PROJECT="${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" REGION=us-central1
SERVICE=exit12n-api-riverside SECRET=exit12n-riverside-database-url JOB=exit12n-riverside-takedown CONNECTOR=redis-connector
SITE_REPO_URL=git@github.com:desire-path-mapper/sphericalharmonics.git
MODE="" ID="" DRY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --submission) MODE=submission; ID="${2:-}"; shift 2 ;;
    --photo) MODE=photo; ID="${2:-}"; shift 2 ;;
    --offline) MODE=offline; shift ;;
    --online) MODE=online; shift ;;
    --dry-run) DRY=1; shift ;;
    *) sed -n 2,14p "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
  esac
done
[ -n "$MODE" ] || { sed -n 2,14p "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

if [ "$MODE" = submission ] || [ "$MODE" = photo ]; then
  [[ "$ID" =~ ^[A-Za-z0-9_-]{8,64}$ ]] || { echo "not a drawing id: '$ID'" >&2; exit 2; }
  IMAGE="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format='value(spec.template.spec.containers[0].image)')"
  # one fixed script: the mode and the id come in as environment variables, so nothing typed is ever part of the code or the SQL
  CODE='import os, psycopg
mode, sid = os.environ["TAKEDOWN_MODE"], os.environ["TAKEDOWN_ID"]
with psycopg.connect(os.environ["EXIT12N_DATABASE_URL"]) as con:
    con.execute("CREATE TABLE IF NOT EXISTS photos (id text PRIMARY KEY, jpeg bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())")
    photos = con.execute("DELETE FROM photos WHERE id = %s", (sid,)).rowcount
    drawings = con.execute("DELETE FROM submissions WHERE id = %s", (sid,)).rowcount if mode == "submission" else 0
print("removed: %d drawing(s), %d photo(s) with id %s" % (drawings, photos, sid))'
  echo "== the takedown job from $IMAGE"
  gcloud run jobs deploy "$JOB" --image "$IMAGE" --region "$REGION" --project "$PROJECT" --quiet \
    --set-secrets "EXIT12N_DATABASE_URL=$SECRET:latest" --vpc-connector "$CONNECTOR" --vpc-egress private-ranges-only \
    --max-retries 0 --task-timeout 120 --memory 512Mi --command python --args "^@^-c@$CODE" --labels app=exit12n,environment=riverside >/dev/null
  gcloud run jobs execute "$JOB" --region "$REGION" --project "$PROJECT" --quiet --wait \
    --update-env-vars "TAKEDOWN_MODE=$MODE,TAKEDOWN_ID=$ID" 2>&1 | grep -E "Execution|succeeded|failed|Error" || true
  gcloud logging read "resource.type=cloud_run_job AND resource.labels.job_name=$JOB AND textPayload:\"removed:\"" --project "$PROJECT" --limit 1 --freshness 10m --format='value(textPayload)'
  exit 0
fi

# the page itself: a fresh clone of the site repo, only riverside/ touched
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
git clone -q "$SITE_REPO_URL" "$WORK/site"; cd "$WORK/site"
TRAILER="${EXIT12N_COMMIT_TRAILER:-Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>}"
if [ "$MODE" = offline ]; then
  [ -d riverside ] || { echo "riverside/ is not on the site"; exit 1; }
  git rm -rq riverside
  git commit -q -m "riverside: take riverside offline

$TRAILER" -- riverside
else
  last="$(git log --format=%H --grep='^riverside: take riverside offline' -n 1)"
  [ -n "$last" ] || { echo "no 'take riverside offline' commit to put back"; exit 1; }
  git revert --no-edit "$last" >/dev/null
fi
git show --stat --format='%h %s' HEAD | head -3
[ -z "$DRY" ] || { echo "== dry run: not pushed"; exit 0; }
git push -q origin main && echo "== pushed; GitHub Pages changes in a minute or two"
