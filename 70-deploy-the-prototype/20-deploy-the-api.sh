#!/usr/bin/env bash
# Deploy the votes API to Cloud Run with its rows in Postgres. Idempotent: the database, its user and the
# secret holding the DSN are made only when missing; every run builds and deploys the current code,
# prints the URL and asks /api/health (Cloud Run keeps /healthz for itself). Prints no password and no DSN.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"
PROJECT="${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}"
REGION=us-central1
SERVICE=exit12n-api
INSTANCE=desire-path-votes-prod   # the existing Cloud SQL Postgres; exit12n gets a database of its own on it
DB=exit12n
DB_USER=exit12n
SECRET=exit12n-database-url
# The instance has a private IP only, so the service reaches it through the VPC connector City Edit uses.
CONNECTOR=redis-connector
SITE_ORIGIN=https://sphericalharmonics.org
G=(--project "$PROJECT" --quiet)

echo "== database $DB on $INSTANCE"
gcloud sql databases describe "$DB" --instance "$INSTANCE" "${G[@]}" >/dev/null 2>&1 \
  || gcloud sql databases create "$DB" --instance "$INSTANCE" "${G[@]}"

echo "== user $DB_USER and secret $SECRET"
# grep reads the whole list (no -q), so gcloud never dies of a closed pipe under pipefail.
has_user() { gcloud sql users list --instance "$INSTANCE" "${G[@]}" --format='value(name)' | grep -x "$DB_USER" >/dev/null; }
if ! gcloud secrets describe "$SECRET" "${G[@]}" >/dev/null 2>&1; then
  # The password lives only in the secret: made here, set on the user, never printed.
  host="$(gcloud sql instances describe "$INSTANCE" "${G[@]}" --format=json \
    | python3 -c 'import json,sys; print(next(a["ipAddress"] for a in json.load(sys.stdin)["ipAddresses"] if a["type"] == "PRIVATE"))')"
  pw="$(openssl rand -hex 24)"
  if has_user; then
    gcloud sql users set-password "$DB_USER" --instance "$INSTANCE" --password "$pw" "${G[@]}" >/dev/null
  else
    gcloud sql users create "$DB_USER" --instance "$INSTANCE" --password "$pw" "${G[@]}" >/dev/null
  fi
  printf 'postgresql://%s:%s@%s:5432/%s' "$DB_USER" "$pw" "$host" "$DB" \
    | gcloud secrets create "$SECRET" --data-file=- --replication-policy=automatic "${G[@]}" >/dev/null
  unset pw
elif ! has_user; then
  echo "The secret $SECRET exists but the user $DB_USER does not: delete the secret and rerun." >&2; exit 1
fi
RUNNER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
gcloud secrets add-iam-policy-binding "$SECRET" --member "serviceAccount:$RUNNER" \
  --role roles/secretmanager.secretAccessor "${G[@]}" >/dev/null

# The identity salt hashes voter and ip ids; it must survive redeploys, so an existing one is kept.
SALT="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format=json 2>/dev/null | python3 -c '
import json, sys
try:
    env = json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env", [])
    print(next(e["value"] for e in env if e["name"] == "VOTE_IDENTITY_SALT"))
except Exception:
    pass' || true)"
[ -n "$SALT" ] || SALT="$(openssl rand -hex 16)"

echo "== staging the API's files"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/00-set-up" "$STAGE/40-vote-on-proposals/schema-changes" "$STAGE/60-describe-hotspots"
cp "$HERE/Dockerfile" "$HERE/.gcloudignore" "$HERE/requirements.txt" "$STAGE/"
cp "$ROOT/00-set-up/05-find-numbered-modules.py" "$STAGE/00-set-up/"
# every numbered API module (the Store, the routers for people, sign-in, the type resolver, live presence, and the app)
for f in "$ROOT"/40-vote-on-proposals/[0-9][0-9]-*.py; do case "$f" in *.test.py) ;; *) cp "$f" "$STAGE/40-vote-on-proposals/";; esac; done
# the type resolver reads the proposal types and families at import
cp "$ROOT/40-vote-on-proposals/nyc-proposal-types.json" "$ROOT/40-vote-on-proposals/proposal-families.json" "$STAGE/40-vote-on-proposals/"
cp "$ROOT"/40-vote-on-proposals/schema-changes/[0-9][0-9]-*.sql "$STAGE/40-vote-on-proposals/schema-changes/"
cp "$ROOT/60-describe-hotspots/10-describe-hotspots.py" "$ROOT/60-describe-hotspots/tales_link.py" "$ROOT/60-describe-hotspots/place_summary.py" \
  "$STAGE/60-describe-hotspots/"

echo "== deploying $SERVICE (Cloud Build, then Cloud Run)"
# Tales is off in production: TALES_BASE_URL is not set, so the API opens no rooms and says so.
gcloud run deploy "$SERVICE" --source "$STAGE" --region "$REGION" "${G[@]}" \
  --allow-unauthenticated --min-instances 0 --max-instances 3 --memory 512Mi --cpu 1 --concurrency 80 --timeout 3600 \
  --vpc-connector "$CONNECTOR" --vpc-egress private-ranges-only \
  --set-secrets "EXIT12N_DATABASE_URL=$SECRET:latest" \
  --set-env-vars "EXIT12N_ALLOWED_ORIGINS=$SITE_ORIGIN,EXIT12N_ENV=prod,VOTE_IDENTITY_SALT=$SALT" \
  --labels app=exit12n

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format='value(status.url)')"
echo "== $URL"
for i in 1 2 3 4 5 6; do
  if out="$(curl -fsS "$URL/api/health")"; then echo "health: $out"; exit 0; fi
  sleep 5
done
echo "health: no answer from $URL/api/health" >&2; exit 1
