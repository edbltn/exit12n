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

## The fast lane

A fix reaches a phone that has the Riverside page open in about a minute, with one command from a pushed commit:

    70-deploy-the-prototype/80-ship-a-fix.sh --env riverside
    70-deploy-the-prototype/85-roll-back-a-release.sh --env riverside --list
    70-deploy-the-prototype/85-roll-back-a-release.sh --env riverside --to SEQ      (or --previous)

Exit 12N is not on it: production deploys from `main` through the Actions, as above. The fast lane's settings are in `fast-lane.json`. For an environment on it, `30-publish-the-site.sh` by hand refuses and names the command, because phones load the build the pointer names and a build put on the site alone would change nothing they see; `20-deploy-the-api.sh` by hand is still the way to a new image, followed by the command.

The page on the site does not change for a fix. `index.html` carries a loader (`03-load-the-build.ts`, put there by `00-set-up/40-put-in-the-loader.ts`) in place of a script tag. The loader asks the builds service (`55-serve-the-builds/`) for a signed pointer, never cached, checks the release key's signature and that the pointer's sequence number is not below one this browser has already accepted, and loads the build the pointer names with Subresource Integrity. If the service does not answer in 3 s, or anything fails its check, it loads `build.json` beside the page (the site's own copy of the last ordinary publish), and failing that the build written into the page itself. Exit 12N's page has the same loader with no pointer to ask, so a page cached for ten minutes still loads the latest build there too.

The page keeps the stylesheet tag of the build it was published with, so its bar is styled at once; the loader loads the pointer's build as soon as the pointer is verified, without waiting for the site's copy, and another build's stylesheet takes the place of the page's own once it is in.

A build's data (the ground and the structures, 14 of its 17 MB) is also served under a root named by the data's own content (`data-<hash>`), and the page fetches it from there: a fix to the page leaves every data file at the address a phone already has, so the reload costs the script and not the ground.

A published build is content in a private bucket (`exit12n-releases-ywspom2sxeey`): each file once under its own hash (`blobs/<sha256>`, never overwritten), one signed manifest per build, the signed pointer, and a record of every pointer ever published. Publishing uploads only the files that changed, signs, and flips the pointer; nothing is rebuilt to go back. The flip is the one write that publishes (before it nothing has changed; a publish that fails leaves no record behind and blocks nothing), and a release's number is one above the live pointer's and above any record a publish that did not finish may have left. The signing key is in Cloud KMS (`release-signing`, P-256): the private key never leaves it, the publish asks KMS to sign, and the public key is in `fast-lane.json`, in the loader and in the service. A test (`03-load-the-build.test.ts`) verifies a pointer KMS signed against the key the page is built with.

The release key signs two kinds of thing, a pointer and a build's manifest, and each says which it is: the loader takes only a pointer, the service only a manifest, and the tools use nothing they read back from the bucket until its signature is checked. Going back to an earlier release signs a new pointer built field by field from the old one, never the stored record as it stands, so someone who can write the bucket cannot get anything of theirs signed. A pointer never says where the API is.

What the signature covers. The build is one script, one stylesheet and two workers, and each runs only under an integrity from the signed pointer: the script and stylesheet by the browser's own check, each worker by a fetch with its integrity from a same-origin starter (`20-show-the-ground/14-start-a-worker.ts`). So whoever controlled the builds service or its bucket, without the signing key, could not run code in the page: they could withhold a build (the page then loads the site's copy) or alter data files (ground heights, textures, models, fonts), which the browser does not check and which can draw wrong but cannot run. The service adds its own check on every file against the signed manifest, data included.

An open page asks for the pointer every 10 s while it is on screen and at once when it returns to the front (`20-show-the-ground/16-take-a-new-build.ts`). A release that changed only the API shows one line, "Updated: build ..."; one with a new page reloads when nothing is in progress (nothing being drawn or typed, the voice idle, no finger down, nothing unsaved), puts the camera and the open proposal back, and shows the same line. A page never reloads twice for one release. The build's name is small at the foot of the More menu and in every voice record.

The API's side. Most voice fixes are the API's (the voice index and its matching are served there), so the API has the same lane. The image keeps its dependencies; the API's own files travel as a bundle (`72-pack-the-api.py`, the same files always the same bytes) in a second private bucket, and a revision names its bundle by address and sha256. At its start the container (`25-start-the-api.py`) fetches the bundle as the service's own account, checks the hash, unpacks it and runs it:

- A named bundle that cannot be fetched, or is not the bytes named, is tried four times (1, 2 and 4 s apart) and then the start fails. The revision never becomes ready, traffic stays where it was, and the image's own files are never run under a release that names a bundle.
- `/api/health` says the build and the bundle's sha256. The command asks the new revision at its own address (a tag of its own, `c-<commit>`, taken off afterwards) before it gets traffic, and moves traffic only when it names the build and bundle just published.
- Schema changes: the lane ships additive ones only (a new table, a new index, a new column old code can ignore), because going back moves traffic to an older revision that must still run on the newer schema. Anything else stops the command, which names the full path.
- With no bundle named, the image's own files run. `20-deploy-the-api.sh` names none, so after a full deploy image and code agree again; it also sends traffic to the revision it made, since the lane pins traffic by name. A change to the requirements, the Dockerfile, the start script or the import hook changes the image's key (`EXIT12N_IMAGE_KEY`), and the command then stops and asks for the full deploy first.
- The download adds about 0.2 s to a cold start (measured below).

The gate is honest and short: the type check, vitest, pytest and the tree check, and, in one hold of the machine's headless lock, the voice checks 74, 76 and 77 against a scratch API running this commit's API code, and check 79, the load a phone will make: the very files about to be published, through the real loader, the real service and a pointer signed but not yet published, in an iPhone profile, failing unless both workers start. They run on this Mac's GPU (still headless), which is what makes them take 45 s and not five minutes. The full suite (`check-it-works/05-serve-the-build.mjs`) still runs before anything merges to main.

Releases tie the page and the API together: each records the API revision it was published with, a rollback moves both and prints what it moved from and to, and going forward again is the same command with the later number. The command refuses a commit that does not contain what is live, runs its gate without holding anything, and takes the environment's publish lock (`07-take-the-publish-lock.sh`) only for the flip: with the lock it looks again at what is live, and stops if someone published while the gate ran. A rollback takes the same lock. Two runs under one login are never taken for one another, a lock older than 15 minutes is never taken by anyone, and if the pointer cannot be flipped after the API's traffic moved, the traffic is put back.

A known limit: two people shipping at once refuse each other. The command gates first and takes the publish lock only for the flip, then stops if the release number moved while it gated; when gates wait minutes for the machine's headless lock, whoever flips first sends the other back to merge and gate again, and a rollback in between does the same to everyone gating. Until the command takes its turn itself, a whole ship (and a rollback, unless the site is broken for visitors) is run inside a turn lock, one at a time: `lockf -k -t 3600 /tmp/riverside-ship-turn.lock 70-deploy-the-prototype/80-ship-a-fix.sh --env riverside`. Fetch and merge what is live, and run your own checks, before asking for the turn.

One difference from the plan, and why: the service also answers `/<env>/<build>/<path>`, not only blobs by hash, because the stylesheet's font and the script's textures and models are fetched by relative address. Each such path is resolved through the build's signed manifest to a blob whose hash is checked, so the set of answers is still closed.

## How it works

The scripts run in number order (listed under Files below); the shield is a step with a folder of its own.

### 50-shield-the-api

Shield the votes API from a flood: a Cloudflare Worker in front of Cloud Run that limits each address and adds the secret the API's origin lock asks for, so the public run.app address stops answering anyone else.

### 55-serve-the-builds

Serve the published builds of the page from a private bucket: the small Cloud Run service (`exit12n-builds`) that the fast lane's loader reads its signed pointer and its files from.

## The shield

The API limits each address on its own (`40-vote-on-proposals/49-hold-back-a-flood.py`). In front of it, a Cloudflare Worker (`50-shield-the-api/`) can limit at the edge and, with the origin lock on, become the only way in. Two repository variables per environment switch it, and both are unset today, so nothing changes until Eric sets them: `EXIT12N_SHIELD_URL_<ENV>` builds the client against the Worker's address and mounts the origin secret (`exit12n-origin-secret`, staging `exit12n-staging-origin-secret`, made by provisioning) with the lock off, so the API counts the addresses the Worker forwards; `EXIT12N_ORIGIN_LOCK_<ENV>=on` then makes the API refuse direct calls. The deploy script refuses the lock without the address or before the Worker is seen carrying the secret, and rolls the traffic back if the check after a locking deploy fails. The order, and how to undo each step, is in `50-shield-the-api/README.md`.

## Files

- `05-name-the-build.sh`: Name the build of the commit that is checked out, its commit time and short hash (`20261116T143210Z-abc1234`, `-dirty` when files differ): the page shows it, `/api/health` says it, and every voice record carries both.
- `07-take-the-publish-lock.sh`: Take the publish lock for an environment (a folder made with mkdir, an owner file, a wait while someone else holds it, never a lock older than 15 minutes), for the scripts that publish through the fast lane to source.
- `10-build-the-client.sh`: Build the bundle for `/exit12n/` (or `/exit12n-staging/`) against that environment's API, and check the payload: every data file in it tracked in git, no file over 100 MB, `dist/` under 22 MiB and its data under 18 MiB; writes and diffs the data manifest.
- `15-stage-the-api.sh`: Stage the API's own files in a folder, as the image is built with them and as a fast-lane bundle carries them.
- `20-deploy-the-api.sh`: Make the environment's database, its user, the DSN secret and the identity-salt secret when missing (`--provision-only` stops there), stage the API's files with the Dockerfile, deploy the service from that source (`--deploy-only`, the Actions' way, skips the making), print its URL and ask `/api/health`. The salt that hashes voter and ip ids lives in the secret `exit12n-identity-salt` (staging: `exit12n-staging-identity-salt`) and the service reads it from there; a new one is made only when Cloud Run confirms the service does not exist, and any other failure to read the service stops the script, so a redeploy can never change who owns which drawing (audit A-02).
- `25-start-the-api.py`: Start the API in its container: the image's own files, or, when the revision names a bundle, that bundle fetched, checked against the hash named and run in their place; a bundle that fails is never replaced by the image's files (test beside it).
- `30-publish-the-site.sh`: Let the Map Tiles key answer the site (laptop only), copy `dist/` into the site repo's `exit12n/` (or `exit12n-staging/`), commit only that folder and push; `--wait` waits until GitHub Pages serves the new bundle.
- `40-smoke-the-live-site.mjs`: Open the live page headlessly (`--url` for staging), wait for the terrain and the structures, ask the page's API for its health and open its live channel from inside the page, and screenshot the ramp.
- `45-smoke-the-riverside-site.mjs`: Smoke the published Riverside Park prototype with its real API: first open, a bench, a report pin with a photo (the card's file input, and a JPEG carrying EXIF sent straight to the API, which must keep none), a second voter's vote, a park building selected from the map and proposed for removal, then delete every row it made (the API drops a photo with its row) and say so.
- `60-take-something-down.sh`: Take something down from the live Riverside prototype: one drawing with its votes and photo (`--submission ID`) or only a photo (`--photo ID`), through one short Cloud Run job from the API's image with the riverside database secret (the database has a private address only), or the whole page (`--offline`, `--online` to put it back; `--dry-run` stops before the push).
- `72-pack-the-api.py`: Pack the API's staged files as one bundle whose bytes depend only on the files, say its sha256, and say the key of what the image is built from.
- `75-keep-the-releases.mjs`: Keep the fast lane's releases: put a build's new files and its signed manifest in the bucket, sign a pointer with the release key in Cloud KMS, flip it, list the releases, make a pointer back to an earlier one, and say which schema changes the lane may not ship (test beside it).
- `80-ship-a-fix.sh`: Ship a fix by the fast lane: lock, refuse what is not a pushed commit containing what is live, build, run the quick gate with the upload and the API's new revision beside it, flip, time every stage, then refresh the site's own copy.
- `85-roll-back-a-release.sh`: List the last ten releases, or make any of them live again, its page and its API together, in seconds.
- `50-shield-the-api/`: Shield the votes API from a flood: a Cloudflare Worker that limits each address and adds the secret the API's origin lock asks for, its local check, and the steps to switch it on and off (its own README).
- `55-serve-the-builds/`: Serve the published builds of the page from a private bucket: the service's handler, its deploy script and its Dockerfile (its own README).

Also here: `Dockerfile` (the API's image: Python 3.12 slim, `requirements.txt` through uv, the numbered-module import hook, started by `25-start-the-api.py`, which runs uvicorn trusting Cloud Run's forwarded client address, its WebSockets on the `websockets` library); `fast-lane.json` (the fast lane's settings: the buckets, the builds service, the signing key in KMS and its public half, the environments on it); `a-pointer-the-release-key-signed.json` (a pointer the publish path signed, which a test verifies against the key the page is built with); `.gcloudignore` (what never goes to Cloud Build); `requirements.in`, `requirements.txt` (the API's own dependencies, compiled with `uv pip compile` against `00-set-up/requirements.txt`).
