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
- Winter imagery graded green where there is lawn, trees still visible (10/19). done. "Summer grass" setting.
- Streets, sidewalks with curbs, medians, footways, lawns and the river as crisp vector surfaces with lane dashes,
  double yellows, crosswalks, stop bars; aerial photo only a faint detail (10/24). done, live. Verify: `?view=ramp&distance=50`
  at Broadway and 120th: crosswalk stripes, curbs.
- Courts (tennis blue), playgrounds, plazas and visible park paths as surface colours (10/24 evening). in progress (text pane).
- Peppier, brighter colours (10/24 evening). in progress (text pane). Verify: before/after shots v11-colours-*.png.
- Google 3D layer: added 10/19 as a backdrop; removed on Eric's ask (10/24 evening). in progress (text pane).

## Trees, buildings, bridges
- Togglable 3D structures (10/19): trees, buildings, bridges. done, live. Verify: toolbar Trees button and the Layers
  popover.
- Measured, not guessed (10/23): 26,036 LiDAR crowns, 5,906 LOD2 roofs, surveyed deck heights, piers. done, live.
  Verify: 15-scan-the-structures/data/scan.json counts; the viaduct deck 12 to 24 m above 12th Ave.
- City Edit's tree models, random variant and orientation, not dead trees (10/24); trunks fixed (10/24). done, live.
- Lower fidelity in the distance, none past a radius (10/24 evening): full models < 100 m, medium < 300 m, crowns to
  1.2 km, nothing beyond. done (local). Verify: `?view=overview` shows no trees past 1.2 km; `?stats=1` triangle count.
- Layers plate only Trees, Buildings, Bridges (10/24 evening). in progress (text pane).
- The Add tree preset's picture and object match the map's trees (10/24 evening). in progress (text pane).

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
- Nothing shows without a vote: + places it; zero-vote drawings hidden from map and finder (10/24). done, live.
  Verify: place without +, press Escape: nothing saved (check 20 asserts it).
- Only my own unvoted proposals are draggable; the server enforces the lock in the write transaction; a vote from
  someone else fixes the object with no race (10/24 evening). in progress (editing pane). Verify: check 20's 409 step.
- Hover shows every overlapping proposal (10/23 notes). done, live (superseded by cluster hover below).

## Paths
- Press-and-drag draws along the terrain's shortest path; drag the body to reshape; two points make it votable;
  route presets with icons; hover state; kites while dragging (10/23 notes, 10/24). done, live.
- Hovered waypoint circles on a 0.5 m grid, filled while dragging, click to remove, only until others vote (10/24
  evening). in progress (editing pane). Verify: shots v11-waypoint-*.png.

## Heat, clusters and consensus
- Translucent round heat, not square (10/19). done, live.
- Consensus heat: a type taxonomy with family hues, custom inputs resolved by Clef, same-family hues (10/24 evening).
  in progress (heat pane). Needs: a Cloudflare Workers AI token (Secret Manager `exit12n-cloudflare-token`) for Clef;
  the fallback resolver works without.
- Clusters: every stamped pixel in exactly one cluster, dominant type first, Voronoi ties, unbounded count; thin
  outline and the top-voted proposal of the dominant type as the label; hover or click empty ground in Select to
  highlight a cluster and list its votes (10/24 evening). in progress (heat pane). Verify: shots v11-clusters-top.png,
  v11-cluster-hover.png; the tree-and-bush unit test.
- Pixel colour = the dominant proposal's type colour, opacity by its votes, single votes nearly transparent (10/24
  evening). in progress (heat pane).

## Live presence
- Others' placements as paler 2D ghost sprites with the person's name and the proposal text; a placement effect that
  bleeds into the heat; RuneScape-style budget: server authority, 4 Hz ticks, sprite atlas, interest management (10/24
  evening). in progress (live pane). Verify: two headless pages, the second sees a ghost within 500 ms (its probe).

## Names and identity
- "Name yourself" plate on first visit with anonymous defaults; names on cards; optional City Edit Auth0 (10/24
  evening). in progress (names pane). Needs: an Auth0 application for the exit12n origin (settings in
  70-deploy-the-prototype/README.md once written). Verify: `?name=` debug param; shots v11-name-*.png.

## Text on the map
- Landmark labels off the map, only placements and heat labels (10/24 evening), then landmarks back within 500 m of
  the focus (10/24 later). in progress (text pane).
- Street names and all map text laid flat on the ground, fixed to their place, Google Earth style (10/24 evening).
  in progress (text pane). Verify: pan the map; the text moves with it; shot v11-streets-300m.png.

## Chrome and layout
- City Edit's look: Red Hat Mono, plates, 44 px controls, rail, cast buttons (10/19). done, live.
- Compact, aligned popups and cards at 1280, 640 and 390 px (10/24). done, live. Verify: shots v7-layout-*.png.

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
