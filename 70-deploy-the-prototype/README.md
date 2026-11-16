Put the prototype on the web for the workshop: the votes API on Cloud Run with its rows in Postgres, the client at https://sphericalharmonics.org/exit12n/, and a smoke check of the live page.

Run the scripts in order from anywhere; each finds the project root itself. They need `gcloud` signed in as an owner of the GCP project, Node with the project's `node_modules`, and the site's GitHub Pages checkout (`~/Documents/actogon/sphericalharmonics`, or `EXIT12N_SITE_REPO`) with push rights.

Each script takes `--env production` (the default), `--env staging` or `--env riverside`. The Riverside Park prototype (`riverside`) is a third environment beside them: the service `exit12n-api-riverside` (at most 2 instances, scale to zero), the database `exit12n_riverside` (user `exit12n_riverside`) on the same instance, the area setting `EXIT12N_AREA=riverside-85-120` on the service (which turns on its photos, kept in a `photos` table of that database) and the client built for `/riverside/` with the area's own data folders; it has no shield. `45-smoke-the-riverside-site.mjs` smokes it, and deletes the rows it makes. Production is the service `exit12n-api`, the database `exit12n` and https://sphericalharmonics.org/exit12n/; staging is `exit12n-api-staging` (at most 2 instances), the database `exit12n_staging` (user `exit12n_staging`) on the same instance and https://sphericalharmonics.org/exit12n-staging/, against the staging API. Staging exists so the Actions can be tried without touching production; it scales to zero and shares the instance, so it costs only while someone uses it.

## Deploying from GitHub

`.github/workflows/check.yml` runs on every pull request and every push to a `stage/**` branch: `npx tsc --noEmit`, `npx vitest run`, `pytest` (SQLite), the purpose-tree check (`00-set-up/07-check-the-tree.py --strict`), and `10-build-the-client.sh` for `/exit12n/`, whose payload check prints the bundle's size and fails over 22 MiB, or over 18 MiB of data. It also writes `dist/data-manifest.json` (each data file's bytes and sha256) and prints what changes against the live folder's. It keeps `dist/` as the run's artifact. The web copies of the data are tracked in git (the `!` lines in `.gitignore`, exactly the files `webDataFiles()` lists, about 18 MB), so a fresh checkout builds the same bundle a laptop does; `10-build-the-client.sh` fails if the bundle carries a data file git does not track.

`.github/workflows/deploy.yml` deploys production on every push to `main`, so merging the staged pull request deploys it. Run it by hand (Actions → deploy → Run workflow, or `gh workflow run deploy.yml -R edbltn/exit12n --ref <branch> -f environment=staging`) to deploy staging from any branch; its first job refuses production from any ref but `main`. It signs in to Google Cloud with Workload Identity Federation (no key file), runs `20-deploy-the-api.sh --env <env> --deploy-only`, builds with `10-build-the-client.sh --env <env>` against the URL it just deployed, publishes with `30-publish-the-site.sh --env <env> --wait` into a fresh clone of the site repo, waits until GitHub Pages serves the new bundle, and runs `40-smoke-the-live-site.mjs` against the page (its screenshot is the run's artifact). It reads the repository variables `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT` and, if set, `CLOUDFLARE_ACCOUNT_ID` (else the script's default, City Edit's account), and the secret `SITE_DEPLOY_KEY`.

The one-time setup, as run on 2026-11-01 by an owner of the project (`P=google-mpf-ywspom2sxeey`, project number `906562157830`):

```sh
P=google-mpf-ywspom2sxeey; PN=906562157830
SA=github-deploy@$P.iam.gserviceaccount.com; RUNNER=$PN-compute@developer.gserviceaccount.com
# the deploying account and the least it needs for `gcloud run deploy --source`
gcloud iam service-accounts create github-deploy --project $P --display-name "GitHub Actions deploy (edbltn/exit12n)"
gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role roles/run.admin --condition None
gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role roles/cloudbuild.builds.editor --condition None
gcloud iam service-accounts add-iam-policy-binding $RUNNER --project $P --member serviceAccount:$SA --role roles/iam.serviceAccountUser
gcloud artifacts repositories add-iam-policy-binding cloud-run-source-deploy --location us-central1 --project $P \
  --member serviceAccount:$SA --role roles/artifactregistry.reader
gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role roles/serviceusage.serviceUsageConsumer --condition None
# the source upload: the build buckets (new and older gcloud use different ones), and listing buckets, which
# gcloud does to check the bucket is the project's (no predefined role has only that)
for b in run-sources-elgoog-mpf-ywspom2sxeey-us-central1 elgoog-mpf-ywspom2sxeey_cloudbuild; do
  gcloud storage buckets add-iam-policy-binding gs://$b --member serviceAccount:$SA --role roles/storage.admin
done
gcloud iam roles create bucketLister --project $P --title "List buckets (gcloud source deploys)" --permissions storage.buckets.list --stage GA
gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role projects/$P/roles/bucketLister --condition None
# GitHub's OIDC tokens, accepted only from this repository
gcloud iam workload-identity-pools create github --project $P --location global --display-name "GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc exit12n --project $P --location global --workload-identity-pool github \
  --display-name "edbltn/exit12n" --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping 'google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref' \
  --attribute-condition "assertion.repository == 'edbltn/exit12n'"
gcloud iam service-accounts add-iam-policy-binding $SA --project $P --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PN/locations/global/workloadIdentityPools/github/attribute.repository/edbltn/exit12n"
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER -R edbltn/exit12n --body projects/$PN/locations/global/workloadIdentityPools/github/providers/exit12n
gh variable set GCP_SERVICE_ACCOUNT -R edbltn/exit12n --body $SA
# each environment's database, user, DSN secret and salt secret (no deploy)
70-deploy-the-prototype/20-deploy-the-api.sh --env production --provision-only
70-deploy-the-prototype/20-deploy-the-api.sh --env staging   # provisions, then deploys staging
# the site repo's deploy key (write), its private half only in the secret
gh api -X PATCH orgs/desire-path-mapper -F deploy_keys_enabled_for_repositories=true   # the org had deploy keys off
ssh-keygen -q -t ed25519 -N '' -C exit12n-actions-deploy -f key
gh repo deploy-key add key.pub -R desire-path-mapper/sphericalharmonics --allow-write --title "exit12n Actions (edbltn/exit12n deploy.yml)"
gh secret set SITE_DEPLOY_KEY -R edbltn/exit12n < key && rm -P key key.pub
```

The deploying account never reads a secret: Cloud Run's runtime account (the compute default) reads the DSN and the salt, and provisioning grants it that. The organisation `desire-path-mapper` had deploy keys turned off; Eric chose to allow them (2026-11-01, the PATCH above, or Settings → Member privileges → Deploy keys). Only org admins can add one, and this one is scoped to the site repo alone.

The API is the Cloud Run service `exit12n-api` (project `google-mpf-ywspom2sxeey`, `us-central1`): scale to zero, at most 3 instances of 512 MB, 80 requests each, public. Its rows live in the database `exit12n` (user `exit12n`) on the existing Cloud SQL Postgres instance `desire-path-votes-prod`. That instance has only a private IP, so the service reaches it over TCP through the VPC connector City Edit already uses (`redis-connector`, private ranges only), not through the Cloud SQL socket. The DSN is the secret `exit12n-database-url`, mounted as `EXIT12N_DATABASE_URL`. Only `https://sphericalharmonics.org` may call it from a browser. Tales is off: `TALES_BASE_URL` is unset, so the API opens no rooms and the hotspot card has no description. Cloud Run's front end keeps paths ending in `z` for itself, so the health check is `/api/health`; `/healthz` answers only locally.

The live channel (`/api/live`, 40-vote-on-proposals/55-share-the-presence.py) is a WebSocket on the same service. Cloud Run carries WebSockets with no extra setting and session affinity is not needed: each instance relays its own pages' presence to the others through Postgres LISTEN/NOTIFY on the channel `exit12n_live` (two connections per instance with pages open, out of the database's limit), and presence is never stored. A socket counts as one request for as long as it stays open, so 80 per instance and 3 instances hold 240 pages at once, and Cloud Run ends it at the request timeout: the deploy should pass `--timeout 3600` (the 60-minute maximum; the default 300 s would cut every socket after 5 minutes), and the page reconnects at once when a long connection ends. The image runs uvicorn with the `websockets` library. When the socket is down the pages fall back to the 3 s poll.

The client is the production build with base `/exit12n/` and the API's URL baked in, about 20 MB in 50 files with the web copies of the data. It is committed to the site repo's `exit12n/` folder, and only that folder: the checkout carries other uncommitted work. The Map Tiles key ships in the bundle, locked to referrers; publishing adds `https://sphericalharmonics.org/*` to its list once.

Custom names ("create your own") are resolved to a proposal type by Clef, Cloudflare's decision model on Workers AI (`40-vote-on-proposals/52-resolve-the-type.py`, about $0.24 per million input tokens, roughly 1,000 tokens a name, and each name is cached in the `resolved_types` table so it is asked once). It needs two environment variables on the service: `CLOUDFLARE_ACCOUNT_ID` (plain) and `CLOUDFLARE_API_TOKEN` (a Workers AI token). Since 2026-11-15 `20-deploy-the-api.sh` mounts them on every environment: the token from City Edit's Secret Manager secret `cloudflare-ai-token-prod` (`CLOUDFLARE_TOKEN_SECRET` names another; `none` deploys without the model) and that account's id (`CLOUDFLARE_ACCOUNT_ID`, defaulting to it: the token cannot list its own account). Every call draws on the account's free 10,000 Neurons a day and each gate's ceiling. Without them the API resolves names with its local word-overlap fallback, so nothing breaks; the token never reaches the client. The same two variables let the shared decision endpoint (`POST /api/decide`, `40-vote-on-proposals/51-decide-cheaply.py`, behind the microphone) and the voice index's walk (`POST /api/decide/place`, `53-walk-the-voice-index.py`, whose index files the image carries from `65-speak-to-the-map/data/`) ask Clef-flash when their local match is unsure, within a $0.08 daily ceiling (`DECIDE_DAILY_USD`; the type resolver's is `DECIDE_TYPES_DAILY_USD`, $0.03); without them it answers from the local match. Another app's server calls it with a shared secret: name its Secret Manager secret in `DECIDE_SECRET_NAME` when deploying and it is mounted as `DECIDE_SHARED_SECRET`.

The voice log (`POST /api/voice/log`, `40-vote-on-proposals/54-keep-the-voice-log.py`, the table `voice_log`) is written by every environment's pages and read only with a key: provisioning makes the secret `exit12n-voice-log-key` (staging `exit12n-staging-voice-log-key`, Riverside `exit12n-riverside-voice-log-key`), the deploy mounts it as `VOICE_LOG_READ_KEY`, and `65-speak-to-the-map/80-read-the-voice-log.py --env <env>` reads it from Secret Manager with gcloud. The deploy also names the build (`EXIT12N_BUILD`, from `05-name-the-build.sh`) and prints a stopwatch for each stage.

Sign-in with City Edit (`40-vote-on-proposals/47-sign-in-with-city-edit.py`, `48-know-the-people.py`) is off in production until Eric creates an Auth0 application for this origin; nothing asks for it and nobody needs it (the name plate works without it). In the existing tenant `sphericalharmonics.us.auth0.com`, create an application named `Exit 12N`, type Regular Web Application, token endpoint authentication `client_secret_post`, with the connections City Edit uses (Google and Username-Password-Authentication), and set, character for character:

| Setting | Value |
|---|---|
| Allowed Callback URLs | `https://exit12n-api-katze52zaq-uc.a.run.app/api/auth/callback`, `http://localhost:5173/api/auth/callback` |
| Allowed Logout URLs | `https://sphericalharmonics.org/exit12n/`, `http://localhost:5173/` |
| Allowed Web Origins | empty (the browser never calls Auth0; the login is a navigation and the code exchange is server to server) |

The callback is the API's own host, not the site's: the round trip starts and ends there (its state cookie is first-party on the API's host), then the API sends the browser back to the page. Locally it is Vite's port, since Vite proxies `/api`. Then add to the service (the deploy script's `--set-env-vars` and `--set-secrets`, the lead's step): `AUTH0_DOMAIN=sphericalharmonics.us.auth0.com`, `AUTH0_CLIENT_ID=<the application's client id>`, `AUTH0_REDIRECT_URI=https://exit12n-api-katze52zaq-uc.a.run.app/api/auth/callback`, the client secret from Secret Manager as `AUTH0_CLIENT_SECRET` (a secret named `exit12n-auth0-client-secret`), and a random `EXIT12N_SESSION_SECRET` (`openssl rand -hex 32`, kept across redeploys like the identity salt) that signs the ticket and the state cookie. Leave `AUTH0_LOGOUT_RETURN_URL` unset so signing out of Exit 12N does not sign anyone out of Google (as City Edit does). Check: `curl -s https://exit12n-api-katze52zaq-uc.a.run.app/api/auth/session` answers `{"enabled": true, ...}` once all four are there, and the plate then shows "Sign in with City Edit".

## How it works

The scripts run in number order (listed under Files below); the shield is a step with a folder of its own.

### 50-shield-the-api

Shield the votes API from a flood: a Cloudflare Worker in front of Cloud Run that limits each address and adds the secret the API's origin lock asks for, so the public run.app address stops answering anyone else.

## The shield

The API limits each address on its own (`40-vote-on-proposals/49-hold-back-a-flood.py`). In front of it, a Cloudflare Worker (`50-shield-the-api/`) can limit at the edge and, with the origin lock on, become the only way in. Two repository variables per environment switch it, and both are unset today, so nothing changes until Eric sets them: `EXIT12N_SHIELD_URL_<ENV>` builds the client against the Worker's address and mounts the origin secret (`exit12n-origin-secret`, staging `exit12n-staging-origin-secret`, made by provisioning) with the lock off, so the API counts the addresses the Worker forwards; `EXIT12N_ORIGIN_LOCK_<ENV>=on` then makes the API refuse direct calls. The deploy script refuses the lock without the address or before the Worker is seen carrying the secret, and rolls the traffic back if the check after a locking deploy fails. The order, and how to undo each step, is in `50-shield-the-api/README.md`.

## Files

- `05-name-the-build.sh`: Name the build of the commit that is checked out, its commit time and short hash (`20261116T143210Z-abc1234`, `-dirty` when files differ): the page shows it, `/api/health` says it, and every voice record carries both.
- `10-build-the-client.sh`: Build the bundle for `/exit12n/` (or `/exit12n-staging/`) against that environment's API, and check the payload: every data file in it tracked in git, no file over 100 MB, `dist/` under 22 MiB and its data under 18 MiB; writes and diffs the data manifest.
- `20-deploy-the-api.sh`: Make the environment's database, its user, the DSN secret and the identity-salt secret when missing (`--provision-only` stops there), stage the API's files with the Dockerfile, deploy the service from that source (`--deploy-only`, the Actions' way, skips the making), print its URL and ask `/api/health`. The salt that hashes voter and ip ids lives in the secret `exit12n-identity-salt` (staging: `exit12n-staging-identity-salt`) and the service reads it from there; a new one is made only when Cloud Run confirms the service does not exist, and any other failure to read the service stops the script, so a redeploy can never change who owns which drawing (audit A-02).
- `30-publish-the-site.sh`: Let the Map Tiles key answer the site (laptop only), copy `dist/` into the site repo's `exit12n/` (or `exit12n-staging/`), commit only that folder and push; `--wait` waits until GitHub Pages serves the new bundle.
- `40-smoke-the-live-site.mjs`: Open the live page headlessly (`--url` for staging), wait for the terrain and the structures, ask the page's API for its health and open its live channel from inside the page, and screenshot the ramp.
- `45-smoke-the-riverside-site.mjs`: Smoke the published Riverside Park prototype with its real API: first open, a bench, a report pin with a photo (the card's file input, and a JPEG carrying EXIF sent straight to the API, which must keep none), a second voter's vote, a park building selected from the map and proposed for removal, then delete every row it made (the API drops a photo with its row) and say so.
- `60-take-something-down.sh`: Take something down from the live Riverside prototype: one drawing with its votes and photo (`--submission ID`) or only a photo (`--photo ID`), through one short Cloud Run job from the API's image with the riverside database secret (the database has a private address only), or the whole page (`--offline`, `--online` to put it back; `--dry-run` stops before the push).
- `50-shield-the-api/`: Shield the votes API from a flood: a Cloudflare Worker that limits each address and adds the secret the API's origin lock asks for, its local check, and the steps to switch it on and off (its own README).

Also here: `Dockerfile` (the API's image: Python 3.12 slim, `requirements.txt` through uv, the numbered-module import hook, uvicorn trusting Cloud Run's forwarded client address, its WebSockets on the `websockets` library); `.gcloudignore` (what never goes to Cloud Build); `requirements.in`, `requirements.txt` (the API's own dependencies, compiled with `uv pip compile` against `00-set-up/requirements.txt`).
