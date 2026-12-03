Shield the votes API from a flood: a Cloudflare Worker in front of Cloud Run that limits each address and adds the secret the API's origin lock asks for, so the public run.app address stops answering anyone else.

## Why and what it does

The API is public on Cloud Run (at most 3 instances, 80 requests each), and its rows live in the Postgres instance City Edit shares. Without a shield one address can write as fast as the API answers (1,200 new drawings in 1.2 s on a laptop, every one kept) and every open page then re-reads the whole list. The shield has three layers, each of which works without the next:

1. The API's own limits (`40-vote-on-proposals/49-hold-back-a-flood.py`): per address and across everyone, per instance, always on (this machine is exempt). They need no Cloudflare.
2. The Worker (`10-pass-on-the-request.ts`, config `wrangler.jsonc`): every request but a CORS preflight from one address counted against 600 per 10 s, and writes against 120 per 10 s (three times what 100 pages behind one venue address sent on staging), at Cloudflare's edge, before anything reaches Cloud Run; the rest forwarded with `X-Exit12n-Origin` (the secret) and `X-Exit12n-Client-Ip`. The origin's reply, CORS headers and a live socket's upgrade included, comes back unchanged.
3. The origin lock (same Python file): with `EXIT12N_ORIGIN_SECRET` mounted, the API answers only requests carrying the secret, `/api/health` excepted, so the Worker cannot be gone round.

Both edge limits use canonical IPv4 addresses (including IPv4-mapped IPv6) or IPv6 /64 networks. The original Cloudflare client address is forwarded to the API unchanged. Missing or invalid addresses share an unknown bucket; forwarded-for and caller-supplied origin headers do not choose the key. Production permits error responses to be read by both exit12n.org and sphericalharmonics.org.

The Worker counts per Cloudflare location and eventually consistently (Cloudflare's words), so it is a brake, not an exact count; the API's limits sit behind it. Workers Free allows 100,000 requests a day, and one busy workshop can come close to that on its own (see `shield-plan.md` in the shepherd's state folder), so on the free plan this Worker is the fallback path and the zone (Cloudflare's proxy on `api.sphericalharmonics.org`) the recommended one; on Workers Paid it is fine as it is.

## Try it locally

`node 70-deploy-the-prototype/50-shield-the-api/20-try-it-locally.mjs --wrangler <path to wrangler>` (Node 22) starts the locked API, today's API and an API with only its own limits on ports 8321, 8323 and 8324, and the Worker under `wrangler dev` (workerd, with the rate-limit bindings simulated) on 8322, then checks the lock, the CORS headers, a live socket and one burst. It needs no login and deploys nothing. On 2026-11-10: a burst of 1,200 new drawings from one address, 40 at a time, through the Worker let 120 in and shed 1,080 at about 1,200 a second; the API's own limits let 300 in; today's API wrote all 1,200; the locked API refused all 1,200 direct calls in 0.1 s. A read burst in a fresh period: 600 through, 600 shed.

## Deploy (Eric's steps; nothing here has been deployed)

Order matters: the client must call the Worker before the API refuses direct calls. Each step is undone by the line after it.

1. A Cloudflare credential that can deploy Workers: `npx wrangler login` (an OAuth consent in the browser for the account that already runs Workers AI). Undo: `npx wrangler logout`.
2. The origin secret: `70-deploy-the-prototype/20-deploy-the-api.sh --env staging --provision-only` makes `exit12n-staging-origin-secret` and lets the runtime read it (the same for production). Undo: `gcloud secrets delete exit12n-staging-origin-secret`.
3. The Worker, from this folder: `gcloud secrets versions access latest --secret exit12n-staging-origin-secret | npx wrangler secret put ORIGIN_SECRET --env staging`, then `npx wrangler deploy --env staging`. It prints the `workers.dev` address. The API ignores the header until it is locked, so nothing changes yet. Undo: `npx wrangler delete --env staging`.
4. The client against the Worker: `gh variable set EXIT12N_SHIELD_URL_STAGING -R edbltn/exit12n --body https://exit12n-api-shield-staging.<subdomain>.workers.dev`, then deploy staging. That deploy also mounts the secret with the lock off, so the API recognises the Worker and counts the addresses it forwards but still refuses nobody, and it checks that `/api/health` through the Worker says `"proxied": true`. Undo: `gh variable delete EXIT12N_SHIELD_URL_STAGING` and deploy again.
5. Once pages opened before step 4 have reloaded (a day): `gh variable set EXIT12N_ORIGIN_LOCK_STAGING --body on` and deploy. The deploy locks only if the Worker already carries the running API's secret, and if the check fails after the deploy it sends the traffic back to the revision before. Check: `curl -s -o /dev/null -w '%{http_code}' <run.app>/api/submissions` answers 403, `<run.app>/api/health` 200, and the page votes. Undo: `gh variable set EXIT12N_ORIGIN_LOCK_STAGING --body off` and deploy (about 5 minutes).

The same with `_PRODUCTION`, `--env production` and `exit12n-origin-secret`. If the Worker is ever down or out of its daily requests while the lock is on, step 5's undo brings the votes back without it.

## Files

- `10-pass-on-the-request.ts`: The Worker: answer only `/api/…`, limit each address (every request, and writes), forward to the origin with the secret and the client's address, return the origin's reply as it is (test beside it, with the origin and the bindings faked).
- `20-try-it-locally.mjs`: Run the locked API, today's API and the Worker under `wrangler dev` on this machine, check the lock, CORS, a live socket and one burst, and write the figures to `shield-local.json`.

Also here: `wrangler.jsonc` (the Worker's name, origin per environment and its two rate-limit bindings).

Production endpoint (X-03): `production-endpoint.json` is the shared public URL used by the map builder, front-page builder and root-site publisher. Production API deploys default to this shield with the origin lock on; an explicit `EXIT12N_ORIGIN_LOCK=off EXIT12N_SHIELD_URL=''` disables both for emergency rollback. Repository variables EXIT12N_SHIELD_URL_PRODUCTION and EXIT12N_ORIGIN_LOCK_PRODUCTION keep Actions aligned. Verify `/api/health` through the Worker reports `proxied:true` before enabling the lock. Use a descriptive User-Agent such as `exit12n-deploy/1.0` for automated workers.dev checks (Cloudflare Browser Integrity Check rejects default urllib signatures).

Cloud Run ingress must remain `all` for this public Worker-to-run.app path: `internal` and `internal-and-cloud-load-balancing` do not admit an external Worker. The application secret lock rejects direct API requests before route/database work. A network-only perimeter would require a separate compatible load-balancer or authenticated-origin architecture. This rollout adds no zone routes and changes no DNS or proxy setting, including sphericalharmonics.org.

OAuth deliberately retains its already registered origin: only exact GET `/api/auth/login` and `/api/auth/callback` navigations redirect from the Worker to Cloud Run, where the same signed ticket/transaction cookie, state and PKCE checks still apply. Those two GET paths and health checks are the only origin-lock exceptions. Start, redemption, logout, fake sign-in, data and WebSocket paths require the shield secret. The default callback remains the Cloud Run service URL, so changing the API base does not require an Auth0 allowlist change. No Auth0 account setting changes are made.
