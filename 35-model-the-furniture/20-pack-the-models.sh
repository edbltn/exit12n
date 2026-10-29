#!/usr/bin/env bash
# Build every model with Blender (10-build-the-models.py) into a scratch folder, then pack each for the
# viewer with gltf-transform's meshopt (quantised, compressed; the viewer's loader has the decoder) into
# 40-vote-on-proposals/models, and list the sizes.
#   35-model-the-furniture/20-pack-the-models.sh [bench,cone]   # all models, or only these
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
out="$root/40-vote-on-proposals/models"
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
only=()
[[ $# -gt 0 ]] && only=(--only "$1")
blender -b --factory-startup --python "$here/10-build-the-models.py" -- --out "$build" "${only[@]+"${only[@]}"}" \
  | grep '^MODELS ' | sed 's/^MODELS //' > "$build/report.json"
for f in "$build"/*.glb; do
  npx --yes @gltf-transform/cli@4.5.1 meshopt "$f" "$out/$(basename "$f")" > /dev/null
done
python3 -I - "$build/report.json" "$out" <<'EOF'
import json, os, sys
rows = json.load(open(sys.argv[1]))
total = 0
for r in rows:
    kb = os.path.getsize(os.path.join(sys.argv[2], r["name"] + ".glb")) / 1024
    total += kb
    print(f'{r["name"]:14} {kb:5.1f} KB {r["triangles"]:5} triangles  {r["size_m"][0]:.2f} x {r["size_m"][1]:.2f} x {r["size_m"][2]:.2f} m (x, y up, z)')
print(f"{'in all':14} {total:5.1f} KB")
EOF
