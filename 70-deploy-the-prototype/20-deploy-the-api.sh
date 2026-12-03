#!/usr/bin/env bash
# Deploy the votes API to Cloud Run with its rows in Postgres, for one environment. The same code runs on a
# laptop and in the Actions (.github/workflows/deploy.yml):
#
#   20-deploy-the-api.sh [--env production|staging|riverside|pere-marquette] [--service NAME] [--provision-only | --deploy-only]
#
# By default it provisions, then deploys. Provisioning (an owner's step, idempotent) makes the database, its
# user, the DSN secret and the identity-salt secret when missing and lets the runtime account read them.
# --deploy-only (the Actions) skips provisioning and needs both secrets to exist already; --provision-only
# deploys nothing. Every deploy builds the current code, prints the URL and asks /api/health (Cloud Run
# keeps /healthz for itself), and prints how long each stage took. Prints no password, DSN, salt or key.
#
# The identity salt hashes voter and ip ids, so it must never change for a database that has rows: it lives
# in Secret Manager and the service reads it from there. A missing salt secret is made only for a service
# Cloud Run confirms does not exist; an existing service's salt is copied into the secret as it is, and any
# other answer from Cloud Run stops the script (audit A-02).
#
# The shield (50-shield-the-api): provisioning also makes the origin secret (exit12n-origin-secret, staging
# exit12n-staging-origin-secret), which the Cloudflare Worker sends and the API's origin lock checks. With
# EXIT12N_SHIELD_URL set (the Worker's address, which the client is then built against) it is mounted as
# EXIT12N_ORIGIN_SECRET with EXIT12N_ORIGIN_LOCK=off: the API recognises the Worker and counts the addresses it
# forwards, but refuses nobody. EXIT12N_ORIGIN_LOCK=on then locks it, and only with EXIT12N_SHIELD_URL (a locked API
# behind a client that still calls run.app would refuse every page), only once /api/health through the Worker
# says "proxied": true (the Worker carries the secret the running API holds), and if the same question fails after
# the deploy, the traffic goes back to the revision that served before.
set -euo pipefail
# Local fake sign-in must never be carried into any Cloud Run deployment.
if [ "${EXIT12N_FAKE_AUTH:-}" = 1 ]; then
  echo "EXIT12N_FAKE_AUTH=1 is local-only; refusing a Cloud Run deployment" >&2; exit 2
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HERE="$ROOT/70-deploy-the-prototype"

ENVIRONMENT=production SERVICE="" MODE=all AREA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENVIRONMENT="$2"; shift 2 ;;
    --service) SERVICE="$2"; shift 2 ;;
    --deploy-only) MODE=deploy; shift ;;
    --provision-only) MODE=provision; shift ;;
    *) echo "usage: $0 [--env production|staging|riverside|pere-marquette] [--service NAME] [--provision-only | --deploy-only]" >&2; exit 2 ;;
  esac
done
case "$ENVIRONMENT" in
  # VOICE_LOG: whether the API keeps the voice log (54-keep-the-voice-log.py); off unless an environment turns it on
  production) NAME=exit12n DB=exit12n APP_ENV=prod MAX=3 DEFAULT_SERVICE=exit12n-api VOICE_LOG=on ;;
  staging) NAME=exit12n-staging DB=exit12n_staging APP_ENV=staging MAX=2 DEFAULT_SERVICE=exit12n-api-staging VOICE_LOG=on ;;
  # the Riverside Park prototype: its own service, database, user and secrets; EXIT12N_AREA turns on its photos (kept in its
  # Postgres) and its data folder; at most 2 instances
  riverside) NAME=exit12n-riverside DB=exit12n_riverside APP_ENV=prod MAX=2 DEFAULT_SERVICE=exit12n-api-riverside AREA=riverside-85-120 VOICE_LOG=on ;;
  pere-marquette) NAME=exit12n-pere-marquette DB=exit12n_pere_marquette APP_ENV=prod MAX=2 DEFAULT_SERVICE=exit12n-api-pere-marquette AREA=pere-marquette VOICE_LOG=off ;;
  *) echo "--env is production, staging, riverside or pere-marquette, not '$ENVIRONMENT'" >&2; exit 2 ;;
esac
SERVICE="${SERVICE:-$DEFAULT_SERVICE}"
DB_USER="$DB"
SECRET="$NAME-database-url"
SALT_SECRET="$NAME-identity-salt"
ORIGIN_SECRET="$NAME-origin-secret"
# The key that reads the voice log (GET /api/voice/log, 40-vote-on-proposals/54-keep-the-voice-log.py): made by provisioning,
# mounted as VOICE_LOG_READ_KEY, read from Secret Manager by 65-speak-to-the-map/80-read-the-voice-log.py. Without it the
# log is still written and nothing reads it.
VOICE_LOG_SECRET="$NAME-voice-log-key"
# The accounts' signing key (EXIT12N_SESSION_SECRET). Only a deploy with accounts on has one: staging, once its Auth0 domain and
# client are both set (AUTH0_DOMAIN and AUTH0_CLIENT_ID in the deploy's environment); any environment, when its secret is named
# (EXIT12N_ACCOUNTS_SESSION_SECRET), a separately authorized opt-in. Otherwise nothing is mounted and the deploy says so: the
# Actions' deployer cannot describe a secret, so the mount cannot rest on finding out whether the secret is there.
SESSION_SECRET_NAME="${EXIT12N_ACCOUNTS_SESSION_SECRET:-}"
if [ "$ENVIRONMENT" = staging ] && [ -n "${AUTH0_DOMAIN:-}" ] && [ -n "${AUTH0_CLIENT_ID:-}" ]; then
  SESSION_SECRET_NAME="${SESSION_SECRET_NAME:-$NAME-session-secret}"
fi
# Sign-in itself (40-vote-on-proposals/47-sign-in-with-city-edit.py). Accounts are on in a deploy that mounts the signing key
# above AND names the tenant (AUTH0_DOMAIN, AUTH0_CLIENT_ID); then the service is also told where a login comes back to
# (AUTH0_REDIRECT_URI, by default its own /api/auth/callback, through the shield where there is one: the login's cookie is set
# on the address the page calls) and the client secret, mounted from the Secret Manager secret AUTH0_CLIENT_SECRET_NAME names.
# The client secret is never taken as a value: a value would sit in the service's plain variables and in a shell's history.
# The admins (EXIT12N_ADMIN_EMAILS: addresses, comma- or space-separated) go with accounts and are never printed; the
# service reads them split by semicolons, since a comma ends a variable in --set-env-vars. Unset, there are no admins.
if [ -n "${AUTH0_CLIENT_SECRET:-}" ]; then
  echo "AUTH0_CLIENT_SECRET is never passed as a value: keep it in Secret Manager and name that secret in AUTH0_CLIENT_SECRET_NAME" >&2; exit 2
fi
# Only explicit admin addresses are deployed; legacy domain-wide grants have no authority.
ACCOUNTS=off ADMIN_EMAILS="" ADMIN_COUNT=0
if [ -n "$SESSION_SECRET_NAME" ] && [ -n "${AUTH0_DOMAIN:-}" ] && [ -n "${AUTH0_CLIENT_ID:-}" ]; then
  ACCOUNTS=on
  if [ -z "${AUTH0_CLIENT_SECRET_NAME:-}" ]; then
    echo "accounts are on for $ENVIRONMENT (the tenant and the session secret are set) but AUTH0_CLIENT_SECRET_NAME names no Secret Manager secret for the client secret" >&2; exit 2
  fi
  case "$AUTH0_DOMAIN$AUTH0_CLIENT_ID$AUTH0_CLIENT_SECRET_NAME${AUTH0_REDIRECT_URI:-}" in
    *[,\ ]*) echo "AUTH0_DOMAIN, AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET_NAME and AUTH0_REDIRECT_URI hold no comma or space" >&2; exit 2 ;;
  esac
  if [ -n "${EXIT12N_ADMIN_EMAILS:-}" ]; then
    ADMIN_EMAILS="$(python3 -c '
import re, sys
found = [e.lower() for e in re.split(r"[,;\s]+", sys.argv[1]) if e]
if not found or any(not re.fullmatch(r"[^@\s,;=]+@[^@\s,;=]+\.[^@\s,;=]+", e) for e in found):
    sys.exit(1)
print(";".join(dict.fromkeys(found)), end="")' "$EXIT12N_ADMIN_EMAILS")" || { echo "EXIT12N_ADMIN_EMAILS holds something that is not an email address (it is not printed here)" >&2; exit 2; }
    ADMIN_COUNT="$(printf '%s' "$ADMIN_EMAILS" | tr ';' '\n' | grep -c .)"
  fi

fi
DEFAULT_LOCK=off
DEFAULT_SHIELD=""
if [ "$ENVIRONMENT" = production ]; then
  DEFAULT_LOCK=on
  DEFAULT_SHIELD="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$HERE/50-shield-the-api/production-endpoint.json")"
fi
LOCK="${EXIT12N_ORIGIN_LOCK:-$DEFAULT_LOCK}"
# An explicitly empty URL with LOCK=off is the documented emergency rollback.
SHIELD_URL="${EXIT12N_SHIELD_URL-$DEFAULT_SHIELD}"
case "$LOCK" in on|off) ;; *) echo "EXIT12N_ORIGIN_LOCK is on or off, not '$LOCK'" >&2; exit 2 ;; esac
HOLD_TRAFFIC="${EXIT12N_HOLD_TRAFFIC:-0}"
case "$HOLD_TRAFFIC" in 0|1) ;; *) echo "EXIT12N_HOLD_TRAFFIC is 0 or 1, not '$HOLD_TRAFFIC'" >&2; exit 2 ;; esac
if [ "$LOCK" = on ] && [ -z "$SHIELD_URL" ]; then
  echo "EXIT12N_ORIGIN_LOCK=on needs EXIT12N_SHIELD_URL: the pages must call the Worker before the API refuses direct calls" >&2; exit 2
fi

PROJECT="${EXIT12N_GCP_PROJECT:-google-mpf-ywspom2sxeey}"
REGION=us-central1
INSTANCE=desire-path-votes-prod   # the existing Cloud SQL Postgres; each environment gets a database of its own on it
# The instance has a private IP only, so the service reaches it through the VPC connector City Edit uses.
CONNECTOR=redis-connector
SITE_ORIGIN=https://sphericalharmonics.org
[ "$ENVIRONMENT" != production ] || SITE_ORIGIN="$SITE_ORIGIN,https://exit12n.org"
G=(--project "$PROJECT" --quiet)
echo "== $ENVIRONMENT: service $SERVICE, database $DB, secrets $SECRET and $SALT_SECRET ($MODE)"

provision() {
  echo "== database $DB on $INSTANCE"
  gcloud sql databases describe "$DB" --instance "$INSTANCE" "${G[@]}" >/dev/null 2>&1 \
    || gcloud sql databases create "$DB" --instance "$INSTANCE" "${G[@]}"

  echo "== user $DB_USER and secret $SECRET"
  # grep reads the whole list (no -q), so gcloud never dies of a closed pipe under pipefail.
  has_user() { gcloud sql users list --instance "$INSTANCE" "${G[@]}" --format='value(name)' | grep -x "$DB_USER" >/dev/null; }
  if ! gcloud secrets describe "$SECRET" "${G[@]}" >/dev/null 2>&1; then
    # The password lives only in the secret: made here, set on the user, never printed.
    local host pw
    host="$(gcloud sql instances describe "$INSTANCE" "${G[@]}" --format=json \
      | python3 -c 'import json,sys; print(next(a["ipAddress"] for a in json.load(sys.stdin)["ipAddresses"] if a["type"] == "PRIVATE"))')"
    pw="$(openssl rand -hex 24)"
    if has_user; then
      printf '%s\n' "$pw" | gcloud sql users set-password "$DB_USER" --instance "$INSTANCE" --prompt-for-password "${G[@]}" >/dev/null
    else
      # `create` has no stdin password flag; make the user, then immediately set its password through the prompt.
      gcloud sql users create "$DB_USER" --instance "$INSTANCE" "${G[@]}" >/dev/null
      printf '%s\n' "$pw" | gcloud sql users set-password "$DB_USER" --instance "$INSTANCE" --prompt-for-password "${G[@]}" >/dev/null
    fi
    printf 'postgresql://%s:%s@%s:5432/%s' "$DB_USER" "$pw" "$host" "$DB" \
      | gcloud secrets create "$SECRET" --data-file=- --replication-policy=automatic "${G[@]}" >/dev/null
    unset pw
  elif ! has_user; then
    echo "The secret $SECRET exists but the user $DB_USER does not: delete the secret and rerun." >&2; exit 1
  fi

  echo "== identity salt $SALT_SECRET"
  if ! gcloud secrets describe "$SALT_SECRET" "${G[@]}" >/dev/null 2>&1; then
    local out err salt
    err="$(mktemp)"
    if out="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format=json 2>"$err")"; then
      # The service exists: its salt is a plain variable from before the secret. Copy it exactly; anything
      # else (no salt, a reference to a secret that is gone, unreadable JSON) stops here.
      salt="$(printf '%s' "$out" | python3 -c '
import json, sys
env = json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env", [])
salt = [e for e in env if e["name"] == "VOTE_IDENTITY_SALT"]
if len(salt) != 1 or not salt[0].get("value"):
    sys.exit("the service has no plain VOTE_IDENTITY_SALT to keep")
print(salt[0]["value"], end="")')" || { echo "Refusing to make a new salt for the existing $SERVICE." >&2; rm -f "$err"; exit 1; }
      echo "  copying $SERVICE's salt into the secret"
    elif grep -qE 'Cannot find service|could not be found|NOT_FOUND' "$err"; then
      salt="$(openssl rand -hex 16)"
      echo "  $SERVICE does not exist yet: a new salt"
    else
      echo "Could not read $SERVICE, so its salt is unknown; stopping rather than making a new one:" >&2
      cat "$err" >&2; rm -f "$err"; exit 1
    fi
    rm -f "$err"
    printf '%s' "$salt" | gcloud secrets create "$SALT_SECRET" --data-file=- --replication-policy=automatic \
      --labels app=exit12n "${G[@]}" >/dev/null
    unset salt out
  fi

  echo "== origin secret $ORIGIN_SECRET (the shield's; mounted only with EXIT12N_ORIGIN_LOCK=on)"
  if ! gcloud secrets describe "$ORIGIN_SECRET" "${G[@]}" >/dev/null 2>&1; then
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$ORIGIN_SECRET" --data-file=- --replication-policy=automatic \
      --labels app=exit12n "${G[@]}" >/dev/null
  fi

  echo "== voice log read key $VOICE_LOG_SECRET"
  if ! gcloud secrets describe "$VOICE_LOG_SECRET" "${G[@]}" >/dev/null 2>&1; then
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$VOICE_LOG_SECRET" --data-file=- --replication-policy=automatic \
      --labels app=exit12n "${G[@]}" >/dev/null
  fi

  if [ -n "$SESSION_SECRET_NAME" ] && ! gcloud secrets describe "$SESSION_SECRET_NAME" "${G[@]}" >/dev/null 2>&1; then
    openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$SESSION_SECRET_NAME" --data-file=- --replication-policy=automatic "${G[@]}" >/dev/null
  fi

  local runner
  runner="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
  local grants=("$SECRET" "$SALT_SECRET" "$ORIGIN_SECRET" "$VOICE_LOG_SECRET")
  if [ -n "$SESSION_SECRET_NAME" ]; then grants+=("$SESSION_SECRET_NAME"); fi
  for s in "${grants[@]}"; do
    gcloud secrets add-iam-policy-binding "$s" --member "serviceAccount:$runner" \
      --role roles/secretmanager.secretAccessor "${G[@]}" >/dev/null
  done
}

# Ask a URL up to six times, 5 s apart; print its body.
ask() {
  local out
  for _ in 1 2 3 4 5 6; do
    if out="$(curl -fsS --user-agent 'exit12n-deploy/1.0' "$1")"; then printf '%s' "$out"; return 0; fi
    sleep 5
  done
  return 1
}
# Whether a health answer came through the shield with the secret the API holds.
proxied() { python3 -c 'import json, sys; sys.exit(0 if json.load(sys.stdin).get("proxied") is True else 1)'; }

deploy() {
  if [ "$LOCK" = on ]; then
    echo "== before locking: does the shield carry the secret the running API holds?"
    ask "$SHIELD_URL/api/health" | proxied || {
      echo "$SHIELD_URL/api/health does not say \"proxied\": true. Deploy once with EXIT12N_SHIELD_URL set and the lock off" >&2
      echo "(that mounts the secret), and check the Worker's ORIGIN_SECRET equals $ORIGIN_SECRET. Not locking." >&2
      exit 1
    }
  fi
  local previous
  previous="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format='value(status.latestReadyRevisionName)' 2>/dev/null || true)"

  echo "== staging the API's files"
  STAGE="$(mktemp -d)"
  trap 'rm -rf "$STAGE"' EXIT
  "$HERE/15-stage-the-api.sh" "$STAGE"
  cp "$HERE/Dockerfile" "$HERE/.gcloudignore" "$HERE/requirements.txt" "$HERE/25-start-the-api.py" "$STAGE/"

  # Clef (the type resolver's model) only when its account is named; without it the API's local fallback answers.
  # EXIT12N_BUILD names the build (05-name-the-build.sh): /api/health says it and every voice record carries it.
  # EXIT12N_IMAGE_KEY names what the image was built from (72-pack-the-api.py): while the fast lane finds it unchanged, a
  # fix is a bundle on this image and needs no build. No bundle is named here, so the image's own files run.
  local env="^|^EXIT12N_ALLOWED_ORIGINS=$SITE_ORIGIN|EXIT12N_ENV=$APP_ENV|EXIT12N_BUILD=$("$HERE/05-name-the-build.sh")|EXIT12N_IMAGE_KEY=$(python3 "$HERE/72-pack-the-api.py" --image-key)|EXIT12N_VOICE_LOG=$VOICE_LOG"
  if [ -n "$AREA" ]; then
    # the area's origin for the GeoJSON export: the image holds no data folders, so _origin() reads these (50-serve-the-votes.py)
    local origin
    origin="$(python3 -c 'import json, sys; o = json.load(open(sys.argv[1]))["origin"]; print("EXIT12N_CENTER_LAT=%s|EXIT12N_CENTER_LON=%s" % (o["lat"], o["lon"]))' "$ROOT/10-fetch-the-ground/areas/$AREA.json")"
    env="$env|EXIT12N_AREA=$AREA|$origin"
  fi
  local secrets="EXIT12N_DATABASE_URL=$SECRET:latest,VOTE_IDENTITY_SALT=$SALT_SECRET:latest"
  if [ -z "$SESSION_SECRET_NAME" ]; then
    echo "== accounts are off on $ENVIRONMENT (no AUTH0_DOMAIN and AUTH0_CLIENT_ID, no EXIT12N_ACCOUNTS_SESSION_SECRET): no session secret mounted"
  else
    # A deploy-only run before provisioning stays usable, with accounts off.
    local session_said=""
    session_said="$(gcloud secrets describe "$SESSION_SECRET_NAME" "${G[@]}" 2>&1 >/dev/null || true)"
    if printf '%s' "$session_said" | grep -q NOT_FOUND; then
      echo "== no session secret $SESSION_SECRET_NAME: provision it before enabling accounts" >&2
      ACCOUNTS=off
    else
      secrets="$secrets,EXIT12N_SESSION_SECRET=$SESSION_SECRET_NAME:latest"
    fi
  fi
  if [ "$ACCOUNTS" = on ]; then
    local callback="${AUTH0_REDIRECT_URI:-}"
    if [ -z "$callback" ]; then
      # OAuth's exact GET login/callback handshakes stay on their registered origin and host-only cookie.
      # The Worker redirects those two navigations; all data and code redemption remain shielded.
      local base="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format='value(status.url)' 2>/dev/null || true)"
      if [ -z "$base" ]; then
        echo "accounts are on but $SERVICE has no address yet: deploy it once without the tenant, or set AUTH0_REDIRECT_URI" >&2; exit 2
      fi
      callback="${base%/}/api/auth/callback"
    fi
    env="$env|AUTH0_DOMAIN=$AUTH0_DOMAIN|AUTH0_CLIENT_ID=$AUTH0_CLIENT_ID|AUTH0_REDIRECT_URI=$callback"
    secrets="$secrets,AUTH0_CLIENT_SECRET=$AUTH0_CLIENT_SECRET_NAME:latest"
    [ -z "$ADMIN_EMAILS" ] || env="$env|EXIT12N_ADMIN_EMAILS=$ADMIN_EMAILS"
    echo "== accounts are on for $ENVIRONMENT: tenant $AUTH0_DOMAIN, a login comes back to $callback, $ADMIN_COUNT explicitly listed admins (allow that callback in the tenant's application)"
  elif [ -n "$SESSION_SECRET_NAME" ]; then
    echo "== accounts stay off on $ENVIRONMENT: a session secret is named but not the tenant (AUTH0_DOMAIN and AUTH0_CLIENT_ID), or the secret is missing"
  fi
  # Clef on Workers AI for /api/decide, /api/decide/place and the type resolver, inside the free daily Neurons and each
  # gate's own ceiling (51-decide-cheaply.py): the token City Edit's account issued (the secret cloudflare-ai-token-prod,
  # which the runtime account already reads) and that account's id, which the token cannot list for itself.
  # CLOUDFLARE_TOKEN_SECRET=none deploys without the model (the local match and fallbacks answer), and so does a secret
  # this project does not have: a missing secret would fail the whole deploy, a missing model only costs accuracy.
  # Every environment that mounts it draws on the one account's free 10,000 Neurons a day, each under its own ceilings.
  local token_secret="${CLOUDFLARE_TOKEN_SECRET:-cloudflare-ai-token-prod}"
  # Only a secret that is surely absent is skipped: the Actions' deployer may not read Secret Manager at all (it needs
  # no such role to mount one: the runtime account reads it), so a refusal to describe it is not an absence.
  # (gcloud's words are kept first and read afterwards: in a pipe, under pipefail, gcloud's own failure would be the
  # pipe's, and the branch for an absent secret could never be taken)
  local said=""
  [ "$token_secret" = none ] || said="$(gcloud secrets describe "$token_secret" "${G[@]}" 2>&1 >/dev/null || true)"
  if printf '%s' "$said" | grep -q NOT_FOUND; then
    echo "== no secret $token_secret in $PROJECT: deploying without the decision model" >&2
    token_secret=none
  fi
  if [ "$token_secret" != none ]; then
    env="$env|CLOUDFLARE_ACCOUNT_ID=${CLOUDFLARE_ACCOUNT_ID:-72c0d5861c8ad3227948c8b8d4fac369}"
    secrets="$secrets,CLOUDFLARE_API_TOKEN=$token_secret:latest"
  fi
  # The decision endpoint's server-to-server secret (other apps' servers send it in X-Decide-Key), only when its
  # Secret Manager secret is named; without it /api/decide takes browsers by Origin and /api/decide/questions no one.
  if [ -n "${DECIDE_SECRET_NAME:-}" ]; then
    secrets="$secrets,DECIDE_SHARED_SECRET=$DECIDE_SECRET_NAME:latest"
  fi
  # The voice log's read key, unless it is surely absent (the same rule as the model's token above: the Actions'
  # deployer cannot describe a secret it can still mount). Provisioning makes it: run this script without --deploy-only once.
  said="$(gcloud secrets describe "$VOICE_LOG_SECRET" "${G[@]}" 2>&1 >/dev/null || true)"
  if printf '%s' "$said" | grep -q NOT_FOUND; then
    echo "== no secret $VOICE_LOG_SECRET in $PROJECT: the voice log is written but cannot be read until it is provisioned" >&2
  else
    secrets="$secrets,VOICE_LOG_READ_KEY=$VOICE_LOG_SECRET:latest"
  fi
  if [ -n "$SHIELD_URL" ]; then
    secrets="$secrets,EXIT12N_ORIGIN_SECRET=$ORIGIN_SECRET:latest"
    env="$env|EXIT12N_ORIGIN_LOCK=$LOCK"
    echo "== shield $SHIELD_URL, origin lock $LOCK"
  fi

  echo "== deploying $SERVICE (Cloud Build, then Cloud Run)"
  # --set-env-vars and
  # --set-secrets replace the service's whole lists, so a laptop and the Actions leave the same service.
  local hold=()
  local canary_tag=""
  if [ "$HOLD_TRAFFIC" = 1 ]; then
    canary_tag="canary-$(date +%s)-$RANDOM"
    hold=(--no-traffic --tag "$canary_tag")
    echo "== holding traffic; tagged canary $canary_tag"
  fi
  gcloud run deploy "$SERVICE" --source "$STAGE" --region "$REGION" "${G[@]}" \
    --allow-unauthenticated --min-instances 0 --max-instances "$MAX" --memory 512Mi --cpu 1 --concurrency 80 --timeout 3600 \
    --vpc-connector "$CONNECTOR" --vpc-egress private-ranges-only \
    --set-secrets "$secrets" --set-env-vars "$env" \
    --labels "app=exit12n,environment=$ENVIRONMENT" ${hold[@]+"${hold[@]}"}

  # The fast lane (80-ship-a-fix.sh) and a rollback pin traffic to a revision by name, after which a deploy no longer
  # takes traffic by itself: send it to the revision just made.
  if [ "$HOLD_TRAFFIC" = 0 ]; then
    gcloud run services update-traffic "$SERVICE" --region "$REGION" "${G[@]}" --to-latest >/dev/null
  fi
  URL="$(gcloud run services describe "$SERVICE" --region "$REGION" "${G[@]}" --format='value(status.url)')"
  local health_url="$URL"
  if [ -n "$canary_tag" ]; then health_url="${URL%%://*}://${canary_tag}---${URL#*://}"; fi
  echo "== $health_url"
  [ -z "${GITHUB_OUTPUT:-}" ] || echo "api_url=$health_url" >> "$GITHUB_OUTPUT"
  local out
  local health_path=/api/health
  [ "$ENVIRONMENT" != pere-marquette ] || health_path=/health
  out="$(ask "$health_url$health_path")" || { echo "health: no answer from $health_url$health_path" >&2; exit 1; }

  echo "health: $out"
  [ "$HOLD_TRAFFIC" = 0 ] || return 0
  [ -n "$SHIELD_URL" ] || return 0
  # Through the Worker: it reaches this revision with a secret the API accepts.
  if ask "$SHIELD_URL/api/health" | proxied; then echo "through the shield: proxied"; return 0; fi
  echo "through the shield: $SHIELD_URL/api/health does not say \"proxied\": true" >&2
  if [ "$LOCK" = on ] && [ -n "$previous" ]; then
    echo "== the lock would refuse the pages: traffic back to $previous" >&2
    gcloud run services update-traffic "$SERVICE" --region "$REGION" "${G[@]}" --to-revisions "$previous=100" >&2
  fi
  exit 1
}

# A stopwatch for each stage, printed as it ends and summed at the end.
STARTED=$SECONDS TIMES=""
timed() { local name="$1" t=$SECONDS; shift; "$@"; TIMES="$TIMES $name=$((SECONDS - t))s"; echo "== stopwatch: $name took $((SECONDS - t)) s"; }
[ "$MODE" = deploy ] || timed provision provision
[ "$MODE" = provision ] || timed deploy deploy
# An environment only the fast lane publishes keeps a record of each release's API revision: this full deploy is not in
# it yet. (Where the Actions publish too, Exit 12N, the page they publish after this deploy is the later publish and
# shows by itself; the next ship by the lane records this image.)
if [ "$MODE" != provision ] && python3 -c 'import json, sys; e = json.load(open(sys.argv[1]))["envs"].get(sys.argv[2]); sys.exit(0 if e is not None and e.get("site") != "newer" else 1)' "$HERE/fast-lane.json" "$ENVIRONMENT" 2>/dev/null; then
  echo "== $ENVIRONMENT is on the fast lane: run  70-deploy-the-prototype/80-ship-a-fix.sh --env $ENVIRONMENT  next, so a release records this image (and the page, if it changed, goes out)"
fi
echo "== stopwatch:$TIMES total=$((SECONDS - STARTED))s"
