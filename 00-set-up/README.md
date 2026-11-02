Set up keys and dependencies and start the whole app with one command, so anyone can run it locally.

## Steps

1. `cp 00-set-up/.env.example .env` (no key is needed any more: the Google 3D layer was removed on 2026-10-24; `keys.md` keeps the history).
2. `npm install` (frontend) and `uv venv && uv pip install -r 00-set-up/requirements.txt` (backend + data tools).
3. `./00-set-up/00-start-everything.sh` starts the Python API (:5112), the local fake Tales room (:5151) and the Vite dev server (:5173) together and prints the URL.

Checks: `npm test` (vitest, all steps), `.venv/bin/python -m pytest` (the Python steps), `npx tsc --noEmit`, and the headless runs in `check-it-works/` against a running `00-start-everything.sh`; `npm run check:build` builds the production bundle and runs those against it.

A production build: `VITE_BASE_PATH=/exit12n/ VITE_API_URL=https://<api host>/api npm run build` writes `dist/` with the web copies of the data (it needs `10-fetch-the-ground/data/` and `15-scan-the-structures/data/` packed: `00-fetch-the-ground.py --pack-only` and `00-scan-the-structures.py --pack-only` make the web copies from existing data without downloading). The API runs anywhere uvicorn does; set `EXIT12N_DATABASE_URL` for Postgres and `EXIT12N_ALLOWED_ORIGINS` for the site that calls it (see `.env.example`).

The public prototype is https://sphericalharmonics.org/exit12n/, deployed by `70-deploy-the-prototype/`: `20-deploy-the-api.sh` puts the API on Cloud Run with its rows in Postgres, `10-build-the-client.sh` builds against it, `30-publish-the-site.sh` commits the bundle to the site's GitHub Pages repo, and `40-smoke-the-live-site.mjs` checks the live page. Merging into `main` runs the same scripts in GitHub Actions (`.github/workflows/deploy.yml`) and deploys production; a manual run of that workflow deploys staging (https://sphericalharmonics.org/exit12n-staging/) from any branch, and every pull request is checked by `.github/workflows/check.yml` (see `70-deploy-the-prototype/README.md`). Leaving `TALES_BASE_URL` unset turns the describe step off, as in production; the start script sets it to the local fake room.

The data in `10-fetch-the-ground/data/` is built once by `./00-set-up/00-start-everything.sh` when missing (about five minutes: the study areas, three DEMs, three orthos, trees, buildings, OpenStreetMap). Delete the folder to rebuild it after changing the study-area variables in `.env`; an `.env` copied before the three areas still says `EXIT12N_CONTEXT_HALF_M=1500`, which is too small for the neighbourhood, so set it to 3500.

## Files

- `00-start-everything.sh`: Start the API, the local fake Tales room and the Vite dev server together, fetching the ground on the first run (`10-fetch-the-ground/00-fetch-the-ground.py`); installs the numbered-module import hook into the venv.
- `05-find-numbered-modules.py`: The import hook (from the name-by-purpose skill): `import serve_the_votes` finds `NN-serve-the-votes.py`; run it to refresh the `.python-names/` editor symlinks.

Also here: `.env.example` (template for the root `.env`); `requirements.in`, `requirements.txt` (Python dependencies, compiled with `uv pip compile`); `keys.md` (how the Google Map Tiles key and project were set up); `07-check-the-tree.py`, the purpose-tree check (`python3 -I 00-set-up/07-check-the-tree.py . --strict`): a vendored copy of the resync-story skill's `check_tree.py`, pinned at its VERSION, so the Actions and a laptop run the same check (`.purpose-tree.json` keeps it out of its own scan, since its examples look like paths).
