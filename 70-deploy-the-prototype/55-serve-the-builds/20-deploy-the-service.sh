#!/usr/bin/env bash
# Deploy the builds service (exit12n-builds) to Cloud Run: an owner's step, run when 10-serve-the-builds.mjs changes
# (publishing a fix never needs it).
#
#   20-deploy-the-service.sh
#
# It runs as its own account (exit12n-builds@, which may only read the releases bucket), scales to zero, at most 2
# instances of 512 MB, 120 s a request (Cloud Run counts the whole answer, and a phone on a slow connection takes a
# while over a 4 MB file of ground heights), public, and takes its bucket, the release key, the site's origin and the
# environments from ../fast-lane.json. Prints the URL and asks /health. An environment added to fast-lane.json needs no
# build, only the list: gcloud run services update exit12n-builds --update-env-vars "^|^BUILD_ENVS=riverside,staging,production"
# (as run on 2026-11-20, revision 00004, when Exit 12N's staging and production were added; 00003 served Riverside alone)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
conf() { python3 -c 'import json, sys; c = json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"c": c}))' "$HERE/../fast-lane.json" "$1"; }
PROJECT="$(conf 'c["project"]')" REGION="$(conf 'c["region"]')" SERVICE="$(conf 'c["service"]')"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
cp "$HERE/Dockerfile" "$HERE/10-serve-the-builds.mjs" "$STAGE/"
gcloud run deploy "$SERVICE" --source "$STAGE" --region "$REGION" --project "$PROJECT" --quiet \
  --service-account "exit12n-builds@$PROJECT.iam.gserviceaccount.com" --allow-unauthenticated \
  --min-instances 0 --max-instances 2 --memory 512Mi --cpu 1 --cpu-boost --concurrency 80 --timeout 120 \
  --set-env-vars "^|^BUILDS_BUCKET=$(conf 'c["bucket"]')|RELEASE_PUBLIC_KEY=$(conf 'c["publicKeySpki"]')|SITE_ORIGINS=$(conf 'c["siteOrigin"]')|BUILD_ENVS=$(conf '",".join(c["envs"])')" \
  --labels app=exit12n
URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format='value(status.url)')"
echo "== $URL (fast-lane.json names $(conf 'c["serviceUrl"]'))"
curl -fsS "$(conf 'c["serviceUrl"]')/health" && echo
