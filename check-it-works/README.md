Check that the app works by driving it headlessly and keeping the evidence, so every milestone is verified by running the real thing rather than by passing unit tests alone.

Each script opens the dev server (or, with `--url`, any served copy) in headless Chromium (software WebGL), waits for the terrain (and, with `--google`, the Google tileset) to finish loading, and saves PNGs as evidence.

Unit tests live beside the code they check (`*.test.ts`, `*.test.py`); `npm test` and `.venv/bin/python -m pytest` run them from the root.

## Files

- `05-serve-the-build.mjs`: Build the production bundle (base `/exit12n/`, the API's own URL), serve it as a static host would (no compression), measure the first paint's bytes and time, and run the four checks below against it.
- `10-shoot-the-ground.mjs`: Screenshot the viewer headlessly (leaf-off or `--google`) once the structures stand, and compare viewer heights with the grid at known spots.
- `20-draw-and-vote.mjs`: Place a tree and a bench (moved and turned), each saved at once with its author's + (one vote), press out a surface path (saved on release), extend it from its end's "+", bend its body, move the bend; draw in the neighbourhood and get refused in New Jersey; reload and check persistence. The gestures go through the tools' API (`window.exit12n.tools`), the same state machine the pointer drives; then, with the real pointer, a waypoint's hollow circle on hover, a bend dragged out and clicked away, a path's start dragged 10 m (Ends), the bench's selection box, wheel, ctrl-wheel and touch pinch (Selection box, Touch pinch), and a second browser's drag of the bench making a fork with its own vote while the original stays (Votes). It deletes the drawings it made.
- `30-find-hotspots.mjs`: Seed clustered places and pressed-out paths (each confirmed with its +) and votes from several voters; check ranking, shapes and summary; shoot top-down on both layers.
- `40-describe-in-tales.mjs`: Open a hotspot's room in the fake Tales, finish it, and check the description comes back.
- `50-time-the-routing.test.ts`: Time the routing on the real grid and check paths beat their chords (vitest; skipped without data).
- `60-simulate-the-neighbours.py`: Run a few named agents that carry a proposal round a circle on the live channel, so one browser can watch other people's ghosts (presence only, nothing saved).
