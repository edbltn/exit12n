#!/usr/bin/env bash
# Copy production's proposals, votes and names into staging, so staging's map shows the real data (an owner's tool):
#
#   65-copy-production-to-staging.sh            a dry run: every write is made inside staging's transaction and rolled back; prints the counts
#   65-copy-production-to-staging.sh --write    the copy itself
#   (add --keep-job to leave the Cloud Run job in place afterwards)
#
# Production is only read: 65-copy-production-to-staging.py opens it read-only, checks that before its first query and reads
# one snapshot. Staging is the only thing written, in one transaction; rows keep production's ids and are upserted, so
# running it again copies nothing twice, and staging's own rows (a tester's proposals, votes, takes, joint votes) stay.
# Both databases have a private address only, so the script runs as one short Cloud Run job from staging's own API image
# with the two database secrets (the runtime account already reads both); the job is removed afterwards, so nothing that
# can reach production's database is left standing. This script also reads production's public list before and after
# and says whether it is the same, byte for byte.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PROJECT="${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}" REGION=us-central1 CONNECTOR=redis-connector
SERVICE=exit12n-api-staging JOB=exit12n-staging-copy-from-production
FROM_SECRET=exit12n-database-url TO_SECRET=exit12n-staging-database-url
FROM_API=https://exit12n-api-katze52zaq-uc.a.run.app/api TO_API=https://exit12n-api-staging-katze52zaq-uc.a.run.app/api
MODE=dry KEEP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --write) MODE=write; shift ;;
    --keep-job) KEEP=1; shift ;;
    *) sed -n 2,7p "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
  esac
done
CODE="$(cat "$HERE/65-copy-production-to-staging.py")"
# the job takes the script as one argument, split from "-c" by an at sign: the script must hold none
case "$CODE" in *@*) echo "65-copy-production-to-staging.py holds an at sign, which the job's argument list is split by" >&2; exit 2 ;; esac
feed() { curl -fsS -m 60 "$1/submissions" | python3 -c 'import hashlib, json, sys; raw = sys.stdin.buffer.read(); rows = json.loads(raw); print(hashlib.sha256(raw).hexdigest()[:16], len(rows), sum(len(r["votes"]) for r in rows))'; }
before="$(feed "$FROM_API")"
echo "== production's public list before: sha256 ${before%% *}, ${before#* } (proposals, votes)"
IMAGE="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format='value(spec.template.spec.containers[0].image)')"
echo "== the copy job ($MODE) from staging's image"
gcloud run jobs deploy "$JOB" --image "$IMAGE" --region "$REGION" --project "$PROJECT" --quiet \
  --set-secrets "PRODUCTION_DATABASE_URL=$FROM_SECRET:latest,EXIT12N_DATABASE_URL=$TO_SECRET:latest" \
  --vpc-connector "$CONNECTOR" --vpc-egress private-ranges-only --max-retries 0 --task-timeout 300 --memory 512Mi \
  --command python --args "^@^-c@$CODE" --labels app=exit12n,environment=staging >/dev/null
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
status=0
gcloud run jobs execute "$JOB" --region "$REGION" --project "$PROJECT" --quiet --wait --update-env-vars "COPY_MODE=$MODE" 2>&1 | grep -E "Execution|succeeded|failed|Error" || status=$?
sleep 8  # the job's last lines reach the log a moment after it ends
gcloud logging read "resource.type=cloud_run_job AND resource.labels.job_name=$JOB AND timestamp>=\"$started\"" --project "$PROJECT" --limit 40 --format='value(textPayload)' | grep -v '^$' | tail -r 2>/dev/null || true
[ -n "$KEEP" ] || { gcloud run jobs delete "$JOB" --region "$REGION" --project "$PROJECT" --quiet >/dev/null 2>&1 && echo "== the job is removed"; }
after="$(feed "$FROM_API")"
echo "== production's public list after:  sha256 ${after%% *}, ${after#* }"
[ "$before" = "$after" ] && echo "== production's list is unchanged, byte for byte" || echo "== production's list differs from before the copy (someone may have drawn or voted meanwhile): compare by hand" >&2
there="$(feed "$TO_API")"
echo "== staging's public list now: ${there#* } (proposals, votes)"
