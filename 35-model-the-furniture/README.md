Build the street furniture the proposals stand on the map as, in Blender from a script, so every model is a clean low-poly glTF that can be rebuilt and changed by editing numbers rather than by hand.

## How the models are made

`10-build-the-models.py` runs in Blender's background mode (Blender 5.2, `brew install --cask blender`) and builds one model per function from boxes, cylinders, bars, extruded profiles and a few lumpy spheres for plants: bench, café seating set (a round table and two bistro chairs), food truck (a box truck with a service hatch, a counter and a striped awning), planter, street lamp (single arm), bus shelter (a glass box with a bench), bike rack (three inverted U's), bike-share dock (a kiosk, seven docks, five bikes), ping-pong table, quarter pipe, skate ledge, grind rail, playground set (a slide tower and a two-seat swing), picnic table, market stall, litter bin, bollard, parasol, cone, barricade and traffic signal. Each is built in metres at its real size, moved so its footprint's centre is the origin and it stands on the ground, and written Y up with one material whose colours are flat per face, a vertex colour attribute from a muted architect's-model palette (timber, charcoal, pale concrete, sage, one terracotta accent; no textures). The side people use (the truck's hatch, the shelter's opening, the signal's lamps) faces north, toward the map's default camera and the preset pictures.

`20-pack-the-models.sh` runs the build into a scratch folder, packs each file with gltf-transform's meshopt (quantised and compressed; the viewer's loader has the decoder) into `../40-vote-on-proposals/models/`, and lists sizes and triangles. On 2026-10-28: 21 models, 101 KB in all, the largest the bike dock at 18 KB and 1,356 triangles; most are 3 to 6 KB and under 350 triangles. `../40-vote-on-proposals/15-model-each-proposal.test.ts` checks every file: one material, vertex colours, no textures, under 40 KB, standing on its centre at the size `MODELS` records.

Poly Haven (CC0) was searched first; its street props are textured photo scans of 10,000 to 80,000 triangles (a metal bin, concrete road barriers), which would lose their look when decimated to this budget and stripped of textures, so nothing was taken from it.

Rebuild all, or a few: `35-model-the-furniture/20-pack-the-models.sh [bench,cone]`.

## Files

- `10-build-the-models.py`: Build every model with Blender's Python (one function each, the palette at the top) and write each as a glTF; run as `blender -b --factory-startup --python 10-build-the-models.py -- --out DIR [--only a,b]`.
- `20-pack-the-models.sh`: Build into a scratch folder, pack each model with meshopt into `40-vote-on-proposals/models`, and list the sizes.
