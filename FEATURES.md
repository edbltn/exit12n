# Exit 12N: every feature Eric asked for, with how to verify it

A living checklist. Each line: what was asked (and when), its state, and how to check it by hand or by script.
States: done = built and verified; live = also on https://sphericalharmonics.org/exit12n/; in progress = a pane is on it;
open = not started or waiting on a decision; staged = landed on the 11/1 stage (PR #1, merged 11/2 and deployed to
production by the Actions: run 41531075831, API revision exit12n-api-00006, smoke PASS), so every "staged" line is live;
the 11/3 round went live as deploy 1 (PR #3 → main 39cee0d, run 41673827335, API revision exit12n-api-00010, smoke PASS)
with undo/redo and the load relief following as deploy 2 the same night. The 11/3 decisions, with their reasons, are in
the lead's decisions log (decisions-2026-11-03.html, published as a private artifact). Scripts live in check-it-works/ (`node check-it-works/<n>.mjs`, headless).
The lead keeps this file; PLAN.md holds the reasoning and the phases.

## Study areas
- The board is one full rectangle on the street grid: half an avenue block west and east of release 14, half a cross-street block north and then one block more into the Manhattanville campus, south at release 14's southernmost point, everything inside on the board (Eric, 11/21). Implemented locally; results-rect.md. Tests: step 43 corners, containment, no hole; voice destinations stay on the board.
- Restore Sakura Park, Grant’s Tomb, the west half of Columbia from W 114th to W 120th, the parkway, Cherry Walk and the piers with a narrow Hudson strip (Eric, 11/21). Implemented locally; verification recorded in results-board.md. Tests: step 42 boundary containment and step 64 measured context; first view and Home retain the poster pose.
- Three areas (10/23): the easement highlighted and editable; the neighbourhood (Riverside Park from 96th St, Grant's
  Tomb, Sakura Park, both Columbia campuses, the blocks between, the Hudson to the state line) greyed but editable;
  nothing beyond. done, live. Verify: `?view=overview`; the greyed wedge ends at the board edge; `window.exit12n.region.tierAt(x,y)`
  gives 0 on the ramp, 1 at Grant's Tomb, 2 in New Jersey; the Study areas line of check 20.
- The highlighted area is only the land that comes back to the public (10/24), then widened to the wedge between the
  Henry Hudson Parkway, Riverside Drive, W 125th St and the Riverside Park pollinator meadow (10/24 evening), then
  trimmed (11/1, "not the tennis courts or pollinator meadow or the part of riverside park that is connected to by
  paths") to leave out the W 119th St tennis courts and their fence, the Pollinator Meadow and the parkland the park's
  own paths reach: the ramp, its margin and the slopes and cut faces only the ramp reaches, 53,543 m² (was 111,738).
  Built by 10-fetch-the-ground/45-draw-the-editable-area.py from the wedge (kept as kind "wedge"); easement.md §5 says
  what was cut and why. staged. Verify: `?view=ramp`; `tierAt(-366.7, -649.6)` (a tennis court) and `tierAt(-380, -760)`
  (the lawn south of the courts) give 1; `tierAt(-175, -260)` (the cut face by the ramp) gives 0. Smoothed since 11/2
  ("could you smooth the boundary a bit?"): the traced outline simplified at 2 m and rounded with two capped Chaikin
  passes, area within 2 %; the next lever if more is wanted is `simplify_m` 3 m in 45-draw-the-editable-area.py.
- Amtrak's rails on the map and their corridor out of the voting area (11/1, Eric via the fix shepherd): the West Side
  Line's rails are read from OpenStreetMap into site.json and drawn draped on the ground where they run above ground;
  the tunnel's course is not drawn (11/2, "I only want to see the rail above ground"); the open-cut corridor is subtracted from the editable area by 45-draw-the-editable-area.py and the
  easement notes' Kept row says so; `00-scan-the-structures.py --lines-only` re-lays markings and rails without
  rewriting the ground surfaces. staged. Verify: `?view=ramp`: rails along the cut north of the tennis courts, the cyan
  line clear of them; `tierAt` on the cut gives 1.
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
- No shadows on objects (11/1, "the shadows on objects look weird"): placed objects and ghosts cast and take no shadow,
  nothing dark under a ghost, and the sun's shadow map is off. Hovering never lifts an object ("it pops it up off the
  ground. this should not happen"). Furniture settles on its own feet on a slope (a table's pedestals, a trunk); a pad
  wider than 3 m (a court, a pit, a plaza) stands on a plinth: its top at the highest ground under its footprint (read at
  25 points, so a hump between corners counts) and 5 cm over it (the phone's coarser ground is within 5 cm of the grid), so no part of it is in the hill (Morwenna, 11/20; 11/21), its skirt down to the lowest
  ground, at most 12 m (at 4 m the cut-away ground showed through as a hole under it); past that the pad stays 12 m over the lowest ground, never lower than the ground at its centre (11/2). The ping-pong "plinth" was a full-size paved slab under the table; it is
  gone, the table stands on its two concrete pedestals. staged. Verify: `npx vitest run 30-draw-proposals/55-raise-the-objects`;
  a ping-pong table on the ramp's slope at `?view=ramp&distance=40`: no dark disc, no lift on hover or select.

## Trees, buildings, bridges
- Togglable 3D structures (10/19): trees, buildings, bridges. done, live. Verify: the Layers popover (Trees, Buildings, Bridges).
- Measured, not guessed (10/23): 26,036 LiDAR crowns, 5,906 LOD2 roofs, surveyed deck heights, piers. done, live.
  Verify: 15-scan-the-structures/data/scan.json counts; the viaduct deck 12 to 24 m above 12th Ave.
- City Edit's tree models, random variant and orientation, not dead trees (10/24); trunks fixed (10/24). done, live.
- Lower fidelity in the distance, none past a radius (10/24 evening): full models < 100 m, medium < 300 m, crowns to
  1.2 km, nothing beyond. done. Verify: `?view=overview` shows no trees past 1.2 km; `?stats=1` triangle count.
- Layers plate only Trees, Buildings, Bridges (10/24 evening; the Summer grass setting was removed 10/28). done. Verify: the Layers popover.
- The Add tree preset's picture and object match the map's trees: City Edit's tree5 model (10/24 evening). done.
- Soft areas lie on the ground (11/1, Eric via the fix shepherd): a meadow, lawn, garden, sand pit or dog run drapes
  the hill instead of cutting into it; courts, pads and paving stay flat on their skirt (built ground). staged. Verify:
  place a pollinator meadow on the ramp's slope at `?view=ramp&distance=40`: it follows the ground.
- Trees a little smaller (11/1): drawn at 85 % of measured height and crown, every level of detail alike. staged.
  Verify: `TREE_SCALE` in 20-show-the-ground/56-raise-the-trees.ts; `npx vitest run 20-show-the-ground/56-raise-the-trees`.
- Existing courts stand as the same court object the court presets use (11/1, "replace them with their proposal
  analog, make sure the aesthetic still aligns"): pad, lines, net or hoops fitted to the court's ring. staged.
  Verify: `?view=park`; the Clay Tennis courts carry the pad and lines; `courtObject` in 40-vote-on-proposals/15-model-each-proposal.ts.

## Camera
- Sims-style zoom-dependent pitch, performant (10/24): log zoom, pitch curve, zoom about the cursor, damping, render
  on demand, tiled terrain LOD, resolution scaling. done, live. Verify: scroll in; the view tilts; `?stats=1` shows 0 fps idle.
- Tilt starts earlier (10/24): 45° by 250 m, 30° by 120 m. done, live.
- Rotation discoverable (10/24): tip plate on load, "?" in the toolbar, double-click-and-hold rotates. done, live.
- The instructions stay up (11/1, "letting that stay up ... indefinitely (but with a way to close it)" and "always have
  an instructions popup (with the option to dismiss forever with a checkbox. test that this would work)"): the tip shows
  on every load and stays through zooms and pans until its ×; "Don't show this again" is kept in localStorage (try/catch,
  private mode safe); ? opens and closes it at any time and unticking the box clears the choice; `?tip=0` builds neither
  (for the checks). staged. Verify: `npx vitest run 20-show-the-ground/75-explain-the-camera`; load, zoom, wait 10 s:
  still there; tick the box, close, reload: gone; ?: back.

## Placing proposals
- Proposals as 3D objects fixed to the map, no 2D pins; preset menu with "create your own" (10/23 notes). done, live.
- One menu at a time; the shape popup docked at the right so the radius slider holds still (10/24). done, live.
- Ghost preview follows the cursor before placing; R or the wheel turns it (10/24; the hover height and shadow disc
  were removed 11/1). done, live.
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
- "instead of delete have the standard −/+" (11/1): every drawing, mine or not, gets the same − / + row and nothing
  says Delete; on mine the + shows as cast and − takes it back; a drawing of mine left with no votes leaves the map
  (the reliability fleet's frontend-saves package turns that into a soft hide with a 5 s Undo and a "Yours, hidden"
  rail line; see Reliability). No "Your version, with your vote" status, no "Your proposal · N people" line ("It should
  not say anything. just be possible to go into layers to toggle mine vs others' votes"). staged. Verify: check 20's
  Votes line; select your own drawing: − / + only.
- "For:" and "Against:" (11/1, "I like the 'For:' Also do 'Against:'"): the panel lists by name the people whose vote
  is + and, when there are any, those whose vote is −, on mine and on others'. staged. Verify: two identities vote
  either way on one drawing; the panel's two lines.
- The standard NYC parkitecture (11/1, "Add pickleball courts ... be more thorough"): 31 new types from NYC Parks' own
  facility list (40-vote-on-proposals/parkitecture-research.md): pickleball, sand volleyball, handball and bocce courts,
  a ring trek (the "monkey rings"), fitness station, swings, boulder, chess tables, spray shower, mini pitch, jogging
  loop, picnic area, pergola, shade sail, overlook, stage, amphitheater, community garden, lawn, meadow, kayak launch,
  barbecue area, kiosk, repair stand, wayfinding sign, stairs, boardwalk, granite blocks, and a Park facilities family
  (comfort station, drinking fountain, bins, dog run); each sized to the standard, pictured, placed in the Add menu
  and known to the type resolver ("pickle ball", "monkey bars"); 14 new Blender models, 228 KB of models in all.
  Courts pave their true rectangle inside the square footprint (pickleball 9.1 × 18.3 m, sand pit 12 × 20 m, tennis
  30 × 15 m) with lines, net, hoops or wall. staged. Verify: Add › Objects › Play and sport, Park facilities;
  `npx vitest run 40-vote-on-proposals`; shots parkitecture-*.png in the 11/1 report.
- Hover shows every overlapping proposal (10/23 notes). done, live (the hover card of a cluster went with the hotspots, 11/21).
- One hierarchical Add menu instead of the Place and Draw path menus (10/28): Add ▾ of fixed width (armed name cut with an
  ellipsis) drops a plate under it; Objects / Paths › families with their swatch › types with their pictures, revealed
  on hover (a tap on a phone), search flattens it, arrows/Right/Left/Enter/Escape, the last group reopens. done (local).
  Verify: shots v12-menu.png (Objects › Greening), v12-menu-390.png; `npx vitest run 30-draw-proposals/59-group-the-presets.test.ts`.
- One panel per selected drawing instead of the popup and the card (10/28): type switcher (the same tree), shape or a
  path's width, the note, the − / + row, "For:" and "Against:"; no "Fixed", no "+ Place it" (placing saves with the
  author's vote), size and angle on the selection box (11/1: the width is a slider from 0.1 m, the path raster's
  resolution, to 30 m in 0.1 steps, "the width should be a slider not an updown arrow"). staged. Verify: shot v12-panel.png;
  check 20's path line (slider floor 0.1).

- CAD-style selection instead of knobs (10/28): a footprint box with four corner handles that scale and a stem
  handle that rotates in 5° steps (15° with Shift) with readouts; during placement or selection a two-finger
  scroll rotates and a pinch (ctrl-wheel or touch) resizes while over the object; the camera keeps its gestures
  elsewhere. done. The wheel turns 0.09° a pixel, 1.8× the first rate (11/1, "spin a little faster"). staged.
  Verify: check 20's Selection box and Touch pinch lines (100 px of wheel → 9°); shots v12-selection-box.png, v12-pinch.png.

- Touch and keys (F-10, F-11, F-13; 11/2): on a phone a moving finger pans and a finger held 150 ms carries the
  ghost, a cancelled touch places nothing; a clicked button gives the keys back to the map; the selection box has 32 px
  handles in 44 px hit areas on touch; Backspace hides the drawing at once (the withdrawal is optimistic). staged.
  Verify: check 20's Touch pinch line; device emulation on `?view=ramp`.

## What is already there
- Here today (11/1, "select something that is already there in real life and propose to move or remove it", then
  "a similar interface when I select it: −/+, almost identical interface ... not framed as a proposal, just 'here today'",
  "make the walk paths selectable too. and the tennis courts!"): in Select, a tree, a court, a pitch, a playground, a
  plaza, a walk path or a road under the pointer wears a dashed grey-and-white "here today" outline and tag (never while
  its layer is off); a click opens the same card a proposal has, framed "Here today": its name, the − / + row, "For
  keeping it: n · Against keeping it: m" and who by name. + keeps it, − removes it (a road: keep it open or close it to
  cars); the vote is stored on the thing's remove-<kind> change proposal (`existing {kind, id, footprint}`, schema
  change 90), made by the first vote with that voter's actual direction. The thing draws as here today until removing
  leads (net over 0); then its footprint is hatched and the tag reads "removal leads"; a removal counts by its
  net lead only (303d87a: nothing while keep leads or ties). Walk paths select by a press within 2 m of their line, under crowns too; existing courts stand as the
  same court object the presets use. Ten change types in a "Changes to what's there" family (hue 329), kept out of the
  Add menu; ids derived from the data until the scan carries census and OSM ids. staged. Verify: `?view=ramp`, Select,
  hover a tree: the outline and tag; click, −: a hatched footprint once removing leads and a row in /api/submissions with
  `existing`; Layers › Trees off: no tree picks; `npx vitest run 30-draw-proposals/65-pick-what-is-there`.
- Feasibility of everything that is already there ("doesn't cause a crazy performance degradation", 11/1): measured
  headless at the ramp view, 9,473 trees, 118 play areas and 969 walk paths indexed in about 0.6 s after fetch (the only
  new bytes are streets.json, 361 KB gzipped, and play-areas.json); a hover is one ray plus a 3 × 3 cell lookup, no
  measurable frame cost; the 78 court objects add 31 draw calls and 2 % of triangles at 70 m and nothing at the far
  view (hidden past 400 m). Buildings (LOD2 meshes by id) M, roads (way ids into the street tiles) M/L, decks S: in the
  11/1 move-remove report. done (measured).

## Paths
- Spoken paths from two named or relative endpoints (11/18): paired map-derived place resolution, one Confirm, a surface-constrained curve and two editable end waypoints; failed/ambiguous ends place nothing. done; staging verified, shipped through PR #23. Verify: check 83; unit tests beside the voice flow, endpoint resolver and surface router. Riverside keeps its restricted point menu.
- Every voice request like Eric's succeeds (11/22: six tries on exit12n.org placed nothing): a path along "the whole length" (said alone, as both ends, or with the road named) runs end to end along the road or strip in view, or asks which road; a kind of path said outright stands over an unsure model, and the endpoint's voice index of kinds answers it before the model; a missing end asks for it; the last four turns within three minutes go to the model and a later line ("the whole length", "to the top") finishes an unfinished request, cleared once a write is confirmed; the voice log is on for exit12n.org with Riverside's sentence. in progress (branch voicefix-2026-11-22). Verify: say or type "a bike path running the whole length" with the ramp in view, then Confirm; then "add a bike path" and "the whole length" as two turns; `/api/health` says `"voiceLog": true`; unit tests beside the voice flow, the line splitter, the route resolver and the decision endpoint.
- Press-and-drag draws along the terrain's shortest path; drag the body to reshape; two points make it votable;
  route presets with icons; hover state; kites while dragging (10/23 notes, 10/24). done, live.
- A reshape never ends in "the path width or endpoint does not fit the permitted surface" (Eric, 11/21: "this error
  should never appear! I should always be allowed to reshape"): an end, a bend or a width the permitted surface refuses
  keeps where it was dropped and as chosen, and the leg that cannot be routed on the surface is laid over the ground
  alone (least cost, ends exact); legs that route as before still do. A first drawing's drag is laid the same way. The
  server holds no such rule (it checks a type's sizes only), so the path saves as drawn. staged. Verify: unit tests in
  12-constrain-the-route, 30-request-a-route and 40-keep-the-drawing-state; not yet seen in a browser.
- Hovered waypoint circles on a 0.5 m grid, filled while dragging, click to remove, only until others vote (10/24
  evening). done. Verify: check 20's Waypoints line; shots v11-waypoint-*.png.
- Drag a path's start or end to move it (hollow circle on hover, filled while dragging, first or last leg re-routed,
  0.5 m grid) (10/28); the "+" handles beyond each end are gone (11/1, "that option shouldn't be possible. i can just
  drag that end point ... and click within to add another waypoint"). staged. Verify: check 20's Ends line (0 "+");
  shots v12-path-end-*.png.

## Families, the width fade and the removal of Hotspots
- Hotspots removed (Eric, 11/21: "I don't want to see Hotspots anymore. Remove hotspots from the app"): no menu row or
  view, no heat or outlines or labels on the map, no "where the proposals agree", no hover card of a cluster, no
  Tales description room, no hotspots.json download, no route or table for descriptions in use. What stays, unseen:
  the suggestions' "go to another part of the map with proposals" finds those parts with the same arithmetic
  (30-draw-proposals/69-find-the-areas.ts over 50-find-proposal-areas). The old lines of this section (the heat, the
  clusters, the leaderboard, the emerging-consensus view of Others') are gone with it; the Mine and Others' switches now
  choose whose drawings show, all in full. done. Verify: open the menu and every view at 390 and 1280 px: no
  "hotspot" in the page's text and no hotspot request on the network.
- Type families: a type taxonomy with family hues, custom inputs resolved by Clef, same-family hues (10/24 evening).
  done (the fallback resolver runs; Clef itself waits for a Cloudflare Workers AI token in Secret Manager `exit12n-cloudflare-token`). Verify: the Place menu's colours by family; `POST /api/resolve-type {"label":"little free library","kind":"point"}`.
- A wider version paints fainter (11/1, "if I vote for a wider version on an already voted proposal, the wider
  version shows up visibly fainter"): overlapping proposals of one type are ranked narrowest first and each wider step
  gets 0.6× the strength on the ground (50-find-proposal-areas/49-fade-the-wider.ts). staged. Verify: fork a 3 m lane to 9 m:
  the wide band is pale, the narrow one dark on top; `npx vitest run 50-find-proposal-areas/49`.

## Live presence
- Others' placements as paler 2D ghost sprites with the person's name and the proposal text; a placement effect that
  bleeds into the heat; RuneScape-style budget: server authority, 2 Hz ticks (4 Hz until 11/3), sprite atlas, interest management (10/24
  evening). done (local; live after the API deploy). Verify: two browsers on the site; `window.exit12n.live` counters; the live pane's probe saw a ghost on the other page within 16 ms.
- Others' ghosts are the object itself in translucent white over a white outline of its footprint, colour only once
  placed (11/1, Eric via the fix shepherd; replaces the coloured plates below); each ghost's object one merged mesh. staged.
  Verify: run the simulator; `?view=ramp&distance=150`: white translucent benches and trees circling.
- Others' ghosts show the outline of what they are placing (10/28): a circle or turned square of its radius, or a
  route's strip along its last positions, thin outline over a 20 % fill in the type's colour, paler than one's own;
  one instanced quad, pooled. done (local). Verify: `.venv/bin/python check-it-works/60-simulate-the-neighbours.py
  --agents 2`, then ?view=ramp&distance=150; shot v12-ghost-outline.png.
- Neighbours always on locally (11/1, Eric via the fix shepherd): the start script runs three presence-only simulated
  neighbours circling the ramp from the start; `EXIT12N_NEIGHBOURS=0` turns them off. staged. Verify: `./00-set-up/00-start-everything.sh`,
  then `?view=ramp&distance=150`: three ghosts.
- Simulated neighbours that also place (11/1, "Have some other agents place/hover objects so I can feel the
  interactive version"): `60-simulate-the-neighbours.py --agents 6 --place 2` saves a real placement per agent per lap
  under the agent's name (a court, a path, a planter, a bench, a food truck, a tree), keeps at most N each, and removes
  every row it made on exit, so the database is left as found; the lead runs it on the live channel. staged.
  Verify: run it against your own API; `/api/submissions` gains and loses the agents' rows.

## Names and identity
- "Name yourself" plate on first visit with anonymous defaults; names on cards; optional City Edit Auth0 (10/24
  evening). done (names); Auth0 off until Eric creates the application described in 70-deploy-the-prototype/README.md. Verify: first visit shows the plate; the name chip in the toolbar; `?name=` sets it silently.

## Text on the map
- Landmark labels off the map, only placements' labels (10/24 evening), then landmarks back within 500 m of
  the focus (10/24 later). done. Verify: tilt and pan: only names within 500 m of the focus show.
- Street names and all map text laid flat on the ground, fixed to their place, Google Earth style (10/24 evening).
  done. Verify: pan the map; the text moves with it; shot v11-streets-300m.png.
- Street names on top of the surfaces (11/1, Eric via the fix shepherd, "the surfaces cover Riverside Drive"): each
  name lies on a plane fitted under the whole label and never goes under the street mesh (99 of 102 names clear it;
  the last three clip a curb or median by under 0.5 m, a queued follow-up); place names still
  draw over everything so they stay readable. staged. Verify: `?view=ramp&distance=200`: "Riverside Drive" reads whole.

## Chrome and layout
- A first visit's welcome (Eric, 11/25, by voice: "no" to the persona question; "on the first visit to the map, a simple welcome:
  Welcome! Tap anywhere on the map to place a vote. [ ] Don't show this again"). One small plate high over the map with an ×;
  it takes none of the map's presses, so a tap on the map hides it and still opens Add at the point; the box ticked is kept on
  the device per site (`exit12n.welcome.exit12n`), unticked it shows again. Exit 12N only (an area shows it when its file says
  `welcome: true`; Riverside's does not). Check 48 (desk and `--phone`). Open question for Eric: a map tap opens "Add a
  proposal", so "add a proposal" may be the better verb than "place a vote". review: preview of welcome-2026-11-25.
- City Edit's look: Red Hat Mono, plates, 44 px controls, rail, cast buttons (10/19). done, live.
- Compact, aligned popups and cards at 1280, 640 and 390 px (10/24). done, live. Verify: shots v7-layout-*.png.
- No Trees button in the toolbar and no Summer grass setting (10/28): Layers lists Trees, Buildings, Bridges only; the
  summer grading is always on and `?green=0` does nothing. done (local). Verify: the toolbar shows Place, Draw path, Select,
  Layers; the Layers popover.
- The sources behind an ⓘ (11/1, Eric via the fix shepherd, "move the bottom credits line behind an info icon with a
  formatted modal"): the bottom bar is gone; the toolbar's ⓘ opens an About plate listing every source with its licence
  where one is a matter of record (USGS public domain, NYC Open Data terms, NYS GIS free use, OpenStreetMap ODbL, Red
  Hat Mono OFL); About is a menu like the others, Escape closes it. staged. Verify: click ⓘ; `?view=ramp` shows no bottom bar.
- Cards and plates on one grid (11/1, Eric via the fix shepherd, "crazy sized buttons, text boxes, different font
  sizes and spacing; align everything, little dead space"): three type sizes (11/13/15 px), a 56 px label column with
  full-width controls, 32 px controls (44 px hit areas on touch), an 8/12 px rhythm, empty states collapsed; the
  selection card, the here-today card, the rail's "Yours, hidden" line, the camera tip and the name
  plate all follow it; the usage tip moved to the selection box's corner title and a once-per-visit status line.
  staged. Verify: select a drawing at 1280 and 390 px; shots in the 11/2 card-hierarchy report.
- No selectable text except proposal text (11/1): `user-select: none` on the page; only the note, a proposal's name,
  the hover card's names, the map labels and inputs select. staged. Verify: double-click the toolbar: nothing selects;
  the note's text does.
- A proposal's note wraps (11/21, Eric: "it should instead wrap up to ~500 characters before truncating"): in the proposal
  view it takes as many lines as it needs, a long word breaks, and only past `NOTE_SHOWN_CHARS` (500) is it cut at a word
  boundary with an ellipsis, the whole note in its title. List rows (Top proposals, the strip's title) stay one line.
  staged. Verify: a proposal with a 400-letter note at 390 and 1280 px: all of it shows and the vote line is in reach.

## Data, export and process
- Notes per drawing, hide others', live refresh, divisive sort, GeoJSON export, site features
  drop-in (10/20 notes). done, live (the hotspots.json export went with the hotspots, 11/21). Verify: the menu's Download row.
- Refactor behind the contracts, payload under 15 MB (10/23). done. The build now carries streets.json and
  play-areas.json for the existing things, so the budgets are 18 MiB of data and 22 MiB in all (11/2; a slimmer client
  copy of streets.json is queued). Verify: 70-deploy-the-prototype/10-build-the-client.sh prints and checks both.
- Deployed at https://sphericalharmonics.org/exit12n/ with the API on Cloud Run and Postgres (10/24). done, live.
  Verify: `node 70-deploy-the-prototype/40-smoke-the-live-site.mjs`.
- Code on GitHub, private, Brook as collaborator (10/24). done. Verify: https://github.com/edbltn/exit12n.
- Deploy on merge (11/1, "open a staged PR ... if I merge it will deploy (test the Github actions a bit)"): GitHub
  Actions check every PR (types, tests, the purpose tree, the build and its payload) and deploy production on a merge
  to main (the API to Cloud Run through Workload Identity, the site into the sphericalharmonics repo with a deploy
  key, then the smoke); staging on demand at https://sphericalharmonics.org/exit12n-staging/ with its own Cloud Run
  service and database. Tested: the check run, a staging deploy end to end and the guard that refuses production from
  any ref but main; production has not been deployed by the Actions yet. staged. Verify: the Actions tab of PR #1;
  70-deploy-the-prototype/README.md for every setup command.
- The reliability audit (11/1, "agents with different skill sets to do an audit ... another shepherd agent to ... fix
  the reliability issues"): three read-only audits (front end, API and store, pipelines and deploy; 46 findings, 7 P0)
  and a fix shepherd landing packages on the branch; the reports and the plan are in the lead's state directory
  (audit/). See Reliability below.

## The 11/3 round (before the 11/4 workshop)
- The lighting never changes (11/3, "the lighting should never change"): the selection recede (the ground dimmed while a
  drawing was selected, so a placement darkened the map) and the cyan wash over the easement while a tool was armed are
  gone; arming only widens the easement's line for 0.75 s. live. Verify: `70-keep-the-light-constant.mjs` (0 changed
  pixels outside the placed bench across arm, place, select).
- A cuter performance stage (11/3; 10/29 "the models you made are a bit clunky", blenderai.org/models/claude): a Blender
  bandshell (deck with steps, quarter-sphere shell banded warm inside, lip, speakers, festoons; 564 triangles) replaces
  the slab and posts; scales whole with the width; preset pictures re-rendered (store key v5). live. Verify: place
  "Performance stage" and look from the north.
- Paths say how to bend and extend them (11/2 call: "needs a clearer hover state", "needs a visible '+'"): a 14 px ring
  with "Drag to bend" / "Drag to bend, click to remove" / "Drag to extend" (with an outward tick on an end), "Bending" /
  "Extending" while dragging, grab cursors, the same words for 1.5 s on a first touch; no "+" (Eric, 11/1). live.
  Verify: `22-shape-a-path.mjs`.
- Overlapping proposals (11/2 call): a Select click with two or more drawings under it opens a list at the pointer
  (type, author, net votes, swatch; here-today things too); choosing a row selects. live. Verify: `24-pick-and-copy.mjs`.
- Copy (11/2 call, "click copy, enter placement mode for duplicate"): Copy on any card arms placement with the same
  type, width, shape, turn, colour; the next click places a new drawing of mine with its note and name (even when the
  first save retries); Cmd/Ctrl+C and V outside text fields. live. Verify: `24-pick-and-copy.mjs`.
- Cast is two votes (11/4, "the − should be explicitly a downvote"; replaces the 11/3 "− Remove"): + upvote (pressed by
  default on what you placed), − downvote, on your own drawings too; pressing the other switches, pressing the pressed one
  takes the vote back; no Remove, no hint. A drawing of yours with no + left is hidden (never deleted, Undo brings it back, Show
  again). live. Verify: `24-pick-and-copy.mjs` "Votes on mine".
- Mine and Others' on the toolbar, one View window (11/3 addendum: "surface the toggle for self and other to the main
  menu ... an expandable view toggle window"): two switches, both on by default (both on = others' as the Others' view
  did, my own in full; only Mine; only Others' with mine out; neither = an empty map, said in the status
  line); View replaces Layers and holds every proposal by net votes with an eye that hides it for this viewer (kept in
  exit12n.hidden, pruned, Show all), the Trees/Buildings/Bridges switches, and the family colour key; a placement of mine
  while Mine is off turns Mine back on. live. Verify: `32-list-the-proposals.mjs`.
- A scale bar (11/2 call: "measurement scale/legend needed"): bottom-left, a round length near a quarter of the view
  ("50 m"), black with a 1 px white edge; an area without the camera's figure on the map (Riverside) also has a 1.75 m
  person beside it up close. 11/21 ("the scale marking on the bottom left is gone"): back on Exit 12N and on a phone, with its own place bottom left: on a desk the panel's window stands above it (`--scale-strip`); on a phone it rides with Home and Show where I am on one floor (`--map-stand`), its bottom their bottom (Eric 11/21: "flush with the bottom of those two buttons"), 8 px above the sheet's top and at the foot with no sheet. live. Verify: `12-read-the-scale.mjs`, `13-place-the-scale.mjs`.
- Colour key (11/2 call: "color-coded by proposal type"): colours were already by family; the key lists the families
  on the map in the View window. live. Verify: `12-read-the-scale.mjs` (View window part).
- Pad skirts under vertex-coloured models take a plain matte (they drew black under the bandshell on a slope). live.
- Stress test (11/2 call: "~100 simulated agents"): `65-load-the-live-stack.py` (participants: sockets, ghosts,
  re-reads, placements) and `26-feel-the-load.mjs` (a page's frame interval and click round trip); the simulator takes
  120 agents, refuses production. Staging: 30 participants pass every line (p95 under 500 ms per route, frames 33 ms);
  100 fail on Cloud Run's concurrency slots (event-driven re-reads, presence fan-out), not the database. done (report
  in the lead's state directory). Server settings for the day: Eric's call (Needs Eric in the decisions log).
- Undo and Redo (11/3, "an undo/redo button on the bottom left"): ↶ Undo and ↷ Redo above the scale bar, Cmd/Ctrl+Z and
  Shift+Z (or Ctrl+Y) outside text fields; one stack, 50 deep, of this viewer's own actions (select/deselect, votes,
  placements hidden not deleted, paths, moves, resizes, turns, widths, types, notes, names, reshapes, copies, the eye,
  the switches, here-today votes); replays run through the same tool methods, so every change reaches the API once.
  done, deploy 2. Verify: `28-undo-and-redo.mjs`.
  11/21 (Eric: "place, remove, place did not advance the turn"; "redo, failed to fetch"): removing one of mine (its + pressed
  again, Delete) never lowers the turn, so the next placement shows it one higher; only Undo of a placement does, and
  Redo raises it again. A /me answer asked before a placement landed no longer sets the turn back; a placement's Undo and
  Redo are sent again for about 5 s when the connection drops; a failed one says "The redo did not go through. Please
  try again." and stays on the stack. Verify: `95-advance-the-turn.mjs`, `73-check-the-turn-moves.test.ts`.
- Load relief (from the stress test): re-reads coalesced to 2 s plus jitter, the list cached on the server until a
  write or another instance's event, the ghost rate halved with each relayed message serialised once. done, deploy 2.
  Staging after deploy 2, 100 participants (30 placing, 30 ghosting, 4 min): POST/PUT/vote p95 300/243/195 ms, 0
  failures, 100 sockets with 0 drops, relay p95 132 ms (the morning's run: 15 s, 2,393 failed reads, 37 drops); only
  GET /submissions stays over the 500 ms line (p95 784 ms, 5 timeouts of 4,784) at staging's 2 instances. Verify:
  `65-load-the-live-stack.py --agents 100 --placers 30 --ghosting 30` on staging.
- Deferred, logged: the terrain-shader rewrite for splotchy overlaps; top-voted-only rendering (would hide a
  participant's fresh placement). open.

## The 11/4 round (workshop day)
- The afternoon of 11/4 (Eric's asks 15:30 to 17:45, deploys 3 and 5): one divider after the ?; no "Add description"
  (step 60 unwired); hover text at once; a click where proposals overlap selects
  the top one and the card lists the rest under "Other proposals"; "For"/"Against" on here-today cards; no "Yours,
  hidden · Show again" line (hidden drawings of yours sit in the Proposals list with their eye); the search offers
  “what you typed” · Add as object / Add as path instead of Create your own (grey, 2 m or 1.5 m, named); a click on
  another proposal switches the selection; the wheel and a pinch move only the camera (R gone); every placed object
  stands whole and opaque with the ground cut out under its base and no footprint colour (check 72); squares can be
  rectangles (lengthM, schema change 95, midpoint handles, the object sized to the smaller side). live. Verify: checks
  24, 27, 72 and 20's box steps.
- Phone navigation (11/21): a one-finger drag from empty ground, from someone else's proposal or from a path always
  pans the map, with or without a selection. A drag that starts on one of your own placed objects, or on its pin, moves it instead (it
  follows the finger or the mouse from where it was grabbed, a pin by where its object stands, and the pointer is a hand over either; a press without a drag only selects), on touch as with a mouse; there is
  no move dot (Eric, 11/21: "click and drag on the placed object to move the object in select and move mode"). Only the
  box's corners and edges resize it and its stem turns it. In Select several a drag draws the white box, and two fingers
  always pinch and twist the map. Page scale is locked through the
  viewport, touch-action and WebKit gesture-default prevention, while the map retains its own pinch and twist. Verify:
  `39-steer-on-a-phone.mjs` (the camera and the object move on a phone).
- The Tales "Add description" is gone (11/4, "people can just add a note when they create the
  proposal"); step 60 itself was removed with the hotspots (11/21).
- Hover text fires at once (11/4): a small plate under any control the moment the pointer enters it, the control's own
  title held back while it shows so the browser's late tip never doubles it. deploy after the workshop.
- Cast is two votes: see the line above (11/4). live.
- Undo and Redo in the top bar after Select (11/4, "put undo and redo in the top menu"); the scale bar stays. live.
  Verify: `28-undo-and-redo.mjs` Buttons.
- Eyes on Mine and Others' (11/4): an open eye when on, shut when off, in the toolbar and the View window's head. live.
  Verify: `32-list-the-proposals.mjs` Eyes.
- Windows under the top bar (11/4, "like a windows menu bar"): the drawing's card was a window pinned to the right edge
  under the toolbar; since the one panel (11/19) it is the panel's proposal view, and the Hotspots window it was minimised
  against went with the hotspots (11/21; check 34 went with it).
- A selected path shows a circle at each end to extend it (11/4); the hover circle is screen-sized (18 px) with a dot on
  a node, an × on an existing bend ("Click to remove, drag to move") and a tick on an end; a selected here-today thing
  wears the hover's vector outline, solid (11/4, "super blurry and pixely"). live. Verify: `22-shape-a-path.mjs`.
- The Henry Hudson Parkway and the Exit 12N ramps are selectable like roads, in pieces of at most 200 m, as is every
  road longer than that (11/4; built 11/2 as 8053867, never shipped): + keeps the piece open, − closes it to cars; ids
  `way:<id>:<k>`. live. Verify: `36-pick-the-parkway.mjs`.
- Not shipped, needs Eric (built 11/2 by the fix shepherd, never merged): the tally wording "2 keep · 1 remove"
  (7f55c5e), the toolbar without the live dot and name chip (72852bd), the sign-on plate after the NYC Council form with
  Author required (55ef5b0 + 62b560a). open.

## The 11/10 round: a lay person's map on a phone
Eric, 11/10: "it feels a lot like a power tool when you open it on mobile … this is one for lay people", and the poster
with the QR code hangs at the north end of the ramp. Branch `mobile-minimal-2026-11-10`. Verify all of it with
`node check-it-works/38-open-on-a-phone.mjs --url … --api …` (an emulated iPhone 13 and Pixel 7, real taps).
- First view (11/10): no proposal in the address, the camera opens where the poster hangs, looking down the off-ramp
  (heading 34°, 100 m out, tilted about 27°; `FIRST_VIEW` in 20-show-the-ground/36-open-at-the-ramp.ts, one line);
  Home goes back there; `?view=default` is still the old overview. done. Verify: check 38's First view.
  Follow-up (11/10 evening): the view to the horizon cost the ground 4.7 s on an emulated phone (2.1 s before); until
  the camera first moves it now draws a lighter terrain and the trees' medium models (1.8 M triangles, not 3.4 M), and
  the ground shows at 2.1 s again; full detail returns at the first move. done. Verify: check 38's Detail.
  Follow-up 2 (11/10): the ramp readable on the first view with the trees on: the crowns between the camera and the
  off-ramp's roadbed (its centreline and 6 m either side) are left out until the first move (61 of them); along the
  ramp's centreline the roadbed shows on 31 of 31 samples, against 3 of 31 before; the trees either side stay.
  done. Verify: check 38's Roadbed. And no tooltip after a tap: the instant tips show only for a mouse that can
  hover (a tap on the trees switch left "Show or hide the trees and buildings" over the hint line). done. Verify:
  check 38's Tips.
- Two tiers (11/10): on screen the map, the name, More, and the dock along the bottom (Top proposals, the trees and
  buildings, Add on a phone, a slot for a microphone); under More the rest (the start view, How to move the
  view, Your name, About this map, Export, Mine and Others', Proposals, What's there, Colours). The bar never says
  "Live" or "Offline" (no live dot; Eric, 11/21). No name plate and, on a phone, no camera tip opens by itself; nobody is asked
  for a name before voting. 82 words of chrome on a phone's first open before, 12 after. done. Verify: check 38's Bar
  and Pixel; the shots in the shepherd's shots-mobile folder.
- Eric's iPhone test of Riverside (11/16): a double tap on the location button turns the map to the phone's heading
  (a compass, until the next tap or a hand's turn); a double tap or a pinch on a control no longer zooms the page,
  nor does a voice turn; "Showing where you are" is gone, a small standing figure marks the spot instead, pulsing
  once on the tap, and the view over the visitor stands 300 m out, not 150; the microphone is in the top bar beside
  More, now a small hamburger; a first visit is asked its name once (so the 11/10 line above no longer holds for the
  name plate). done. Verify: check 42 (every part), 41's Button and Inside, 38's First view. Not verified on a real
  iPhone: Safari's own double-tap zoom, its compass readings and its permission dialog.
- The card is the vote (11/10): name, one line of what it is, a big − and + with the count between them (my vote
  filled), Share, Details, ‹ ›; type, shape, size, note, Copy, names and other proposals behind Details (closed on a
  phone); on a phone someone else's proposal is voted on, not reshaped. done. Verify: check 38's Tap and Vote.
- Shareable proposals (11/10): `?p=<short id>-<slug>` (the id decides); opening it flies there and opens the card;
  Back and Forward move between proposals; Share uses the phone's share sheet or copies; a gone proposal's link opens
  the first view with "That proposal is no longer on the map". done. Verify: check 38's Address, Steps, Share, Gone.
- Top proposals (11/10): the ten most voted with their counts, one tap from the dock; a row flies there in under
  2.5 s (eased, rising over a long hop, along a path, facing a court's long side, from the downhill side, never from
  inside a building or under a deck; stopped by any touch; none under reduced motion) and opens the card; the card's
  ‹ › and a swipe step through the same list. done. Verify: check 38's List and Reduced motion.
- Trees and buildings (11/10): one switch on the map hides and shows both, kept per device; separate toggles under
  More. done. Verify: check 38's Trees.

## Reliability (the 11/1 audit's fixes)
- Bad geometry refused, a poisoned row hidden instead of blanking everyone's feed, duplicate and torn writes settled,
  waypoints bounded, the owner check inside the write (A-01, A-03 to A-08). staged. Verify: pytest 40-vote-on-proposals;
  POST a coordinate of 1e400: 422.
- The identity salt lives in Secret Manager and a failed lookup stops the deploy instead of rotating it; production
  refuses to start without a salt (A-02 / O-01). staged. Verify: 70-deploy-the-prototype/20-deploy-the-api.sh;
  `EXIT12N_ENV=prod` with no salt: the API exits.
- A build with missing data fails instead of shipping an empty board; `--outDir` never writes into the project; a fresh
  clone's documented checks pass; the start script reports an API that did not start (O-03, O-04, O-09, O-13, O-14). staged.
- The path tool recovers from a dead routing worker, a missing aerial photo no longer blanks the board, the API is given
  up after 8 s at load (F-09, F-06, F-05). staged.
- Presence: a blocked WebSocket writer is disconnected, every send has a deadline, a placement is acknowledged whatever
  Postgres is doing, a page that cannot hear the others polls every 3 s and re-reads once on resync (the bar shows no
  dot for it), a peer's ghost goes after 8 s of silence, the hub stops at shutdown (A-09, A-03,
  A-14, F-12). staged.
- The Clef resolver's cache key no longer aliases unrelated labels, and Clef is bounded (4 in flight, 2 s a name) so
  a slow answer never holds the votes (A-10, A-11). staged.
- Checks that fail where they fail (O-15, O-06): 05 brings up its own stack and refuses :5112; 20 waits on app state
  instead of fixed sleeps, names each verdict and cleans up in finally; 25 (new) watches simulated neighbours; 30
  checks the ranking order; 40 seeds its own bench. staged. Verify: `node check-it-works/05-serve-the-build.mjs`.
- Picking (11/2, from the Touch pinch failure and Eric's "I shouldn't be able to select trees if the layer isn't
  enabled"): a scanned tree's crown or a building never blocks the pick of a drawing (a bridge or pier nearer does),
  and a layer switched off in Layers is not there to the pointer at all, neither by crown nor footprint. staged.
  Verify: check 20's Touch pinch line; Layers › Trees off, hover a tree in Select: no outline.
- Nothing is lost on a tap, a failed save or an API down at load (F-01 to F-04, F-14, F-15; 11/2): a first save that
  fails (no connection, a 5xx, no answer in 8 s) keeps the drawing on the map, marked "not saved yet" in its card, and
  retries with backoff, when the browser is back online and after every poll that answers; it is dropped only when the
  API refuses it (a 4xx, said in the status line). The memory store is a buffer, not a mode: when /api/me does not
  answer at load, drawing starts at once and the API is asked again (2, 4, 8 ... 30 s); when it answers the store swaps
  and what was drawn is saved as this person's own with their +. A notice counts the drawings not saved yet, with Try
  now. The page never shows a browser's "Failed to fetch": a poll or
  presence refresh that fails is silent and tried again after 3, 3, 6, 12 s, then every 15 s; however long the server is away nothing is said, and the bar never says Offline; a vote or
  sign-in that fails says so in words about it ("Your vote didn't go through. Please try again."). − on your own drawing (or Backspace / Delete with it selected, never in a text field) takes your + back; with no
  + left it is hidden, never deleted, with a short "Hidden. Undo" notice (a shortcut for the bar's Undo, which brings it back whenever it is the step to undo), then Show again in its card and a "Yours,
  hidden: N" rail line. No key or button sends a DELETE. staged. Verify: `npx vitest run 30-draw-proposals/40-keep-the-drawing-state`;
  the auditor's probes a to d in the 11/2 frontend-saves report (one unreproduced double withdrawal after an Undo under
  load is the open eye).

## Voice and the shared decision endpoint (11/10)
- Voice input with a decision model, "best practices for optimizing user interfaces", and "how people optimized
  decision models to be 99% more efficient" (11/10, dictated): a microphone on the map (step 65) for lay people. Tap,
  speak, see the words heard; the map does one thing from a closed list: go to a proposal by name or a named place,
  open the top proposals, back to the first view, hide or show the trees, the buildings or both, vote on the open
  proposal, put a new proposal of a type where the view is centred. A vote or a new proposal is said back and waits for
  one Confirm tap; nothing is written from speech alone; an unsure line does nothing. No audio is stored; without the
  browser's speech recognition there is no button. done (branch voice-input-2026-11-10). Verify: check 74 on an
  isolated stack; on a phone, tap the microphone and say "hide the trees".
- "Unify this with City Edit so that we have a single managed decision model endpoint ... not too much cloud costs"
  (11/10): `POST /api/decide` in the votes API (40/51-decide-cheaply.py), cheap path first (exact cache, local match,
  Clef-flash only when unsure), with a persistent cache, a $0.08 daily ceiling ($0.03 more for the type resolver; together under Workers AI's free Neurons), rate
  limits, a deadline, a breaker and one log line per decision; `POST /api/decide/questions` for City Edit's
  multi-question requests (not yet pointed at it: the shepherd's notes city-edit-migration.md). The type resolver runs
  on it unchanged. Measured: 95.0% on 179 labelled lines and 90.0% on 60 held-out lines, against 88.8% and 91.7% for
  always asking Clef, at $0.05 to $0.10 per 1,000 decisions against $1.60, 62% to 80% answered without a model in
  about a millisecond. done. Verify: `.venv/bin/python 65-speak-to-the-map/70-measure-the-decisions.py` (with the
  token for the model rows). Production has no Workers AI credential yet, so it answers from the local match.
- "A voice index over the object kinds and path kinds ... 'bike path' -> the bike lane kind" (Eric, 11/22): the kinds as data, for the decision model to traverse instead of guessing from raw words
  (`40-vote-on-proposals/58-voice-kinds.json`, read by `58-find-the-kind-said.py`): 17 families (seating, greening, play and sport, paths for walking, for cycling, for transit, removals, ...), every kind of the catalogue under them with the ways people say it,
  `resolve(words)` to ranked kinds with a score and the path from the root (plurals, articles and hyphens by rule; words that fit two kinds come back together with the question to ask; "close the road", "no cars" and
  "pedestrianize" are the road removal; "a bike path running the whole length" is the bike lane kind and leaves "the whole length" to the caller) and `outline()`, the compact text the model reads. A test fails when the catalogue gains a kind the file lacks.
  Not wired to `/api/decide` here: x12-voicefix does that. done (branch voice-index-2026-11-22). Verify: `pytest 40-vote-on-proposals/58-find-the-kind-said.test.py`.

- The voice log's failures, checked (Eric, 11/23: "several voice inputs failed that should have worked"): since the
  log went on (12:21, 11/22) production kept one line, and it failed; no voice line reached the API during the workshop.
  That line asked for a thing by a place with a reason ("... to stop people from ..."), and was refused with a question
  about paths. Now a "from" inside a reason or before a verb is never a path's start, the reason is the note and not
  the place; a thing the Add menu has no kind for, asked for outright with an adding verb and "a", is offered as a
  create-your-own of that name, for one Confirm; with no kind and no path named the map never asks which kind of path;
  the railway's tunnel mouth and open tracks, the parkway and 12th Avenue at the ramp, and Sakura Park's cherry trees
  are places in Exit 12N's voice index. Every try leaves a record: a typing line opened and left, a page hidden or
  closed in voice mode, an action that threw. in progress (branch voicelog-2026-11-23). Verify: the tests in
  65-speak-to-the-map/22, 30 and 50 named for the log of 11/22; on the page, type "add a gate by the tunnel to keep
  kids from climbing onto the tracks" into the microphone's line: "Put a new gate beside Railway tunnel mouth?".

## The 11/19 round: one panel, phases, joint votes, accounts (on staging; production waits for Eric's "ship it")
The plan, contract and results are in the shepherd's state folder (exit12n-panel/plan.md, contract.md, results-i.md,
results-staging.md). Exit 12N only: each is a feature switch (`20-show-the-ground/12-know-the-area.ts`), off for Riverside.
- One side panel at a time, with back and forward (Top, a proposal, a joint, Mine; one history with the
  browser's). staged. Verify: `84-keep-one-panel.mjs`.
- Phases: a user's phase is 1 + their lifetime placements (a removal never lowers it; a vote never raises it, except
  "Vote for this instead"); a vote's phase is its voter's when cast; a phase's ranking counts every vote cast up to it.
  staged. Verify: `86-suggest-instead.mjs`, `93-keep-the-strip.mjs`, `28-undo-and-redo.mjs`, the tests in `45-choose-the-top-map/`.
- Several selected at once (Shift, Ctrl or Cmd click and box; Select several on a phone), joint proposals and
  conditional ("ghost") votes. staged. Verify: `85-pick-several.mjs`, `88-vote-together.mjs`.
- Objects and paths are selected together (Eric, 11/21: "I should be able to select paths and objects together"): in
  Select several (or with a modifier) the selection is one set of any kind, a box takes both kinds, and each wears its own
  white ring. A pin stands for a crowd of overlapping proposals and names only its lead, so a tap used to toggle the lead
  and could never add the bench beside a path (or any neighbour of a crowd); now each tap on a crowd takes the next one
  not yet selected, and once all are in takes the first out. The window opened by two or more selected lists every one,
  each with its own switch and "Vote for all together" (linking works across kinds); a width or length control belongs to
  the card of one proposal and is not offered for a mix. Single Select is unchanged: a click picks one. staged.
  Verify: `85-pick-several.mjs` ("Mixed kinds"), the tests beside `30-draw-proposals/46-*` and `40-*`.
- The top map: greedy by votes, an overlap threshold, a search on ties (`45-choose-the-top-map/`). staged.
- The map never shows two proposals that collide (Eric, 11/21 18:38: "Proposals that overlap / collide should be
  tiebroken"): a removal (remove-road and the rest) competes for its footprint like every other proposal, the search
  deciding, where before it stood aside; the 10 % threshold stays, so two proposals sharing at most a tenth of the
  smaller footprint may both show. The admin browsing a turn sees only that turn's chosen proposals, their own losers
  off. A path and an object never conflict (Eric, 11/21 19:54: "make it so paths and objects can't conflict with each
  other in the top proposal ranking"): a walkway across a plaza shows both, whatever they share; path against path and
  object against object compete as before. This morning's rules, everywhere the app chooses (Eric, 11/22 09:59, 10:25
  and 11:10: the live map, Top proposals, and so every placement and the voice's, as well as /final/): a removal
  competes with other removals only, never with a path or an object; two proposals with the same name never conflict;
  and a downvoted proposal (its votes, every turn counted, one per person, below zero) never blocks: it is placed last,
  only on ground nothing else holds. One constant each to go back (`PATHS_AND_OBJECTS_COMPETE`,
  `REMOVALS_ONLY_AMONG_THEMSELVES`, `SAME_NAME_PROPOSALS_COMPETE`, `DOWNVOTED_PROPOSALS_BLOCK` in
  `45-choose-the-top-map/05-define-the-contract.ts`). Verify: `45-choose-the-top-map/40-find-the-collisions.test.ts` (production's 104 proposals of 11/21),
  `check-it-works/68-check-the-phase-view.test.ts` (`PHASE_SNAPSHOTS`).
- Undo and redo that fly to the spot and show the change. staged. Verify: `87-undo-shows-it.mjs` (on the real GPU).
- A reload takes nothing (Eric, 11/21: "I can't undo, and I lost the modal that said vote on the nearby proposal instead"): this tab's camera, grab or pointer and the armed Add type, the nearby proposal's offer, the undo and redo stacks (an entry whose row is gone is dropped) and the panel's trail come back as the page starts; a build waits for a suggestion, an edited card, an armed tool, a drag or the voice, and comes at most once a minute. staged. Verify: `check-it-works/94-keep-the-session.mjs`.
- Accounts: the logged-out state kept per browser and carried into a new account. staged since 11/20 (below).

## The 11/20 round: one bar, sign-in, admin mode, the testers' fixes (on staging; production waits for "ship it")
Contract and results: exit12n-panel/contract-2.md, results-admin-round.md, results-c2.md, results-r.md, ops/.
- One bar (Eric, 11/20–21): capped at 390 px at every viewport; City Edit's inline mark, the map name, hamburger,
  Add and microphone are the same 44 px control in that order. Add's word disappears before the map name on a narrow
  phone; City Edit opens `https://cityedit.org` safely in a new tab. Every other control is a worded row of the hamburger,
  which is a view of the panel; the dock is gone; the
  map keeps one cluster (zoom, Home, Show where I am); the trees-and-buildings switch reads "Show existing objects";
  phones have Undo and Redo. Riverside is as it was (`oneBar` off). staged. Verify: `90-keep-one-bar.mjs` (the layout at
  320, 360, 390, 768 and 1280 px), `84-keep-one-panel.mjs`, `38-open-on-a-phone.mjs`, `28-undo-and-redo.mjs`. `44-keep-the-controls-still.mjs`
  (the 11/16 rules for the dock) is retired on Exit 12N, where it says SKIP; it still holds Riverside's page.
- Sign in with Google and Log out; signed out, an offer under the bar on every load (Not now puts it away until the
  next). staged; waits on the Auth0 application allowing staging's callback (70-deploy-the-prototype/README.md).
  Verify: `89-sign-in-as-admin.mjs` (a local stack with the stand-in sign-in).
- Admin mode for the addresses in `EXIT12N_ADMIN_EMAILS` (a verified Google address; the server decides on every
  call): an Admin section of the account view (since 11/21), on by default; a debug panel (phase, objects placed, votes cast, user id); a trash beside every
  proposal whose delete Undo reverses with its votes. staged; no admin is named yet. Verify: `89-sign-in-as-admin.mjs`,
  `40-vote-on-proposals/44-remove-as-admin.test.py`.
- Sizes (Brook 5, Morwenna 4): every type has a smallest and a largest size (`40-vote-on-proposals/proposal-sizes.json`),
  held by the page and by the API; a proposal stored before the limits is left as it is and can still be moved. A change
  of type keeps the size set (Brook 3). staged.
- Surfaces and ground (Brook 1, 2, 4; Morwenna 3): draped surfaces no longer fight for depth, the ground no longer
  shows through a road at a berm, objects stand on a slope instead of sinking. staged. Shots: exit12n-panel/render-fixes/.
- One winner where surfaces overlap (Brook 1 and 2, 11/21): a proposal's draped surface (a widened sidewalk, a lawn, a
  bike lane) lies 20 cm over the ground, over everything the streets lay there (sidewalk and median tops 18 cm, curbs 15,
  markings 8: at 8 cm it lay under the sidewalk it widened, was cut by the curbs and crossed by the markings, in patches
  that moved with the angle), what stands on a lawn stands on its surface, and a court or a plaza is drawn after every
  draped surface so it shows over a lawn or a path. Verify: `npx vitest run 40-vote-on-proposals/15-model-each-proposal`;
  a 10 m widened sidewalk round a U-turn over a pavement, from four sides at `distance=22`.
- Overlap you can read (Morwenna 10, 11/21): the selected drawing's draped surface, and the one under the pointer, lie
  over the others of their kind (a path still over a lawn, the highlights over both); only the draw order changes, nothing
  moves or changes colour. Verify: `npx vitest run 40-vote-on-proposals/15-model-each-proposal` ("lie over the others").
- A grey 3D person on the map at the middle of the view (a Street View pegman's outline, the same on a desk and a
  phone; `?marker=camera` stands it under the camera instead), and no person in the corner (Eric, 11/20); Escape leaves Select
  several, so a drag pans again. The figure keeps its true 1.75 m at every zoom, never scaled up when far out (Eric, 11/21). next staging ship. Verify: the tests beside `20-show-the-ground/73-*`,
  `85-pick-several.mjs` ("Escape leaves Select several").
- Staging holds a copy of production's proposals and votes (`70-deploy-the-prototype/65-copy-production-to-staging.sh`;
  production is only read). With them a newcomer at phase 1 opens on an empty Top ("Phase 1 of 29"): Eric's call below.

## The 11/21 left-panel pass (Exit 12N only)
- The panel is a floating left-hand window below Exit 12N's one-row bar (and a margined bottom window on phones), with
  its reserved suggestion slot above the current view. The row is compact City Edit logo, Menu, Back, Forward, Undo,
  Redo, Add and profile; voice moved to the map cluster. Signed out and signed in both show the person icon (opening
  Sign in or Account); Account has editable name, Mine shortcut, Log out and, for the admin, the Admin section. `barWordsAt` sizes
  all controls at 320–1280. Riverside also has the compact first mark, retaining its remaining bar and dock. Local
  preview: `preview.md`. Verify: 71's unit test, then locked 84/89/90 browser checks.

## The 11/21 panes pass: one system for the menu and every pane (Exit 12N only)
Eric, 2026-11-21: "redesign of the Hamburger Menu to have clearer visual hierarchy and sections ... redesign the panes
to all look the same ... consistent visual hierarchy and sectioning". Riverside has no panel and is as it was.
- One window, and everything opens in it: Menu, Top proposals, a proposal, several selected, Sign in or Account,
  About this map, How to move the view. Each has the same header: its title, EXIT 12N on the title's
  line (it gives way to a long title), and the close, an X at the far end. Back and Forward are the bar's.
- One view is open at a time. Opening one replaces the one that was there; the X (and Escape) always shows the bare
  map, from every view, on a phone and on a desk, and nothing reopens by itself. The history is a list of visited
  states and the bare map is one of them: Back after an X reopens the view that was closed, then the one before it;
  Forward goes the other way, and a view opened from a past state drops what was forward. Back and Forward (the bar's)
  are dimmed, never hidden, when nothing is that way, and skip a proposal that no longer exists. Tapping the empty map
  deselects, and that closes the proposal's view like an X. (Eric, 11/22: no view opens by itself on a load any more, the Sign in view included: the first entry is the bare map.) staged. Verify: open Menu, Top proposals from it, X (the map is bare), Back
  (Top proposals), Back (Menu), Forward, Forward; `84-keep-one-panel.mjs` ("History of states") and
  `90-keep-one-bar.mjs`.
- A view is sections and rows and nothing else (`20-show-the-ground/78-build-a-pane.ts`, look in
  `79-style-the-panes.css`): a section is a quiet label and its rows, 16 px before it and none between its rows, no
  line between two; five rows of one layout (go, do, switch, value, proposal); controls are the only things with a
  line round them. Four type sizes, three inks, one accent (links and a view's primary action); the family swatches
  are data. "On" is said one way, the drawn switch; my vote in a list is a word.
- The menu is five named sections in the order a newcomer scans (`68-order-the-menu.ts`): You (one row: my name, with
  Sign in or Account), Make (Add a proposal), See (Top proposals), Colours (the key), Help and about (How to
  move the view, About this map, the download), and the build line last. The list of every proposal left it for Top
  proposals (All proposals, with the eye that hides one; the menu parks its slot hidden, so 86 shows it when Top proposals takes it, `seatTheListSlot` in 84). Select and move, Select several and what shows on the map
  left it for the bar's second row (below).
- The bar has two rows (Eric, 11/21: "enlarge City Edit, shrink the buttons to squares"; `71-keep-one-bar.ts`, in the
  top left inside a 390 px cap). City Edit's mark stands across both rows at its aspect ratio; every button is one
  square of 32 px or more with 4 px between any two, except Add. Row 1: the menu, Back, Forward, Undo, Redo, the
  person (rightmost). Row 2: grab (select and move), the pointer (select several), the microphone, the eye, then Add
  (Eric, 11/21: "bring the plus down one row, and expand to a rectangle with 'Add' so that it aligns with the top row
  buttons"): a rectangle of two columns holding the + and the word, ending where the person ends, so the two rows are
  the same width. Where the rectangle cannot hold the word it shows the + alone; armed with a type it shows the + and
  the type's icon, as before. Grab and the
  pointer are one choice, the chosen one pressed (`66-choose-how-to-select.ts`; they keep the ids `tool-select` and
  `dock-select-several`). The box a drag draws in select several is a thin solid white line with a faint white fill,
  as the Mac draws its own, not a dotted line. The eye opens a dropdown (`67-pick-what-shows.ts`, Eric, 11/22: "like the Add dropdown"; it is
  the Add menu's own dropdown, `65-drop-a-menu.ts`): Trees, Buildings, Others' proposals, Mine; bridges have no switch of
  their own, the Buildings switch shows and hides the decks and piers with the buildings. It closes by the eye, Escape and a
  press anywhere else, as Add does, and has no X. Everything is on at a first visit (Eric, 11/22: buildings too; a visitor's
  own switch press is kept), and nothing is open at a first load: the bar and the map, on a desk and on a phone; a link
  that names a view (?panel=, ?p=) still opens it.
- Who I am is one view (supersedes the Mine shortcut above): signed out it is Sign in (one button, no sentence of why)
  and opens by itself once a load (a phone: in peek); signed in it is Account. Both hold my name, changed in place, and
  my votes; Account adds Log out and, for the admin alone, an Admin section (Eric, 2026-11-21: "it's just my account panel if it's me"): the mode's switch, the turn stepper, Show every proposal and Debug, always there while signed in as admin; there is no separate Admin view, and `?panel=mine` and the old `?panel=admin` land here.
- A proposal: the window's title is its name; then what it is, its family and author, then one line: − (plain), the count,
  + (in the accent), Share (a chain), Copy (two sheets) and Details (a > that turns down when open), all five the one
  button class built by the same function (`voteHtml`'s `more`), each an icon with its word as title and label, every one
  the bar's square (Eric, 2026-11-21, 19:41: "same as the - / + buttons ... so that they could appear on mobile ... on
  same line as the - / +"); the tally's words follow on the line, or fall to the line below when they do not fit beside
  the buttons, never the buttons; Previous and Next, where there are any, keep a row of their own. Behind
  Details What it is, People, Other proposals here. On a phone Details opens below that line inside the sheet, which
  keeps its closed height (raised to 45% of the screen when it was lower, so some details show) and scrolls them; on a
  desk the window grows to its max height, then scrolls.
- Top proposals: a visitor has no control that moves between phases (R8): one quiet line says where they are, and an
  empty list says what to do; the admin has the stepper and Show every proposal in a section at the view's foot.
- One strip directly under the bar, as wide as the bar and in its plate (`20-show-the-ground/81-keep-the-strip.ts`),
  always: the status notices (Connecting, Signed in, offline, the drawings not saved yet, Undo), each one line, the
  newest first and gone when their condition ends, then at most one suggested action. The window starts under the strip
  and moves down and up as it grows and empties; the map does not move; a phone's sheet stays at the bottom.
- The suggested action (`30-draw-proposals/68-show-the-suggestions.ts` gathers, 67 chooses) shows with a pane open or
  not, on every view, with an X that closes it for the session: "Vote on <name>" with + and − when a
  proposal is visible to this visitor in their turn and not yet voted by them (the + and − are the proposal's own vote
  path), else "Move to a hotspot X m away" (X to 10 m under a km, "1.2 km" above; Eric, 11/21) with one button that flies there; for twelve seconds after I place an object near someone's (any
  kind; the gap between the two footprints no more than `LINK_NEAR_M` = 10 m or my larger side if that is more, whatever
  their shapes and turns; only what my turn lets me see; Eric, 11/21: "I never get a suggestion to link a vote"), that
  proposal's offer, one box with its two answers, "Link my vote" and "Downvote it", and one X ("Keep mine"), ahead of any vote
  in view; the downvote casts my − on that proposal (one Undo step) and selects it, which opens its view.
  One thing is proposed at a time (Eric, 12/26: "suggestions pile on instead of replacing previous"; `OneOffer` in
  `20-show-the-ground/81-keep-the-strip.ts`): the first visit's welcome, a line with an Undo, a placement's offer and a voice
  question share one place, and a new one takes down the one before; the suggestion that comes by itself waits until the place is
  free. Its X brings no other: nothing is suggested by itself for the rest of the visit, and only a new placement near another
  proposal brings its own offer. The one that follows the welcome waits until the press that
  closed it is over, so nothing moves under a press. Verify: `check-it-works/86-suggest-instead.mjs`, `93-keep-the-strip.mjs`.
  A vote suggestion also has an Open proposal button after its + (Eric, 11/21: "instead of "go to proposal" ... a button to "open proposal""; id `suggest-open`, title and label "Open <name>", the arrow-leaving-a-box glyph, the bar's square size): it takes the Top list row's own path (`visit` in `30-draw-proposals/86-visit-the-proposals.ts`), so the proposal's view opens, the object is selected and the camera goes to it by the usual centring rule. The go-elsewhere and nearby-proposal suggestions have none. Once the view is open the proposal is the view's own and the suggestion leaves the strip (the next may come). Not run in a browser by the worker. Verify: `check-it-works/93-keep-the-strip.mjs` (its presence).
  The map outlines what the suggestion is about. Its words are the panes' sentence type, its quiet line their hint, its
  X the panel header's close, and its vote the proposal view's (− on the left, the count, + on the right, one
  function, `voteHtml` in `20-show-the-ground/78-build-a-pane.ts`); a notice and the suggestion never share a box.
  empty list says what to do; the admin's stepper and Show every proposal are in the account view's Admin section, not here.
- Suggested actions stand in the window's slot, between its header and its view, on the views about the map
  (`30-draw-proposals/68-show-the-suggestions.ts` gathers, 67 chooses): a proposal in view I have not voted on, drawn at
  random (every eligible one equally likely whatever its votes; the draw holds still while it is eligible, also through a
  reload: `67-hold-the-pick.ts`), else another area with proposals, and for twelve seconds after I place near someone's object only that
  proposal's two answers, one box at a time (link my vote, then downvote it; each with its X, "keep mine" when both are closed). The one box is drawn whole; the
  map outlines what they are about; a phone's peek shows the first on one line.
- A newcomer at turn 0 is shown nothing of anyone else's anywhere: the list of every proposal holds only what the
  visitor's turn allows (40's `eligibleRows`), and each empty list says what to do (Top, My votes).
- A row shows a proposal as the map does: the pin's head in the family's colour with the type's icon (56's `rowPin`).
  The conditional vote's circle is on for Exit 12N: a linked vote's word wears the pin's + in a circle's outline. The word carries the number of linked votes behind it: "(+) 1 linked", "(+) 2 linked" (the tally's count, at least my own vote); its hover and screen-reader words begin "1 linked vote" / "2 linked votes" (Eric, 11/21).
- Small rules of the window: the Sign in view does not open by itself over a shared link to a proposal; an address that
  names the person's other view lands on the right one; a name being typed survives a redraw; Select several, turned
  on from the menu, takes the Select tool; the one switch for trees and buildings together keeps its row and its id.
- A flight frames a proposal in the map the window leaves: at its right on a desk, above the sheet on a phone (the
  shift's sense had been reversed; 80's test projects through the rig's camera). The Sign in view that opens by itself
  on a desk stands over Top proposals. The map's cluster stays on a phone (a leftover rule hid it).
- Verify: `npx vitest run 20-show-the-ground/78-build-a-pane.test.ts 20-show-the-ground/68-order-the-menu.test.ts`
  and each view's own test (`paneFaults` holds a view to the system's parts), then checks 84 to 90 on an isolated stack.

## Open decisions for Eric
- Rectangular footprints (`rect` + lengthM) for courts and pits instead of the square outline (the places are listed in
  the 11/1 parkitecture report); until then the square is the outline and the stamp, the model paves the true rectangle.
- Hatch the court slab itself for a removal (needs a hook in the court object); fade a removed or moved tree's own
  instance; move a walk path with the pointer (verified only through the tools API); the existing-thing panel's proper
  home in the drawing chrome (today a bridge card in the rail).
- Carry census tree ids and OSM ids through 15-scan so change proposals stop deriving ids.
- The ground lettering looks doubled and jaggy in headless shots (62-letter-the-ground's text atlas): check on a real GPU.
- A slimmer client copy of streets.json (footways and ids only, gzipped) to bring the data payload back under 16 MiB
  (17.29 of 18 MiB after the rails).
- Audit findings deferred with a reason (fix-plan.md in the lead's state directory): A-12 ip-counted vote naming (only
  with VOTE_COUNT_IDENTITY=ip), A-13 a legacy schema without its ledger, A-15 a server-side 4 Hz ghost cap (a 10/s abuse
  cap exists), O-07 a source outage shipping different data (data frozen until 11/9), O-08's data-hash part, O-12 step
  15's fixed box; plus a shader warm-up, preset pictures on the main renderer, a shared model kit for ghosts, the
  lettering's height from the street surfaces, happy-dom for DOM tests.
- Strict pavement vs the 3 m margin for the "returned" polygon (now superseded by the wider wedge; the pavement
  polygon is kept in easement.geojson as kind "returned").
- "NYC DOT roadway strip through Riverside Park" rather than "NYSDOT easement" in CB9 materials.
- Contact DOT Community Affairs for the bridge number and repair scope before 11/9.
- City Edit's tree models carry no licence note of their own.
- A Cloudflare token for Clef; an Auth0 application for the exit12n origin (11/20: the tenant's City Edit application
  needs staging's and production's callback URLs added, or an application of its own).
- 11/20: what a newcomer's first view shows once phases ship. With the real data the top map at phase 1 selects nothing
  (phases 1 to 4 are empty, the last selects 11 of 97), so someone who has placed nothing sees an empty map until they
  press Show all or step the phases. Open on the last phase, or on Show all?
- 11/20: the admin's address (EXIT12N_ADMIN_EMAILS) is unset until Eric confirms it.

- Faster finished-map loading (Eric, 11/21): Exit 12N measures nearby boundary edges instead of projecting every candidate edge at every texel; distance textures remain bit-identical, and Riverside retains its existing build. Verify: `26-measure-nearby-edges.test.ts`, production phone/desktop five-sample startup measurements.
- Smaller height downloads (Eric, 11/21): production Exit 12N grids use lossless two-dimensional differences before gzip; every source height survives exactly. Riverside and source data are unchanged. Verify: `25-pack-height-differences.test.ts`, production five-sample startup measurements.
- An icon for every type, on a pin, at every zoom (Eric, 11/21: "The circles for zoomed out proposals look a bit ugly. And disappear when I zoom in, shouldn't. Instead use icons for each ... not a black background circle ... more like a pin"). 101 types, 100 drawings in one set (24 px grid, one stroke, read at 16 px); the pin takes the family's colour from the key; selected, my vote, a conditional vote, faint and stacked are told by the pin. Places, paths and changes all wear one; crowded pins stand in one with a count; a tap selects. One 2D canvas over the map, no extra WebGL draw call. Riverside wears them too: its five report types have icons. Verify: `56-design-the-pins.test.ts`, `57-pin-every-proposal.test.ts`, checks 80 and 92 (the sheet). Not on staging or production.
- Voice mode keeps the microphone where it is, and every button is one family (Eric, 11/21: "when I click voice mode, I would like the voice icon to stay anchored ... just a new one to pop to the middle ... in fact do a pass to make all buttons have similar branding / style"): the microphone stays in place, pressed, and mute, send and leave stand in the middle of the map, drawn from the same button as the bar's and the cluster's (20-show-the-ground/66; 44 px, 18 px icons, 4 px corners, the plate's look). The words buttons of the plates, the notices, the voice line and the tip line share its corners and hairline, and the one primary is the accent's hairline and ink (while voice mode is up, Send is the one on screen). Riverside shares the stylesheet and so the corners and the primary.

- Exit 12N phones retain the random tiled ground textures without fetching or sampling the aerial photograph (Eric, 11/21). Desktop retains its photographic classification and detail; Riverside is unchanged.

- Exit 12N phones merge flat terrain patches within a tested 5 cm height tolerance; original support heights remain unchanged (Eric, 11/21).

- Exit 12N omits off-board place labels and names that would need an ellipsis (Eric, 11/21).

- Exit 12N no longer draws faint cyan marks beyond the board: shader distances stay continuous outside the coarse field (Eric, 11/21).

- W 125th Street and Saint Clair Place are whole local road corridors on the restored board, with on-board voice destinations (Eric, 11/21).

- Phone ground simplification retains shared edge vertices to prevent seams and runs off the main loading thread (Eric, 11/21).

- Ground behind Saint Clair Stairs closes the first view's background cut, within the measured 150 kB / 3% phone limits (Eric, 11/21).

The latest-phase opening and its automatic follow-up fix are superseded by the 11/21 turn rules R1/R9: newcomers start at turn 0 and no latest-phase override is installed. Placement Undo/Redo follows the visitor's own turn.

- Exit 12N's renderer and picker share immutable startup downloads instead of fetching the larger restored site/street data repeatedly; each reader still gets its own data, and failed downloads retry (Eric, 11/21).

- Exit 12N production JSON downloads use lossless gzip copies; early metadata and later readers receive the exact original data, with no geography or picture change. Development and Riverside keep their existing transport (Eric, 11/21).

- Exit 12N production street buffers group matching bytes before gzip and restore the original buffers before drawing. Every vertex, triangle, class and delta survives unchanged; prefetch uses the packed filenames (Eric, 11/21).

- Exit 12N bridge coverage skips distant deck polygons and stops once the existing 10 m threshold is satisfied, preserving all bridge/deck choices while shortening startup (Eric, 11/21).

## The 11/21 linked-vote rules (integrated locally)

Suggestions share one format: vote on one eligible proposal in the viewport, drawn at random and held until it is answered, closed or out of view; if none is visible, visit another part of the map that holds proposals; then, before them all, a placement's nearby offer, one box with two answers: reciprocal linking and a downvote. The pure chooser and callbacks are ready for the panel's slot.

Reciprocal linking makes both votes conditional in one API transaction (my separate + on each is replaced by a linked one in the same write, so the placed object is never without support and is never withdrawn: it persists as 0 + 1 linked, "1 linked"; my turn does not move; Undo restores my + before it takes the linked votes off) and preserves zero-cast proposals in the feed, map, lists and admin. Accepting the placement's offer to link then selects the two objects, mine first, and the linked proposal's view opens (Eric, 11/21). Undo restores prior votes (it does not change the selection). Verify: `check-it-works/86-suggest-instead.mjs` (Link). A selected proposal displays all eligible linked support, once per person; direct votes still take precedence outside an explicit link action. Tests: step 45, suggestion chooser, drawing state, vote API and check 88.

Conflicting top-map ties go back to the spec's search (Eric, 11/21 16:53, replacing the visitor draw of 13:00): among tied proposals that all overlap, each is tried in turn, linked votes cascading as members win, and the map that shows the most votes wins, then the one with more proposals, then the earlier proposal. A placed proposal's shown count includes its pending linked support, so that support decides a tie only by adding to what the map shows. Every visitor at the same turn on the same data sees the same map: no browser id reaches the choice. Tests: step 45 (the spec's worked example, a brute-force search of the definition, the timing gate) and check 88.

Turn rules (2026-11-21): newcomers start at turn 0. Placements advance a turn, placement Undo goes back and Redo advances again; unvoting does neither. The map admits own placements and other people’s earlier placements, ranked using votes up to the viewed turn. Only admins have turn navigation or Show all. The backfill is migration 101, with a read-only local rehearsal command.

- Exit 12N group selection takes precedence over an overlapping box handle, so tapping a neighboring proposal adds it to the selection on a phone (Eric, 11/21). Verify: check 85.
- A clicked object comes to the centre of the screen, not the top (Eric, 11/21: "move them to the *center* of screen"): a visit puts the object's focus at the screen's centre on a phone and a desk (the desk's left window and a phone's short sheet leave it uncovered); only where a pane covers the centre (a tall sheet, a wide window) does it go to the centre of the map left over, so it is never hidden (30-draw-proposals/80).
- Clicking a path does not centre the whole path (Eric, 11/21: "just center on closest point on the path to the viewing angle"): the camera keeps its zoom and heading and brings the point of the path nearest where it is looking to the centre of the screen; if that point is already in the middle fifth, it does not move. A path's row in a list does the same (30-draw-proposals/80, 86).
- Taking your vote off an object you placed asks first (Eric, 11/21: "hitting plus on an object you just placed should say \"Remove your vote?\""; "it should have shown it on an are you sure pop-up where the buttons were wide enough to show the text"): the + on your own object, or on one not saved yet, opens an are-you-sure pop-up (`20-show-the-ground/82-ask-are-you-sure.ts`, the page's own dialog, no browser one) centred over the map on a desk and a phone, above the sheet, the page dimmed behind it. "Remove your vote?", one line of what happens (the object you placed is hidden with it; dropped if it is not saved yet; or only your + goes when others are for it; Undo brings it back), and two worded buttons at the bar's button height, wide enough for their words down to 320 px: Keep (focused, the default) and Remove (the action, in the accent). Remove does what the + did before (your + goes, the object is hidden, one step of the history: the bar's Undo, #undo-action and its key, brings it back with your + exactly as they were however long after, as long as it is the step to undo; Redo takes it away again; the notice's Undo is a shortcut for the same step while the notice shows); Keep, Escape and a tap on the backdrop leave it, and focus goes back to the +. The − and Backspace / Delete are as they were. Verify: `82-ask-are-you-sure.test.ts`, `60-show-the-drawing-chrome.test.ts`, check 24.
- A proposal you voted for shows toggled in the view of linked proposals (Eric, 11/21: "If I already voted for something, it should appear toggled in all link proposals. Untoggling should unvote it, retoggling should vote as linked"): each row's switch in the joint view is on for a direct + as well as a linked one. Switching it off takes your vote back, direct and linked; switching it on casts a linked vote (it counts if a partner wins), never a direct one, and clears a − of yours first. "Vote for all together" reads the same way: it says "Take back my votes" once every row is on. Verify: `64-word-my-votes.test.ts`, `43-join-the-proposals.test.py`.
- The view of linked proposals says as much on a phone as on a desk (Eric, 11/21: "The multi-selection linked proposal doesn't have enough info on mobile. please fix / optimize"): the sheet peeks, and the peek used to hide all but the "Vote for all together" button, so the members were one drag away. Now the peek shows the whole view: the button (the bar's height, the sheet's width), then "Selected", one row per member (pin, name cut with an ellipsis and whole in its title, count, "linked" mark, switch) and a last row, "Total", the members' counts summed. The sheet is as tall as that, at most 60 vh; more members than fit scroll inside it. Verify: `64-word-my-votes.test.ts` ("the joint view on a phone").
- Place here (Eric, 11/21: "just put it where the blue guy is"; was "Put it where I'm standing"): the armed type goes where the blue figure stands, the view's focus, with no location asked and the usual refusal outside the editable area. With location off the line says only "Location is off for this page" and carries the location button (the cluster's icon and action); pressing a location button flies the view, and so the figure, to the phone's position, so Place here then places there. Not run in a browser by the worker. Verify: `90-keep-one-bar.mjs` (the button's place), `41-find-me-on-a-phone.mjs` (denied).
- Two shorter sheets on a phone (Eric, 11/21: "show fewer top proposals on mobile too please", "make the menu smaller too"): Top proposals shows five rows and the note under them, the other five a scroll inside the list (84's PHONE_TOP_ROWS; a desk keeps ten); the menu's sheet takes at most 40% of the screen's height (68's MENU_SHEET_VH), its rows the bar's button height, its sections closer, the rest scrolling inside it, nothing removed. 61 publishes both as --top-rows and --menu-sheet-max; 79 holds the sheets to them. The five and the 40 are the shepherd's reading of "fewer" and "smaller". staged, unverified in a browser. Verify: open Top proposals and the menu at 390 px: five rows, then a scroll; the menu under 40% of the height; checks 84 and 90 count them.
- Voice: a spoken placing with "here" (Eric, 11/21: "figure out why I didn't place the basketball court with my latest voice input on localhost"): "place a basketball court here" asked the phone for its position, a laptop on localhost had none, and the refusal line faded after 5 s unread (the log of that turn held one decide and no place lookup, which is what "here" does). "Here" is now where the blue figure stands, as Place here puts it, with no location asked; the one tap still puts it down. Off the editable area, a line says to move the map onto the park. A confirmation nobody taps says "Not placed: no tap within 10 seconds. Say it again, then tap Confirm" instead of vanishing. The preview's local decider (no model) picked the add at 0.6 for every phrasing; a basketball court already on the map does not swallow it. Not run in a browser by the worker. Verify: `npx vitest run 65-speak-to-the-map`, `76-find-a-place-by-voice.mjs` ("here" cases rewritten, not run).
- Voice mode's words (Eric, 11/21: "make the font smaller and italicized, and not have drop shadow like that"): the subtitles and the note under them are the panes' small size (`--font-secondary`), italic, no text shadow, on the page's plain background (`--paper`) as the voice line is. Not run in a browser by the worker. Verify: `npx vitest run 65-speak-to-the-map/45`, `43-speak-in-voice-mode.mjs` (the subtitles' look, updated, not run).

## The 11/22 iPad pass: one layout rule for every size
- Everything right at iPad sizes and while a window is resized (Eric, 11/21: "make sure that resizing to ipad would look good for everything"). done locally, not on a real iPad. One function says which layout a screen gets (`20-show-the-ground/63-choose-the-layout.ts`): the phone's sheet under 700 px, the desk's window from 700 px, so every iPad has the window upright and turned and half an iPad's screen has the sheet; under a finger the bar and the window are 470 px wide with 44 px squares where the screen has 486 px (a phone keeps its bar). The sheet and the window end above the on-screen keyboard; a held press shows a control's words; sliders are 44 px to the touch; Add's list stays on the screen. Check: `check-it-works/99-fit-every-size.mjs` (820 x 1180, 1180 x 820 and the two widths either side of 700, with touch and with a mouse); the map's own gestures at an iPad's size: `39-steer-on-a-phone.mjs --device "iPad Pro 11"` (not run on 11/22).
- One look, held by a test (Eric, 11/21: "clean the styling / make things consistent"): every named value of the look is a token in one block at the top of `20-show-the-ground/90-style-the-page.css`: four type sizes (22, 18, 15, 11; a finger's title 16 and quiet 12) and two weights of the one typeface; black, white and greys with the one accent; one plate (its background, blur and line, no shadow); one corner; the bar's square for every button (the bar publishes `--bar-square` on the page's root: the map's buttons, the window's, the strip's, the pop-up's and voice mode's are all that high, an icon alone the square, a worded one as wide as its words and never cut); one icon box and one stroke on screen, and Undo, Redo, Add's +, Place here, the type's caret, the two shapes and every X are drawings of the one set (`PANE_ICONS`), not letters. One hover and one pressed look (filled with the ink) in the bar and the window; text is greyed by an ink, not by opacity; what cannot be pressed has one dim. Notices are the body size, a failed line strong and a busy one quiet, with no second colour. `20-show-the-ground/89-keep-to-the-tokens.ts` lists what a stylesheet writes outside the tokens and its test expects none. Riverside's older chrome keeps its own values of the same names (one block). Seen in headless Chromium at 390, 820 and 1280; not on a real phone.
- Every button has square corners (Eric, 11/22: "buttons must be square, not rounded"): the one radius token (`--pane-radius`, 90-style-the-page.css) is 0, and the guard test 89 holds it. Windows, plates and the map's round marks are unchanged. done locally
- Log out for everyone, and Sign in with Google beside the name (Eric, 11/22: "a way to log out", a "Sign in with Google"
  button on the account page so he can sign in with his admin account, and keep the account that is just a name): the
  person's view ends with Account: Log out whether signed in or not. An account's Log out ends its session on the server,
  at once; a name only's asks first, with the are-you-sure pop-up ("Log out?", "What you placed and voted stays on the
  map, but this browser can no longer change or undo it.", Log out or Stay), and asks the server nothing. Either way the browser then forgets who it was (its voter id, session, chosen
  name, whether it was asked, admin mode: `forgetThisBrowser` in `30-identify-the-voter.ts`) and loads again as a new
  visitor, and a reload stays so. Nothing is deleted: an account's proposals and votes come back when it signs in again;
  a name's stay on the map under that name, though this browser no longer acts as it. Sign in with Google is first in
  the view wherever the API can sign in (absent where `/api/auth/session` says it cannot: production until its Auth0
  settings are deployed), and it is the full width of the view: the view's square-button rule had made it read "wit".
- Who is an admin on production (Eric, 11/22 10:13: every sphericalharmonics.org address): an account signed in with
  Google whose address Google marks verified and whose domain is exactly one of EXIT12N_ADMIN_DOMAINS (production:
  sphericalharmonics.org), or whose verified address is on EXIT12N_ADMIN_EMAILS. Never a name, a typed address, a
  header, the local stand-in's ?fakeEmail= on a deployed API, an unverified or padded address, a subdomain or a
  look-alike. `is_admin` decides, on the server, on every admin request; the page never grants it. It takes effect the
  moment sign-in is on.
- The location button on a wide fix (Eric, 11/22: "always go to his location"; an iPad without GPS often answers to
  within a kilometre): past 300 m (APPROXIMATE_FIX_M) the map is centred on the position all the same and the status
  line says "Your position is approximate, to within N m: the map is centred on it"; only past 2000 m (VAGUE_FIX_M, 300
  until then) does it say the fix is too wide. A fix whose centre falls just off the drawn area but whose circle reaches
  it (Eric was refused at W 116th St and Riverside Drive, 70 m inside the south-west edge) is centred on the nearest
  point inside, also said to be approximate. Off the drawn area beyond the fix's reach it still says "You are outside …"
  and the view stays. The page's own question at opening moves nothing on such a fix.

## The 11/23 batch: a waypoint's drag before the map's pan
- A drag on a path's waypoint moves the waypoint, never the map (Eric, 11/23: "dragging a path waypoint is interpreted as
  panning the map. Fix the drag hierarchy so waypoint drags take priority"). In Select a press within 22 px of an end or
  a bend on a touch screen (10 px with a mouse) of a path I may reshape takes that waypoint, whether the path is selected
  or not, before a pin, an object or the ground there; before, a press on the dot itself, just below its kite, or on a
  path not selected went to the camera. A press on the selected path's body bends it there, as its "Drag to bend" says;
  the body of a path not selected still pans, and its hover and touch cues no longer offer "Drag to bend". A tap on a
  waypoint of a path not selected only selects it (its bend stays). A grab stops a flight (Previous, Next, the location
  button) where it is; a double-click on a waypoint does not recentre; a second finger is the camera's, putting the path
  back as it was. Someone else's path pans unless it is selected on a desk (then its waypoints are reshaped into a fork,
  as its kites already were). Verify: check 96-drag-a-waypoint (mouse, and `--touch` at 390 × 844).
## The 11/23 pass: colour and the Add menu by the neighbour a thing helps
- Recoloured by person (Eric, 11/23: "recolor Exit 12N: group by type of neighborhood person it helps instead of object type"): every kind
  of proposal has a persona, the neighbour it helps first at the site (personas.json, v1: 51 personas in six groups, each of the 101 kinds
  with its personas in order; personas-exit12n.json, the picker's file, says which 42 of them Exit 12N has; Riverside has all), and takes its group's
  colour: Getting around blue, Daily regulars vermillion, Players purple, Gathering yellow, Nature and water green, Heat and rain sky blue
  (the Okabe-Ito set, told apart under protan, deutan and tritan simulation by a test). The object's footprint and outline, the path, the pins
  and their row pins, the lists' swatches and the card's quiet line all take it; the colour key names the groups; the court models keep the
  courts' look. The unresolved create-your-own stays grey (Other). A proposal saved under the old family colours is read in its group's.
  The heat's families are as before.
- The Add menu by person (same words): the top level is the six groups, then the people (Dog walker, Cyclist, Climber ...), then each kind
  under the person it helps first, objects and paths together. A phone's first view is the six groups, shut. The search finds a kind by its
  name and then by a person's name ("dog" finds the Dog walker's kinds). "Unhoused neighbour" is kept out of the menu, the key and the search.
  Riverside's own list is grouped the same way. Check 62.
## 2026-11-23: Vote mode (not shipped yet: branch votemode-2026-11-23)

- Vote mode (Eric, 11/23: "redo it as the final turn, showing all proposals so people can vote on everything"): a
  switch in the hamburger, under Add a proposal and Top proposals. On, the map shows the final turn: every proposal,
  each open to + and −, with a line under the bar ("Vote mode: all 104 proposals", Leave). Nothing new is made while it
  is on: Add is dimmed and says why, and the voice's "add" is refused. The address carries `?mode=vote`, which is the
  link to it (what /final/ can point at).
- What shows has a fifth switch, "Top proposals only": on (the default at one's own turn, as before) the map is the top
  map; off, every proposal the turn lets the visitor see. Entering Vote mode turns it off, leaving turns it back on. In
  Vote mode with it on the map is exactly the top map at the final turn, the set the static page at /final/ showed.

## 2026-11-24: Export CSV, Sinkhole and Rain Corps, the Add menu two levels at most (not shipped yet: branch riverside3-2026-11-24)

- Export CSV (Eric, 11/24): a row in the hamburger, under the GeoJSON download, on both apps. It downloads the proposals the
  visitor sees on the map, one row each: id, type, persona, object or path, name, note, lat and lon (a path's start and end),
  votes for, against and net, author, when placed, and the link that opens it. Check 63.
- Riverside's catalogue gains "Sinkhole", a report pin with a photo, and its ponding report is now "Flooding or ponding (Rain
  Corps)", after the Riverside Park Conservancy's volunteer program that photographs flooding after storms (the id stays, so the
  reports already made are this type). Riverside has twelve kinds; the voice knows both.
- The Add menu at most two levels (same words): the people, each opening to the kinds they are served by first, and the kinds of
  a person with fewer than three on their own in the first level; every kind row has an object or path icon at its end. A menu
  of twelve kinds or fewer is one level: Riverside's. A desk shows two columns (one for Riverside), a phone the first level,
  every person shut. The search is unchanged except that a kind's trail is its person. The tree can put the people an answer
  chose first, for the coming "what brings you here" question (not built yet). Check 63; checks 62, 27 and 47 read the new menu.

## 2026-11-24: the CITY EDIT mark from sphericalharmonics.org (not shipped yet: branch cityedit-logo-2026-11-24)

- The bar's mark is the site's own file (Eric, 11/24: "use the correct CITY EDIT logo, the one shown on sphericalharmonics.org.
  Take the exact asset from the main site rather than redrawing it, and keep its letters centred in their boxes"):
  `20-show-the-ground/city-edit-2line.svg`, a byte-for-byte copy, inlined so it takes the bar's ink, on both apps. Its letters
  are outlines centred in their tiles (within half a pixel on screen). It is a little wider than the mark drawn before, so the
  bar's squares are 34 px on a desk (35 before) and 32 at 390, and the touch bar is 487 px wide to keep 44 px squares. Check 64.

## Père-Marquette prototype (2026-11-30)

- Separate Montréal area and deployment environment, using Riverside's existing software and a clipped local base map. Sourced city-plan components carry one explicit system seed each, separate from resident votes. The shared Exit 12N interface and assets are used. Turn filtering is disabled on Exit 12N and Père-Marquette; Riverside retains its existing setting. Local verification and live URL are recorded in the Montréal task report outside the repository.
