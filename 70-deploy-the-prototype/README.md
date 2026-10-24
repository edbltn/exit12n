Put the prototype on the web for the workshop: the votes API on Cloud Run with its rows in Postgres, the client at https://sphericalharmonics.org/exit12n/, and a smoke check of the live page.

Run the scripts in order from anywhere; each finds the project root itself. They need `gcloud` signed in as an owner of the GCP project, Node with the project's `node_modules`, and the site's GitHub Pages checkout (`~/Documents/actogon/sphericalharmonics`, or `EXIT12N_SITE_REPO`) with push rights.

The API is the Cloud Run service `exit12n-api` (project `google-mpf-ywspom2sxeey`, `us-central1`): scale to zero, at most 3 instances of 512 MB, 80 requests each, public. Its rows live in the database `exit12n` (user `exit12n`) on the existing Cloud SQL Postgres instance `desire-path-votes-prod`. That instance has only a private IP, so the service reaches it over TCP through the VPC connector City Edit already uses (`redis-connector`, private ranges only), not through the Cloud SQL socket. The DSN is the secret `exit12n-database-url`, mounted as `EXIT12N_DATABASE_URL`. Only `https://sphericalharmonics.org` may call it from a browser. Tales is off: `TALES_BASE_URL` is unset, so the API opens no rooms and the hotspot card has no description. Cloud Run's front end keeps paths ending in `z` for itself, so the health check is `/api/health`; `/healthz` answers only locally.

The client is the production build with base `/exit12n/` and the API's URL baked in, about 20 MB in 50 files with the web copies of the data. It is committed to the site repo's `exit12n/` folder, and only that folder: the checkout carries other uncommitted work. The Map Tiles key ships in the bundle, locked to referrers; publishing adds `https://sphericalharmonics.org/*` to its list once.

## Files

- `10-build-the-client.sh`: Build the bundle for `/exit12n/` against the live API, and check it fits GitHub Pages (no file over 100 MB, the folder under 60 MB).
- `20-deploy-the-api.sh`: Make the database, its user and the DSN secret when missing, stage the API's files with the Dockerfile, deploy the service from that source, print its URL and ask `/api/health`. Rerunning it redeploys and keeps the voter-id salt.
- `30-publish-the-site.sh`: Let the Map Tiles key answer the site, copy `dist/` into the site repo's `exit12n/`, commit only that folder and push.
- `40-smoke-the-live-site.mjs`: Open the live page headlessly, wait for the terrain and the structures, ask the page's API for its health from inside the page, and screenshot the ramp.

Also here: `Dockerfile` (the API's image: Python 3.12 slim, `requirements.txt` through uv, the numbered-module import hook, uvicorn trusting Cloud Run's forwarded client address); `.gcloudignore` (what never goes to Cloud Build); `requirements.in`, `requirements.txt` (the API's own dependencies, compiled with `uv pip compile` against `00-set-up/requirements.txt`).
