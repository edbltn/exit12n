Edit the street in 3D: place proposals and draw surface-following paths on a leaf-off model of the Exit 12N area, and vote on them.

# exit12n

A 3D, street-level sibling of [City Edit](https://cityedit.org): one level more granular than a block, in City Edit's look. It is about the Henry Hudson Parkway exit 12N easement: the off-ramp to W 125th St and the on-ramp back, about 850 m of ramp along Riverside Park in Manhattan (origin 40.81765, -73.961037). Three study areas frame it. The easement, the land a closed off-ramp would return to the public (the ramp's own roadbed and a 3 m margin, about 11,000 m²; the on-ramp back is open and not in it), shows in full colour, edged by one crisp cyan line. The neighbourhood around it, Riverside Park north of W 96th St, Morningside Heights, Manhattanville-West Harlem and the Hudson out to the New Jersey line, is the game board, slightly greyed. People draw and vote on both. Beyond the board nothing is drawn: it ends at its outline with a slate skirt, like a model on a table.

Run it with one command (see `00-set-up/`), open the printed `http://localhost:<port>/`, and you get: the board, its streets drawn as a city builder draws them (asphalt with lane lines, zebras and stop bars, sidewalks on a curb, medians, footways, lawns, the river) over leaf-off terrain textured as grass and leaf litter with the ortho as a desktop detail (phones keep only the tiled textures), the measured trees (City Edit's models up close), buildings, bridges and piers raised on it under a soft sun (each a toggle) one menu at a time: a toolbar to place proposals from a preset menu (each a low-poly object fixed to the map, shaped in a popup: circle or square, radius, turn) and to draw paths by pressing and dragging over the terrain's shortest way, reshaped by dragging; proposal types with sensible defaults, notes, up/down votes from the moment a drawing exists, a hover card of every proposal grouped there, a heatmap of where people agree, in the colours of what they placed, with every cluster outlined and labelled, a contested-first sort, GeoJSON export, and a Tales room per hotspot.
Run it with one command (see `00-set-up/`), open the printed `http://localhost:<port>/`, and you get: the board, its streets drawn as a city builder draws them (asphalt with lane lines, zebras and stop bars, sidewalks on a curb, medians, footways, lawns, the river) over leaf-off terrain textured as grass and leaf litter with the ortho as a detail, the measured trees (City Edit's models up close), buildings, bridges and piers raised on it under a soft sun (each a toggle) one menu at a time: a toolbar to place proposals from a preset menu (each a low-poly object fixed to the map, shaped in a popup: circle or square, radius, turn) and to draw paths by pressing and dragging over the terrain's shortest way, reshaped by dragging; proposal types with sensible defaults, notes, up/down votes from the moment a drawing exists, a contested-first sort and a GeoJSON export.

## How it works

Each numbered folder is one step of the story, in order. The first line of each folder's `README.md` says what the step is for.

### 00-set-up
Install dependencies, put the Map Tiles API key in `.env`, and start the frontend and the backend with one command.

### 10-fetch-the-ground
Define the three study areas (the easement, the neighbourhood, nothing beyond), download the 1 m DEM and leaf-off orthoimagery around the easement, a 2 m grid over the neighbourhood and an 8 m context, and the neighbourhood's trees, building heights, bridges, park features and streets (the planimetrics' roadbed, sidewalks and medians, and OpenStreetMap's centrelines, crossings, signals and paths).

### 15-scan-the-structures
Scan what stands on the ground from measured data: trees from the 2021 LiDAR canopy, buildings from the city's LOD2 model, and bridge decks, elevated stations, piers and seawalls from the planimetrics; paint the ground's surface classes (asphalt, concrete, grass, leaf litter, water) from the planimetrics, the site's features and the LiDAR's classes; and lay the streets as crisp draped meshes with curbs and NYC's markings.

### 20-show-the-ground
Render the neighbourhood as a game board in three.js, cut at its outline with a skirt, its streets laid as vector surfaces and the rest textured with the leaf-off imagery as a detail, shaded by study area (full colour in the easement, greyed beyond), raise the scanned trees (City Edit's models up close), buildings, bridges and piers under a soft sun that casts the proposals' shadows, the streets' and places' names laid on the ground; a toolbar and one menu at a time.

### 30-draw-proposals
Place proposals from a preset menu and draw paths in the easement or the neighbourhood by pressing and dragging, each path the shortest way over the surface; stand each on the map as a low-poly object and mark it with a pin that carries its type's icon at every zoom; shape a place in its popup (circle or square, radius, turn, a name for create-your-own) or by hand: drag the object itself, or its pin, to move it (a drag on empty ground, or on someone else's, pans the map) and use its bounding box's corners and edges to resize and its stem to turn; bend or extend a path by dragging its handles, and set its type and width; every drawing is saved as soon as it exists.

### 35-model-the-furniture
Build the street furniture the proposals stand on the map as (benches, a food truck, a bus shelter, bike racks, a skate park's ramps, a playground, signals and the rest) as clean low-poly glTFs in Blender from a script, in metres and the muted palette, packed small for the viewer.

### 40-vote-on-proposals
Give each drawing a proposal type (City Edit's NYC list and the meeting's own presets, with per-type defaults) and its object on the map (step 35's models or a parametric shape), persist submissions, and up/down-vote them.

### 45-choose-the-top-map
Choose the top map: of the proposals competing for the same ground (removals too; a path and an object never compete with each other), show the most voted set that fits together, no two colliding, phase by phase (a phase is each person's next placement), counting linked votes when another member wins. Tied proposals that all overlap are searched: each is tried and the map showing the most votes wins (then more proposals, then the earlier), linked votes cascading as members win; zero-cast linked proposals remain eligible and selected counts include their linked support. The same turn and data give every visitor the same map.

### 50-find-proposal-areas
Stamp every drawing's footprint on one grid, carve each patch of overlapping drawings into clusters by its most voted types, rank the clusters fairly and give each an outline, so the suggestions can offer another part of the map that holds proposals; nothing of it is drawn.

### 55-show-the-proposals
Choose what the map shows: the Mine and Others' switches, the list of every proposal with an eye that hides one for this viewer, the colour key and the GeoJSON download.

### 65-speak-to-the-map
Let a visitor tap a microphone and say what the map should do (go to a proposal or place, open the top proposals, vote, hide the trees or buildings, add a proposal here, go back), decided by the shared, cheap decision endpoint, with one tap to confirm anything that writes.

### 70-deploy-the-prototype
Put the prototype on the web for the workshop: the votes API on Cloud Run with its rows in Postgres, the client at https://sphericalharmonics.org/exit12n/, and a smoke check of the live page.

### 80-introduce-the-site
Say in plain words, at exit12n.org's front page, what Exit 12N is and who made it possible, link the map (under /map/), the results and the final map, and send every address the app used to answer at the root to the same query and hash under /map/.

## Fixing a line the voice got wrong

`FIX-VOICE.md` is the loop for "voice input didn't work for this": read what the phone heard (the voice log), reproduce the line as a failing test, fix it, ship it to the Riverside page by the fast lane (`70-deploy-the-prototype/80-ship-a-fix.sh --env riverside`, about a minute to a phone that has the page open), confirm it in the log, open the pull request.

## Checks

`check-it-works/` holds the headless checks that drive the running app (screenshots, drawing, voting, the panel and the bar): outside the story, but proving each step of it. `05-serve-the-build.mjs` runs them against the production bundle served as a static host would, and measures the first paint: 6.79 MB on 2026-10-24 as a game board (11.05 MB after the redesign of 2026-10-23), the ground first and the structures, streets and models after it (11.52 MB). Unit tests sit beside the code they check.

## How the pieces talk

Production Exit 12N data is packed without changing its values: `25-pack-height-differences.ts` compresses height differences, `26-pack-json-data.ts` adds gzip JSON copies, and `27-pack-street-buffers.ts` groups matching street bytes before gzip. The loader inflates those copies before parsing them.

A published page starts with `03-load-the-build.ts`, written into `index.html`: it finds out which build is live (the fast lane's signed pointer where an environment has one, else `build.json` beside the page, else the build the page was published with) and loads it under its integrity; the dev server loads the entry directly.

The entry, `05-start-the-app.ts`, makes one `App` (`20-show-the-ground/05-keep-the-app-state.ts`) with typed state and typed events, and hands it to each step in story order: the drawing step announces that the submissions, the selection or the drawing under the pointer changed, the views step listens and tells the drawing step how strongly to paint each drawing; the chrome says which one menu is open, and the rail and the shape popup step aside while one is. Every caught error goes through the app to the status line in the chrome. Every data file is checked against a pydantic model when Python writes it and a zod schema when the viewer reads it. The votes API keeps its rows behind one storage interface: SQLite locally, Postgres when `EXIT12N_DATABASE_URL` is set. `npm run build` (with `VITE_BASE_PATH` and `VITE_API_URL`) makes a static bundle with the web copies of the data next to it.

A reload takes nothing (Eric, 11/21). The page reloads by itself for a new build, and Vite reloads it on a file change; either way `20-show-the-ground/06-keep-the-session.ts` has written down, in this tab's session storage under one format number, the camera, how the hands were (grab or pointer, the armed Add type), the nearby proposal's offer, the undo and redo stacks (`30-draw-proposals/46-keep-the-actions-through-a-reload.ts`, each entry rebuilt from a plain recipe by the drawing tool) and the panel's trail (`61-keep-the-panel.ts`, beside the browser's own history), and puts them back as the page starts. A value of another format or one that is damaged is dropped without a word. The self-reload itself waits while anything is in progress and happens at most once a minute (`16-take-a-new-build.ts`).

## Contributing

Issues and pull requests are welcome at [github.com/edbltn/exit12n](https://github.com/edbltn/exit12n/issues).

Start with the tree: every numbered folder is one step of the story under "How it works", and its `README.md` says what each file does. Tests sit beside the code they check. `00-set-up/README.md` gets the app running on your machine; no key is needed.

```bash
npm test                         # the viewer's steps
.venv/bin/python -m pytest       # the Python steps
npx tsc --noEmit                 # types
python3 -I 00-set-up/07-check-the-tree.py . --strict   # folders, README and imports agree
```

If you add, move or rename a step, update its `README.md` and this one in the same change; the last command checks that they agree.

## Conventions

This tree follows the "purpose tree" convention (every folder is a goal in plain words; numbered folders tell the story in order). Code files are numbered, verb-first actions in story order within their folder (`00-` is the folder's front door; tests sit beside their subject). Tool-pinned files stay at the root: `package.json`, `tsconfig.json`, `vite.config.ts`, `pyproject.toml`, `conftest.py` (pytest's root hooks: the import hook and a throwaway Postgres), `index.html`, `.env`, `.gitignore`; the app's entry is `05-start-the-app.ts`, referenced from `index.html` (05, not 00, so it does not share a number with `00-set-up`). Python files are numbered too, and both pipelines share one geometry module (`10-fetch-the-ground/10-measure-in-local-metres.py`); an import hook installed in the venv (`00-set-up/05-find-numbered-modules.py`, via a `.pth` written by `00-set-up/10-install-the-hook.sh`, and run by the root `conftest.py` for pytest) resolves `import serve_the_votes` to `40-vote-on-proposals/50-serve-the-votes.py`, and `.python-names/` holds symlinks for editors (`pyrightconfig.json`). Borrowed files keep their source names (`.purpose-tree.json`). Numbered folders are reached from TypeScript through path aliases (`@show-the-ground/*` and so on; see `tsconfig.json`) and from Python through `pythonpath` entries in `pyproject.toml`.

Code, icons and the look borrowed from City Edit, and the CC0 textures (ambientCG), are listed in `BORROWED.md`; the proposals' models are built here (step 35).

## License

Exit 12N is free software, licensed under the
**[GNU Affero General Public License v3.0](LICENSE)**.

    Copyright (C) 2026 Exit 12N contributors

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.

The AGPL's network clause (section 13) applies: if you run a modified Exit 12N
as a public service, you must offer its users the corresponding source.

### Third-party data and dependencies

Streets, paths and places include data © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors, available under the
[Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/), a
separate license from this codebase, which continues to govern the OpenStreetMap
derivatives in `10-fetch-the-ground/data/` and the steps built on them. The ground, trees and buildings come from public
USGS, New York State and New York City data; `10-fetch-the-ground/README.md` names
each source. Code and models borrowed from [City Edit](https://github.com/edbltn/city-edit)
(also AGPL-3.0), the textures and the fonts are listed in `BORROWED.md`, with
their own licenses beside them. Bundled dependencies keep their own licenses.
