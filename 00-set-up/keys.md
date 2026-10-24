# Keys and accounts

## Google Map Tiles API (photorealistic 3D tiles): no longer used

The Google 3D layer was removed on 2026-10-24 (Eric: Trees, Buildings and Bridges only). The key can be deleted in the console; the notes below are history.

Set up on 2026-10-19 with the gcloud CLI (account `eric@sphericalharmonics.org`):

- Project `exit12n-dev` (number 552933657494), billing linked to the existing "Spherical Harmonics" billing account. No new payment method was added.
- APIs enabled: `tile.googleapis.com` (Map Tiles), `apikeys.googleapis.com`.
- One browser key, display name "exit12n localhost Map Tiles", restricted to the Map Tiles API and to referrers `http://localhost:*/*`, `http://127.0.0.1:*/*`.
- Daily quota caps set through the Service Usage API, so a runaway dev loop cannot leave the free tier: 3D root tileset requests 30/day (the charged SKU), 3D renderer requests 20,000/day, 2D tiles 2,000/day, Street View tiles 100/day.
- The key lives only in `../.env` as `GOOGLE_MAP_TILES_API_KEY` (gitignored, mode 600). Rotate or delete it with `gcloud services api-keys list --project=exit12n-dev`.

Google AI Pro does not cover Maps Platform; Map Tiles bills per root-tileset request with a monthly free allowance (see `../20-show-the-ground/README.md` for the policy notes).

## Data sources (no key)

- USGS 3DEP 1 m DEM: `elevation.nationalmap.gov` ImageServer `exportImage`.
- NYS ITS statewide leaf-off orthoimagery WMS: `orthos.its.ny.gov`.
