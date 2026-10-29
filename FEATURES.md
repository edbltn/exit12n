# Exit 12N: every feature Eric asked for, with how to verify it

A living checklist. Each line: what was asked (and when), its state, and how to check it by hand or by script.
States: done = built and verified; live = also on https://sphericalharmonics.org/exit12n/; in progress = a pane is on it;
open = not started or waiting on a decision. Scripts live in check-it-works/ (`node check-it-works/<n>.mjs`, headless).
The lead keeps this file; PLAN.md holds the reasoning and the phases.

## Study areas
- Three areas (10/23): the easement highlighted and editable; the neighbourhood (Riverside Park from 96th St, Grant's
  Tomb, Sakura Park, both Columbia campuses, the blocks between, the Hudson to the state line) greyed but editable;
  nothing beyond. done, live. Verify: `?view=overview`; the greyed wedge ends at the board edge; `window.exit12n.region.tierAt(x,y)`
  gives 0 on the ramp, 1 at Grant's Tomb, 2 in New Jersey; the Study areas line of check 20.
- The highlighted area is only the land that comes back to the public (10/24), then widened to the wedge between the
  Henry Hudson Parkway, Riverside Drive, W 125th St and the Riverside Park pollinator meadow (10/24 evening). done
  (local), live pending the next publish. Verify: `?view=ramp`; the cyan line runs along the parkway edge, Riverside
  Drive's edge, 125th and around the meadow; 10-fetch-the-ground/easement.geojson kind "editable" (111,231 m²).
- The easement research (10/24): what Exit 12N is, who closed it and why, who owns the land, the exact footprint.
  done. Verify: 10-fetch-the-ground/easement.md with sources.
- Crisp easement line, no dotted lines (10/24): a 2 px solid cyan line, 12 % wash outside, no dashes anywhere. done, live.
- The map ends at the neighbourhood with a skirt and rim; nothing beyond renders (10/24). done, live. Verify: `?view=overview`.

## Terrain, surfaces and look
- Winter imagery graded green where there is lawn, trees still visible (10/19). done; the grading is always on since 10/28 (the Summer grass setting is gone).
- Streets, sidewalks with curbs, medians, footways, lawns and the river as crisp vector surfaces with lane dashes,
  double yellows, crosswalks, stop bars; aerial photo only a faint detail (10/24). done, live. Verify: `?view=ramp&distance=50`
  at Broadway and 120th: crosswalk stripes, curbs.
- Courts (tennis blue, basketball warm), pitches, playgrounds, plazas and visible park paths as surface colours; the Tennis court and Basketball court presets use the same colours (10/24 evening). done. Verify: `?view=park`; the Clay Tennis courts at 96th are blue; Place → Tennis court matches.
- Peppier, brighter colours: warmer sun, brighter sky, livelier grass, lighter asphalt, neighbourhood greyed 30 % (10/24 evening). done. Verify: shots v11-colours-before/after.png.
- Google 3D layer: added 10/19 as a backdrop; removed on Eric's ask (10/24 evening). done. Verify: no Google entry in Layers; `?google=1` does nothing; no Map Tiles key needed.
- An architect's-render palette (10/28): a pale sky, a warm sun 35° up with soft grey shadows, warm mid-grey asphalt, pale
  concrete, muted lawns, a pale blue-grey river, the buildings a pale massing model darker toward the ground, trees toward
  sage, the neighbourhood desaturated 35 % and lifted; every colour and the light in 20-show-the-ground/38-choose-the-palette.ts.
  done (local). Verify: shots v12-look-before/after-{default,ramp,50m}.png; `npx vitest run 20-show-the-ground/38-choose-the-palette.test.ts`.

## Trees, buildings, bridges
- Togglable 3D structures (10/19): trees, buildings, bridges. done, live. Verify: the Layers popover (Trees, Buildings, Bridges).
- Measured, not guessed (10/23): 26,036 LiDAR crowns, 5,906 LOD2 roofs, surveyed deck heights, piers. done, live.
  Verify: 15-scan-the-structures/data/scan.json counts; the viaduct deck 12 to 24 m above 12th Ave.
- City Edit's tree models, random variant and orientation, not dead trees (10/24); trunks fixed (10/24). done, live.
- Lower fidelity in the distance, none past a radius (10/24 evening): full models < 100 m, medium < 300 m, crowns to
  1.2 km, nothing beyond. done. Verify: `?view=overview` shows no trees past 1.2 km; `?stats=1` triangle count.
- Layers plate only Trees, Buildings, Bridges (10/24 evening; the Summer grass setting was removed 10/28). done. Verify: the Layers popover.
- The Add tree preset's picture and object match the map's trees: City Edit's tree5 model (10/24 evening). done.

## Camera
- Sims-style zoom-dependent pitch, performant (10/24): log zoom, pitch curve, zoom about the cursor, damping, render
  on demand, tiled terrain LOD, resolution scaling. done, live. Verify: scroll in; the view tilts; `?stats=1` shows 0 fps idle.
- Tilt starts earlier (10/24): 45° by 250 m, 30° by 120 m. done, live.
- Rotation discoverable (10/24): tip plate on load, "?" in the toolbar, double-click-and-hold rotates. done, live.

## Placing proposals
- Proposals as 3D objects fixed to the map, no 2D pins; preset menu with "create your own" (10/23 notes). done, live.
- One menu at a time; the shape popup docked at the right so the radius slider holds still (10/24). done, live.
- Ghost preview follows the cursor before placing, hovering 0.3 m with a shadow; R turns it (10/24). done, live.
- Little icons for every preset, rendered from the objects (10/24). done, live.
- Better proposal models (10/28, "the models you made are a bit clunky"): 21 clean low-poly glTFs built in Blender from
  a script (35-model-the-furniture), in metres, one material with flat muted colours: bench, café set, food truck with
  hatch and awning, planter, single-arm lamp, glass bus shelter, three-U bike rack, bike-share dock, ping-pong table,
  quarter pipe, ledge, rail, playground set, picnic table, market stall, bin, bollard, parasol, cone, barricade, signal;
  2.5 to 18 KB each, 101 KB in all; the Kenney files are gone; the preset pictures re-render (cache key v3). done (local).
  Verify: `npx vitest run 40-vote-on-proposals/15-model-each-proposal.test.ts`; shot v12-models.png (every model at
  25 m); rebuild with `35-model-the-furniture/20-pack-the-models.sh`.
- Nothing shows without a vote: + places it; zero-vote drawings hidden from map and finder (10/24). done, live.
  Verify: place without +, press Escape: nothing saved (check 20 asserts it).
- Placing saves at once with your own + vote; your own drawings are always yours to edit, votes or not; editing
  someone else's drawing forks a copy owned by you with your vote, the original untouched; selecting another's
  drawing without editing shows + / − (10/28; replaces the 10/24 lock rule). done. Verify: check 20's Votes line;
  schema change 80 (forked_from); drag another voter's bench: a second bench appears as yours.
- Hover shows every overlapping proposal (10/23 notes). done, live (superseded by cluster hover below).
- One hierarchical Add menu instead of the Place and Draw path menus (10/28): Add ▾ of fixed width (armed name cut with an
  ellipsis) drops a plate under it; Objects / Paths › families with their swatch › types with their pictures, revealed
  on hover (a tap on a phone), search flattens it, arrows/Right/Left/Enter/Escape, the last group reopens. done (local).
  Verify: shots v12-menu.png (Objects › Greening), v12-menu-390.png; `npx vitest run 30-draw-proposals/59-group-the-presets.test.ts`.
- One panel per selected drawing instead of the popup and the card (10/28): type switcher (the same tree), shape or a
  path's width, the note, "Your proposal · N people" with Delete or the Cast buttons; no "Fixed", no "+ Place it" (placing
  saves with the author's vote), size and angle on the selection box. done (local). Verify: shot v12-panel.png.

- CAD-style selection instead of knobs (10/28): a footprint box with four corner handles that scale and a stem
  handle that rotates in 5° steps (15° with Shift) with readouts; during placement or selection a two-finger
  scroll rotates and a pinch (ctrl-wheel or touch) resizes while over the object; the camera keeps its gestures
  elsewhere. done. Verify: check 20's Selection box and Touch pinch lines; shots v12-selection-box.png, v12-pinch.png.

## Paths
- Press-and-drag draws along the terrain's shortest path; drag the body to reshape; two points make it votable;
  route presets with icons; hover state; kites while dragging (10/23 notes, 10/24). done, live.
- Hovered waypoint circles on a 0.5 m grid, filled while dragging, click to remove, only until others vote (10/24
  evening). done. Verify: check 20's Waypoints line; shots v11-waypoint-*.png.
- Drag a path's start or end to move it (hollow circle on hover, filled while dragging, first or last leg re-routed,
  0.5 m grid); extend from a "+" just beyond each end instead (10/28). done. Verify: check 20's Ends line; shots v12-path-end-*.png.

## Heat, clusters and consensus
- Translucent round heat, not square (10/19). done, live.
- Consensus heat: a type taxonomy with family hues, custom inputs resolved by Clef, same-family hues (10/24 evening).
  done (the fallback resolver runs; Clef itself waits for a Cloudflare Workers AI token in Secret Manager `exit12n-cloudflare-token`). Verify: the Place menu's colours by family; `POST /api/resolve-type {"label":"little free library","kind":"point"}`.
- Clusters: every stamped pixel in exactly one cluster, dominant type first, Voronoi ties, unbounded count; thin
  outline and the top-voted proposal of the dominant type as the label; hover or click empty ground in Select to
  highlight a cluster and list its votes (10/24 evening). done. Verify: shots v11-clusters-top.png,
  v11-cluster-hover.png; the tree-and-bush unit test in 50-find-hotspots/40-carve-the-clusters.test.ts.
- Pixel colour = the dominant proposal's type colour, opacity by its votes, single votes nearly transparent (10/24
  evening). done. Verify: `?view=top` with one drawing: its colour, barely visible; after votes: solid.

## Live presence
- Others' placements as paler 2D ghost sprites with the person's name and the proposal text; a placement effect that
  bleeds into the heat; RuneScape-style budget: server authority, 4 Hz ticks, sprite atlas, interest management (10/24
  evening). done (local; live after the API deploy). Verify: two browsers on the site; `window.exit12n.live` counters; the live pane's probe saw a ghost on the other page within 16 ms.
- Others' ghosts show the outline of what they are placing (10/28): a circle or turned square of its radius, or a
  route's strip along its last positions, thin outline over a 20 % fill in the type's colour, paler than one's own;
  one instanced quad, pooled. done (local). Verify: `.venv/bin/python check-it-works/60-simulate-the-neighbours.py
  --agents 2`, then ?view=ramp&distance=150; shot v12-ghost-outline.png.

## Names and identity
- "Name yourself" plate on first visit with anonymous defaults; names on cards; optional City Edit Auth0 (10/24
  evening). done (names); Auth0 off until Eric creates the application described in 70-deploy-the-prototype/README.md. Verify: first visit shows the plate; the name chip in the toolbar; `?name=` sets it silently.

## Text on the map
- Landmark labels off the map, only placements and heat labels (10/24 evening), then landmarks back within 500 m of
  the focus (10/24 later). done. Verify: tilt and pan: only names within 500 m of the focus show.
- Street names and all map text laid flat on the ground, fixed to their place, Google Earth style (10/24 evening).
  done. Verify: pan the map; the text moves with it; shot v11-streets-300m.png.

## Chrome and layout
- City Edit's look: Red Hat Mono, plates, 44 px controls, rail, cast buttons (10/19). done, live.
- Compact, aligned popups and cards at 1280, 640 and 390 px (10/24). done, live. Verify: shots v7-layout-*.png.
- No Trees button in the toolbar and no Summer grass setting (10/28): Layers lists Trees, Buildings, Bridges only; the
  summer grading is always on and `?green=0` does nothing. done (local). Verify: the toolbar shows Place, Draw path, Select,
  Layers; the Layers popover.

## Data, export and process
- Notes per drawing, hide others', live refresh, divisive sort, GeoJSON and hotspots.json exports, site features
  drop-in (10/20 notes). done, live. Verify: Export links in the hotspots card.
- Refactor behind the contracts, payload under 15 MB (10/23). done. Verify: check 05's Payload line (6.8 MB first paint).
- Deployed at https://sphericalharmonics.org/exit12n/ with the API on Cloud Run and Postgres (10/24). done, live.
  Verify: `node 70-deploy-the-prototype/40-smoke-the-live-site.mjs`.
- Code on GitHub, private, Brook as collaborator (10/24). done. Verify: https://github.com/edbltn/exit12n.

## Open decisions for Eric
- Strict pavement vs the 3 m margin for the "returned" polygon (now superseded by the wider wedge; the pavement
  polygon is kept in easement.geojson as kind "returned").
- "NYC DOT roadway strip through Riverside Park" rather than "NYSDOT easement" in CB9 materials.
- Contact DOT Community Affairs for the bridge number and repair scope before 11/9.
- City Edit's tree models carry no licence note of their own.
- A Cloudflare token for Clef; an Auth0 application for the exit12n origin.
