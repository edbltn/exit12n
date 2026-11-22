#!/usr/bin/env bash
# Build an Exit 12N-only root export and redirect-page artifact, without publishing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ "$#" -eq 1 ] || { echo "usage: $0 OUTPUT_DIRECTORY (must not exist)" >&2; exit 2; }
OUT="$1"
[ ! -e "$OUT" ] || { echo "Output already exists: $OUT" >&2; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
cd "$ROOT"
export EXIT12N_DOMAIN_EXPORT=1 EXIT12N_BASE_PATH=/ EXIT12N_API_URL=https://exit12n-api-katze52zaq-uc.a.run.app/api
bash 70-deploy-the-prototype/10-build-the-client.sh --env production
mkdir "$OUT/site"
cp -R dist/. "$OUT/site/"
# The coordinator can publish this untouched copy beneath /exit12n/legacy/
# before the old path redirects, providing a route back if transfer is blocked.
mkdir "$OUT/legacy"
cp -R dist/. "$OUT/legacy/"
./node_modules/.bin/esbuild 00-set-up/45-domain-handoff.ts --bundle --platform=node --format=esm --outfile="$OUT/handoff-module.mjs" >/dev/null
node --input-type=module - "$OUT" <<'NODE'
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const dir=process.argv[2], m=await import(pathToFileURL(`${dir}/handoff-module.mjs`).href);
await writeFile(`${dir}/old-path-redirect.html`,m.redirectPage());
NODE
rm "$OUT/handoff-module.mjs"
printf 'Exported root site and old-path redirect into %s\n' "$OUT"
