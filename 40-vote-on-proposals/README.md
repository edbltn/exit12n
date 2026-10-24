Give every drawing a proposal type with sensible defaults and an object to stand on the map, store submissions, and let people vote them up or down.

## Proposal types

The list is City Edit's NYC vote-type hierarchy (`nyc-proposal-types.json`, 38 types, each with a point or route kind; see `../BORROWED.md`) and six presets of Exit 12N's own from the 2026-10-23 meeting: food truck, seating, ping-pong table, skate park, a footpath, and "create your own" (no object; the person names it, `Submission.label`). `PLACE_PRESETS` orders the place menu: the meeting's placeable things first, create-your-own last. `10-define-proposal-types.ts` maps each to `{kind, defaultWidthM, shape, color}`; `WIDTH_LIMITS` bounds the width slider.

| Type (examples) | Kind | Default | Why |
|---|---|---|---|
| Add bike lane | line, 1.5 m | NACTO Urban Bikeway Design Guide: conventional bike lane minimum 5 ft (1.5 m), desirable 6 ft (1.8 m); NYC DOT Street Design Manual uses 5–6 ft. Eric's "about 1 m" is below the standard minimum, so the default is the 5 ft minimum. |
| Add protected bike lane | line, 1.8 m | NACTO: one-way protected lane minimum 5 ft, preferred 7 ft; NYC DOT builds 6 ft (1.8 m) plus buffer. The buffer is not part of the lane. |
| Bike-lane green | colour `#00a650` | FHWA Interim Approval IA-14 allows green coloured pavement in bicycle facilities, defined by a chromaticity box rather than one RGB; `#00a650` sits inside it and matches NYC DOT's "daylight green" paint on screen. |
| Add bus lane | line, 3.35 m | NYC DOT bus lanes are 11 ft (3.35 m); 10–12 ft is the usual range. Colour: NYC's terra-cotta red (`#b5523c`). |
| Add crosswalk, traffic calming, lower speed limit | line, 3 m | MUTCD 3B.18 minimum crosswalk width 6 ft; NYC standard high-visibility crosswalks are 10 ft (3 m). Calming and speed-limit lines use the same width as a lane-scale stroke. |
| Widen / improve / fix sidewalk, improve accessibility, tree-lined street | line, 1.5 m | ADA/PROWAG continuous clear width 4 ft, NYC DOT clear path 5–8 ft; 1.5 m is one added clear-path increment. |
| Add bench | point, square 1.8 m | A standard park bench is about 6 ft (1.8 m) long and 2 ft deep; the square brush covers the bench's long side. Furniture colour purple. |
| Add tree | point, circle 1.5 m | NYC Parks' minimum tree pit is 5 ft × 5 ft (1.5 m); the circle is the **pit**, not the canopy (a mature street-tree canopy would be 6–10 m and would swamp the heatmap). |
| Planter boxes, bike parking | point, square 1 m | One planter or one rack footprint. |
| Bus shelter | point, square 4 m | NYC's standard shelter is about 14 ft × 5 ft. |
| Citi Bike station | point, square 8 m | A typical dock is 40–60 ft long; the 8 m square marks its centre at heatmap scale. |
| Fix dangerous intersection | point, circle 25 m | The footprint of a two-street intersection with its crosswalks. |
| Street redesign, pedestrian plaza | point, circle 30 m / 20 m | Area-scale proposals; wide so that they weigh the heatmap like the area they claim. |
| Signals, lighting, ban turn on red, crossing time | point, circle 3 m | One pole and its corner. |
| Daylight this corner, curb extension, raised crosswalk | point, square 6 m | NYC daylighting removes about 20 ft (6 m) of parking at a corner; a curb extension is one parking lane deep and about that long. |
| Refuge island | point, square 2 m | NACTO minimum island width 6 ft. |
| Curb cuts, tactile paving | point, square 1.5 m | One ramp. |
| Elevators, accessible parking, obstructions, pedestrian bridge | point, 2–10 m | Object footprints. |

| Food truck | point, square 7 m | A food truck is about 6–7 m long; the square is its pitch. |
| Seating | point, circle 5 m | One café table with four chairs and a parasol needs about 3 m; 5 m leaves room to walk round it (a table per 4 m of width). |
| Ping-pong table | point, square 5 m | A table is 2.74 × 1.525 m; ITTF recreational play wants about 2 m behind each end. |
| Skate park | point, square 20 m | A small skate spot; NYC's neighbourhood skate parks run 500–1,500 m². |
| Add a path | line, 2 m | A footpath for two people side by side. Colour sand. |
| Create your own | point, circle 6 m | A neutral default, renamed and resized by its author. |

Width limits: lines 0.3–30 m (a painted stripe to a full street cross-section), points 0.3–40 m (a bollard to an intersection). Anything wider stops being a drawing and becomes an area the heatmap should find on its own.

## Objects on the map

`15-model-each-proposal.ts` turns a type into what stands on the ground (built in metres, x east, y up, z south). Most places use a model from Kenney's CC0 kits in `models/` (tree, bench, chair and round table, planter, street lamp, traffic signal, cone, barrier, parasol, food truck; 11 files, 160 KB, meshopt-compressed; see `../BORROWED.md`): seating is a table with four chairs and a parasol (one set per 4 m of width), a plaza is a paved slab with benches and a parasol, a dangerous intersection a ring of cones round a signal. Others are parametric, built in the file: a bus shelter (posts, roof, back panel, bench), bike racks, a bike-share dock, a ping-pong table, a skate park (a concrete slab with a coping lip, two ramps and a ledge), an elevator head house, a footbridge on piers, raised crosswalks, curb extensions and islands as slabs. A model scales with the drawing (its width over the type's default, between half and three times), the parametric shapes to its size. Models load on first use; until one arrives, and if one cannot, a plain shape of its size stands in, never an icon. A route proposal is a lane strip draped along its path, painted for its type (a bike lane green with white edge lines, a bus lane red with dashed edges, a crosswalk in zebra stripes, traffic calming with chevrons); a tree-lined street also gets young trees every 9 m. Materials are matte (Lambert); every object casts the scene's soft shadow. `restyle` swaps an object's materials for plain copies (translucent for a ghost, one tint for a refused placement) that the scene's tier shading leaves alone, and `footprint` is the disc or square of a drawing's size that stands under a ghost and a preset's picture.

## Submissions and votes

`20-describe-a-submission.ts` holds the `Submission` record (the contract shared with `50-find-hotspots`: coordinates in local metres with surface height), its zod schema, the `SubmissionStore` interface, and an in-memory store. `40-store-through-the-api.ts` talks to `50-serve-the-votes.py`, a FastAPI app (at `/api` through Vite in dev, at `VITE_API_URL` in a build) and parses every reply against its schema. One vote per device per submission; re-voting replaces, voting 0 removes. Only the author edits or deletes.

The API keeps its rows through `45-keep-the-votes.py`: one `Store` interface with two implementations. SQLite is the default (`EXIT12N_DB_PATH`, else `votes.sqlite` here, gitignored); Postgres is used when `EXIT12N_DATABASE_URL` names a database (psycopg 3 with a small connection pool). The tables come from the numbered SQL files in `schema-changes/`, applied once each and recorded in `schema_changes`; a database made before that record is recognised by its tables and columns, so its rows stay (Eric's local `votes.sqlite` was recognised this way on 2026-10-23, with all 13 drawings and 27 votes). The replies are declared as pydantic models (`SubmissionOut`, `MeOut`); on 2026-10-23 a submission gained two optional fields, `rotationDeg` (a placed shape's turn, degrees clockwise from north, −360 to 360) and `label` (a create-your-own proposal's name, at most 60 characters), with the schema change `40-add-rotation-and-a-name.sql`; older clients that leave them out keep working. Pages on another origin may call the API when `EXIT12N_ALLOWED_ORIGINS` (a comma-separated list) names them, by default any localhost port; `GET /healthz` answers `{"ok": true, "store": "sqlite" | "postgres", "tales": true | false}` once the store answers, and `GET /api/health` answers the same where the host keeps `/healthz` for itself (Cloud Run does). Behind a proxy, run uvicorn with `--proxy-headers` so the ip hash sees the participant (`70-deploy-the-prototype/Dockerfile`).

Identity follows City Edit's split: the browser keeps a random voter id in localStorage (`30-identify-the-voter.ts`) and sends it as `X-Voter-Id`; the server stores only a salted sha256 of it as the **storage** identity that owns rows, plus an ip hash as a possible **counting** identity (`VOTE_COUNT_IDENTITY=ip`). Locally everything comes from 127.0.0.1, so counting defaults to the device hash.

Run the API alone: `PYTHONPATH=10-fetch-the-ground:40-vote-on-proposals:60-describe-hotspots .venv/bin/python -m uvicorn serve_the_votes:app --app-dir 40-vote-on-proposals --port 5112`. Tests: `.venv/bin/python -m pytest 40-vote-on-proposals`; the Postgres test runs the store's whole contract in a schema of its own (dropped afterwards) when `EXIT12N_TEST_DATABASE_URL` names a database, and is skipped otherwise.

## Files

- `10-define-proposal-types.ts`: Define City Edit's NYC types and Exit 12N's own presets with per-type drawing defaults and width limits, the place menu's order, each drawing's name, and each type's bundled icon (test beside it).
- `15-model-each-proposal.ts`: Model each proposal type as a low-poly object on the map: a vendored model loaded on first use, an arrangement of them, or a parametric shape, and a route proposal as a painted lane strip.
- `20-describe-a-submission.ts`: Describe a Submission and its zod schema, whether it stands on the map (someone is for it), the store interface, and the in-memory store (test beside it).
- `30-identify-the-voter.ts`: Identify this browser with a stored voter id, and say when storage is off.
- `40-store-through-the-api.ts`: Store submissions and votes through the votes API, parsing every reply.
- `45-keep-the-votes.py`: Keep the submissions, votes and hotspot descriptions in SQLite or Postgres behind one interface, applying the schema changes (test beside it).
- `50-serve-the-votes.py`: Serve submissions, votes and identity with FastAPI over the store, with CORS and a health route; mounts step 60's routes (test beside it).

Also here: `nyc-proposal-types.json` (data: City Edit's NYC vote-type hierarchy, borrowed verbatim); `models/` (the CC0 models the objects use, from Kenney's kits, with their licence; see `../BORROWED.md`); `schema-changes/` (the numbered SQL changes, see its README); `icons/` (City Edit's proposal icons, copied verbatim from `client-react/public/icons`, see `../BORROWED.md`; `iconFor()` in `10-define-proposal-types.ts` maps a type to one, and Vite bundles them). The API also serves `GET /api/export.geojson`, every submission with its votes in lon/lat.
