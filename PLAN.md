# Exit 12N: feedback so far and the plan to a public prototype

Written 2026-10-23 by the street3d-lead worker at Eric's request (/shepherd: capture feedback, plan, refactor, deploy).
Dates that matter: Slack dry run before Monday 2026-10-27; online workshop Tuesday 2026-11-04 17:00 ET (90 min, Google
Meet, CityEdit); presentation to CB9's transportation subcommittee 2026-11-09.

## 1. Feedback, organised

### 1a. From the 2026-10-23 Granola meeting ("Interactive map UI design and interaction patterns"; notes read 2026-10-24 01:50Z)

Visual quality:
- Google Earth has the ideal look but its trees hide the ground; the winter satellite map shows the ground but looks
  poor. Goal: Google 3D's spatial clarity minus the dense tree cover.
- Custom ground textures (pavement, dirt, realistic surfaces) instead of blurry satellite pixels.
- Aesthetic direction: Zoo Tycoon / Cities: Skylines. Clean, detailed, non-cartoony placeable objects (food trucks,
  seating, ping-pong tables, restaurants), engaging enough that Sims-type players want to submit proposals.
- Icons borrowed from City Edit look out of place and shift position on zoom. Proposals should be styled 3D objects
  fixed to the map.

Placement and shape tools:
- Click to place an object from a preset menu (skate park, ...) or "create your own".
- On a dot: popup to choose circle or square and set the radius; translucent fill for placed shapes.
- Hover over a placed shape shows every overlapping proposal there, so conflict and disagreement read spatially;
  shapes can be moved, rotated, resized.
- Line tool: click-and-drag to reshape instead of click-to-add-waypoints; the line snaps to the shortest path along
  the terrain; on selection, a popup sets width and type.
- Voting triggers as soon as two points are placed, not on Enter.

UI simplification:
- Too many menus, and they overlap. A menu appears only while its function is selected. Close to shareable as an
  internal prototype, but it needs radical simplification first.

Next steps named in the meeting: explore an open-source game engine for the 3D rendering (must keep the collaborative
voting layer, so a standalone game is out); replace the 2D icons with fixed, styled 3D objects; redesign the line
tool (drag to reshape) and the voting trigger. Eric's own follow-ups (email, tl;dr, todos) are his.

### 1b. From the earlier Granola notes ("Interactive Map Design", read 2026-10-20)

Done: a note on every drawing; hide others' drawings while drawing; live refresh (3 s); contested-first sort with a
marker; GeoJSON and hotspots.json exports; site features drawn and labelled, with a drop-in for Brook's QGIS layer.
Open: hosting for a remote workshop of 10 to 30 people (this plan, section 3); "share in Slack before next Monday".

### 1c. From the conversation with Eric (2026-10-19 to 2026-10-23)

The editable area ("the optimal highlighted area"):
- Not a fixed box and not an arbitrary radius. The easement itself is the thing to highlight; the area around it should
  be browsable and votable but visibly secondary; beyond that, context only.
- The boundary must mean something to the people invited: Riverside Park down to the 96th St entrance and the Clay
  Tennis courts, Grant's Tomb, both Columbia campuses, the river out to a real line (the NY–NJ state line), the
  neighbourhoods the invited groups come from (Morningside Heights, Manhattanville/West Harlem, CB9). Built as three
  tiers on 2026-10-23. Still open: the easement buffer (100 m is a guess), and whether Riverbank State Park, Hamilton
  Heights or Manhattan Valley belong in.
- The highlighted area is the land that would be returned to the public, nothing more (Eric, 2026-10-24):
  the closed off-ramp's own pavement plus a 3 m margin (11,082 m², 848 m), as built by the easement research
  (10-fetch-the-ground/easement.geojson and easement.md). The on-ramp is open and stays context. Research
  findings: the ramp was closed by NYC DOT's Division of Bridges on 2025-07-02 for a deck defect over the Amtrak
  tunnel, repairs mobilised June 2026, "closed until further notice"; the land is mapped Riverside Park with a
  7 to 8 m DOT roadway strip, no NYSDOT easement found; returning it is a DOT-to-Parks jurisdiction transfer.

Look and feel:
- Mirror City Edit: typeface, palette, plates, 44 px controls, rail, pins, picker. No vendor logos (Cesium dropped).
- The winter imagery should read like summer grass where there is lawn, but the leaf-off trees must stay visible so
  the meadow shows. The 3D trees must be leaf-off too, and not hide the ground.
- Heat: translucent, round, City Edit's amber ramp; never a square around a tree pit.
- No floating terrain: fog of war to the horizon; the drawable area ringed.
- Fewer labels: parks, water, campuses, memorials; no subway-line names.

3D content:
- Togglable objects: trees, buildings, bridges and stations, piers; measured, not guessed (2021 LiDAR crowns, the
  city's LOD2 roofs, surveyed deck heights). Google's photoreal tiles are a backdrop only; they cannot be split into
  objects and nothing may be derived from them.
- A photoreal splat of the easement is wanted later; Street View may not be used for it (Google's terms); a phone
  walk or Mapillary imagery can.
- An agent-built landmark layer through Blender (LEGO-Anything's loop, the Unreal-with-Claude article) is an option
  once Blender is installed; the mass objects stay data-driven.
- Eleven LiDAR "trees" over 35 m are towers and walls leaking into the vegetation class.

Working agreements:
- Delegated work runs in visible herdr panes. Headless browsers only, none left running. The stack is monitored and
  relaunched when it breaks. Nothing is committed until Eric answers Q-commit. The Map Tiles key stays in .env.

## 2. Where the code stands (measured 2026-10-23)

About 8,500 lines of code and 1,260 of tests across nine numbered steps; typecheck, vitest (64), pytest (33 across
the steps) and the strict purpose-tree check are clean; four headless checks pass against the running stack. The
two Python pipelines are 982 and 1,243 lines in one file each; the drawing module is 525 lines and the structures
module 533. The viewer's data payload is about 50 MB (heights 27 MB as float32, buildings 17 MB, orthos 5 MB,
trees 1.4 MB), too much for a workshop on home connections. Everything was built in four days by several workers;
the architecture is sound (one overlay canvas projected onto every surface, data in local metres, a finder that
is pure functions), but the composition root is plumbing through a window global and the state lives in closures.

## 3. The plan

Recommendation on "rebuild from scratch": no. The calibration, the data pipelines and the checks are verified work
that a rewrite would redo. Do a structured refactor behind the existing contracts (data file formats, API routes,
the headless checks), and rebuild only the viewer's composition root (an explicit app state with events instead of
the window global) and the drawing tool (a small state machine). If the refactor pane finds a module it would rather
rewrite, it may, one module at a time, with the checks as the fence.

Phase 0, decisions (Eric, today). Taken 2026-10-24: Eric said "Deploy to sphericalharmonics.org/exit12n"; the defaults below applied; live since 2026-10-24 (see 70-deploy-the-prototype/README.md). The project repo stays uncommitted; the Map Tiles key gained the site referrer; Tales is off in production.
1. Slug and host: a `exit12n/` folder in the sphericalharmonics.org GitHub Pages repo (desire-path-mapper/
   sphericalharmonics, main branch root, where /demo, /tales and /shop already live), so the prototype is
   https://sphericalharmonics.org/exit12n/ (or another slug). Publishing there is a commit and push to that repo.
2. API host: Cloud Run service `exit12n-api` in the existing GCP project (google-mpf-ywspom2sxeey, us-central1,
   where tales-backend and desire-path-mapper run), scale to zero, with a new database `exit12n` on the existing
   Cloud SQL Postgres instance (desire-path-votes-prod). Cost: cents a month at workshop scale. Alternative with no
   database change: SQLite on a Cloud Run GCS volume (fragile under concurrency; not recommended).
3. Git: initialise the exit12n repo (first commit of the current tree, data folders ignored) and create
   desire-path-mapper/exit12n (private or public). Needed for a reproducible deploy and for Cloud Build.
4. Map Tiles key: add `https://sphericalharmonics.org/*` to the key's referrer list (Google Cloud console or
   gcloud), or create a second key for the public site. The key ships in the client bundle; the referrer lock is
   the protection.
5. Tales: the describe step is off in the public prototype (no rooms on production Tales), or Eric names a Tales
   environment it may use.
6. Blender install (350 MB) for the landmark layer: later, not needed for Nov 4.

Phase 1, refactor (herdr pane, Opus, 2026-10-24 to 10-26):
- Keep the purpose tree and every contract. Split the two Python pipelines into numbered modules per concern
  (sources, geometry, rasters, outputs) with one shared geometry module; split the drawing and structures modules;
  replace `window.exit12n` plumbing with an explicit `App` state and typed events; typed JSON schemas for
  site/region/scan files shared by Python (pydantic) and TypeScript (zod); config in one place; no silent catches.
- Data budget for the web: heights as int16 centimetres (half), buildings as a quantised binary with an index,
  trees as a binary table, orthos at the sizes the views need, gzip-ready; target under 15 MB first load, structures
  lazy after the ground. Measure and record.
- Storage behind an interface: SQLite locally, Postgres in production (same schema, migrations in one file).
- Production build: `vite build` with a configurable base path and API URL; chunking; a smoke test that runs
  against a built bundle served statically.
- Mobile and keyboard: the rail collapses under 900 px; the legend and picker reachable by keyboard.
- Done: all checks green, the four headless checks pass against the built bundle, payload measured, README story
  updated, check_tree strict clean.

Phase 1b, interaction and look redesign (herdr pane, after Phase 1 lands; 2026-10-25 to 10-28):
- Engine: stay on three.js. The tycoon look is an asset and lighting question, not an engine one; Godot or Unity web
  exports would cost 20 to 40 MB of runtime, lose the overlay-projection pipeline and the voting layer's web
  integration, and still need the same assets. Use a CC0 low-poly kit (Kenney's city, nature and furniture kits;
  Quaternius) with a soft shadow and a matte toon-ish material, placed on the measured ground; record the sources in
  BORROWED.md. Revisit only if a worker shows three.js cannot reach the look.
- Ground: replace blurry satellite pixels inside the easement with surface textures (asphalt, concrete, dirt, grass)
  masked from the planimetrics (roadbed, sidewalk, median) and the LiDAR classes; keep the ortho outside.
- Objects: one proposal type = one 3D object (or a parametric shape) fixed to the map; no 2D pins. A preset menu
  (skate park, food truck, seating, ping-pong, tree, bench, bike lane, path, ...) plus "create your own".
- Tools: dot → popup (circle or square, radius), translucent fill; hover shows every overlapping proposal; move,
  rotate, resize; line → drag to reshape, snaps to the terrain's shortest path, popup for width and type; voting
  starts once two points exist.
- Chrome: one menu at a time, only while its function is active; the rail reduced to selection and hotspots.
- Done: the four headless checks updated for the new tools and passing; a shot per tool; a 60-second usability
  walk by a worker on a phone-sized viewport.

Phase 2, deploy (herdr pane, 2026-10-27 to 10-29, after Phase 0 answers and Phase 1's storage layer):
- Dockerfile for the API; `gcloud run deploy exit12n-api`; Cloud SQL database and user; secrets in Secret Manager;
  CORS limited to sphericalharmonics.org and localhost; health route.
- Build the client with base `/exit12n/` and the API URL; copy into the site repo's `exit12n/` folder; commit and
  push (publishing: Eric's go first); headless smoke test on the live URL; Lighthouse pass.
- Data: the 15 MB payload lives in the site repo folder (GitHub Pages serves it; files stay under 100 MB each).

Phase 3, workshop readiness (2026-10-27 to 11-03):
- Slack dry run with the team before Monday; a facilitator view (top-down overview for the shared screen); a
  one-paragraph onboarding plate; 30-participant polling load check; an export rehearsal for the CB9 deck.

Phase 3b, live presence, consensus heat and names (Eric, 2026-10-24 evening; three panes in parallel):
- Lessons from RuneScape and other performance-first online games, applied: the server is the authority and
  clients only render; presence travels as tiny deltas on a fixed tick (2 Hz while placing since 11/3, 4 Hz before; nothing when idle),
  not per frame; other people's ghosts are 2D billboards from one sprite atlas, pooled, never 3D; interest
  management (only ghosts inside the viewport plus a margin are drawn or even sent); interpolation between
  ticks; no allocation per frame; everything degrades to the existing 3 s poll when the socket drops.
- Live ghosts: a WebSocket on the API (`/api/live`), Postgres LISTEN/NOTIFY to fan out across Cloud Run
  instances; a ghost shows who is placing what, in the proposal's hue but paler; placement plays a short effect
  (ring + burst, one shot, time-limited) and the heat ramps in under it.
- Consensus heat: a two-level taxonomy of proposal types (families with a hue each; types within a family share
  the hue universe), the finder rewards agreement within a family and dampens mixed families, custom inputs are
  resolved to a type by Clef (Cloudflare's decision model, as City Edit uses it) with a local fallback.
- Names: a "name yourself" plate on first visit with a Google-Docs-style anonymous default (adjective + animal),
  stored per browser and sent with every write; optional Auth0 login through City Edit's tenant once Eric creates
  an application for this origin (off until then).
Landed 2026-10-24 (commit a8b95da): all five panes integrated; see FEATURES.md for per-item verification.
Decisions still needed from Eric: a Cloudflare Workers AI token for Clef (or reuse City Edit's secret), and an Auth0
application for the exit12n origin.

Phase 4, after the workshop: splat layer when imagery exists; Blender landmarks; pin clustering; the tall-crown mask.

## 4. Risks

The Nov 4 date leaves one week of margin after deploy; the public bundle exposes the Map Tiles key (referrer-locked);
GitHub Pages serves binary data uncompressed (hence the int16 and quantised formats); the site repo has 49
uncommitted files from other work that must not be swept into the deploy commit; the votes table's device-id and
IP-hash dedupe is weak against a determined participant (acceptable for a facilitated workshop).
