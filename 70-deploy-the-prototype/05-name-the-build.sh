#!/usr/bin/env bash
# Name the build of the commit that is checked out: its commit time (UTC) and short hash, e.g. 20261116T143210Z-abc1234,
# with -dirty when files differ from it. The same commit always gets the same name, names sort by time, and the page
# (VITE_BUILD_ID, shown in the More menu) and the API (EXIT12N_BUILD, in /api/health) both carry it into every voice
# record. EXIT12N_BUILD_ID overrides it.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "${EXIT12N_BUILD_ID:-}" ]; then echo "$EXIT12N_BUILD_ID"; exit 0; fi
id="$(TZ=UTC git -C "$ROOT" log -1 --date=format-local:%Y%m%dT%H%M%SZ --format=%cd)-$(git -C "$ROOT" rev-parse --short=7 HEAD)"
[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ] || id="$id-dirty"
echo "$id"
