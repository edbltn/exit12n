Serve the published builds of the page from a private bucket: the small Cloud Run service (`exit12n-builds`) that the fast lane's loader reads its signed pointer and its files from.

It answers three things and nothing else: `GET /<env>/current.json` (the signed pointer to the live release, never cached), `GET /<env>/<build>/<path>` (one file of a published build, cached for ever) and `GET /health`. The page itself stays on the site; no HTML is served here.

A file is served only when the build's manifest carries a good signature of the release key, lists the path, and the bytes read from the bucket hash to what the manifest says. So someone who can write the bucket but does not hold the signing key can make this service answer 404, never different code. Only `https://sphericalharmonics.org` gets CORS, only GET and HEAD are taken, a query is never read, and nothing is logged beyond Cloud Run's own request log.

It runs as its own account (`exit12n-builds@`, which may only read the releases bucket), scales to zero, at most 2 instances of 512 MB, 10 s a request. Files are kept in memory after their first read. Publishing a fix never redeploys it: `20-deploy-the-service.sh` is run only when `10-serve-the-builds.mjs` changes.

## Files

- `10-serve-the-builds.mjs`: The request handler and the service around it: the pointer, a build's files checked against its signed manifest, CORS for the site alone (test beside it).
- `20-deploy-the-service.sh`: Deploy the service to Cloud Run with its account, its limits and its settings from `../fast-lane.json`, and ask `/health`.
- `Dockerfile`: Node 22 and the one file; nothing to install.
