Give every drawing a proposal type with sensible defaults and an object to stand on the map, store submissions, and let people vote them up or down.

## Proposal types

The list is City Edit's NYC vote-type hierarchy (`nyc-proposal-types.json`, 38 types, each with a point or route kind; see `../BORROWED.md`) and twelve presets of Exit 12N's own (`proposal-families.json`): from the 2026-10-23 meeting food truck, seating, ping-pong table, skate park, a footpath, and "create your own"; and, so every family has something to place, a playground, tennis and basketball courts, market stalls, public art and a rain garden (no object; the person names it, `Submission.label`). `PLACE_PRESETS` orders the place menu: the meeting's placeable things first, create-your-own last. `10-define-proposal-types.ts` maps each to `{kind, defaultWidthM, shape, color}`; `WIDTH_LIMITS` bounds the width slider.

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
| Playground, market stalls | point, square 15 m / 12 m | A small playground or a short row of stalls. |
| Public art, rain garden | point, circle 4 m / square 6 m | A mural wall or sculpture's plinth; one planted hollow at a curb. |
| Tennis court, basketball court | point, square 16 m / 20 m | A court is about 24 × 11 m (tennis) or 28 × 15 m (basketball); the square has about its area. |

Width limits: lines 0.3–30 m (a painted stripe to a full street cross-section), points 0.3–40 m (a bollard to an intersection). Anything wider stops being a drawing and becomes an area the heatmap should find on its own.

## Families and colours

Since 2026-10-24 a type's colour comes from its family (`12-group-the-types.ts`, data in `proposal-families.json`), so the heat can find agreement: same or similar things placed together read as one colour. Ten families, each one hue, 30° apart round the wheel from the bike-lane green above (149°, the anchor); a type takes its family's hue at saturation 72% and a lightness of its own (types spread evenly round 50%, at most 8% apart, within 35–65%), so a family reads as one colour from afar and its types separate up close. The standards' colours in the table above (bus red, furniture purple, path sand) gave way to the family hues; the bike-lane green stays the anchor.

| Family | Hue | Types |
|---|---|---|
| Food and markets | 29° | food truck, market stalls |
| Walking | 59° | path, crosswalk, raised crosswalk, curb extension, refuge island, widen / improve / fix sidewalk, pedestrian bridge |
| Greening | 89° | tree, planter boxes, tree-lined street |
| Cycling | 149° | protected bike lane, bike lane, bike parking, Citi Bike station |
| Nature and water | 179° | rain garden |
| Access and safety | 209° | improve accessibility, curb cut (add, fix), tactile paving, subway elevator (add, fix), accessible parking, clear obstruction, intersection lighting, audible signal |
| Art and culture | 239° | public art |
| Sitting and gathering | 269° | bench, seating, pedestrian plaza |
| Play and sport | 299° | skate park, ping-pong table, playground, tennis court and basketball court (pinned to the courts' colours on the map, `#447eaf` and `#af6745`) |
| Transit and traffic | 359° | bus lane, bus shelter, traffic calming, speed limit, dangerous intersection, daylighting, signals (pedestrian, timing, crossing time), turn on red, street redesign |

"Create your own" is grey (Other) until its name is resolved. `52-resolve-the-type.py` answers `POST /api/resolve-type {label, note, kind}` with `{typeId, familyId, confidence, by, route}`: with `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_ACCOUNT_ID`) it asks Clef, Cloudflare's decision model on Workers AI, as City Edit does (one choice among the types of the drawing's kind, each by its label and description, plus "none of these"; one yes/no: is it a route), and caches Clef's answer by the normalised name in the store (`resolved_types`, schema change 70); without a token, or when Clef fails, says none or is under 20% sure, a local fallback answers at once from the name's words against each type's label, synonyms and description, then each family's keywords ("Reading garden" → planter boxes, Greening; "Xyzzy" → create-your-own, Other). The drawing keeps its name as `label` and takes the resolved type as its `typeId` (`nameOf` shows the name, `isCustom` still knows it). `resolveType()` in `12-group-the-types.ts` is the client's call.

## Objects on the map

`15-model-each-proposal.ts` turns a type into what stands on the ground (built in metres, x east, y up, z south). Add tree (and a tree-lined street's trees, crowns 5 m) is City Edit's tree5 model from `20-show-the-ground/models/trees`, its crown scaled to the drawing's width. The other places use the street furniture built in Blender by `../35-model-the-furniture` (21 low-poly glTFs in `models/`, 101 KB in all, in metres, one material with flat vertex colours in the muted palette; `MODELS` records each one's real size): a bench, planter, bus shelter, bike rack, bike-share dock, food truck, street lamp and traffic signal stand alone; seating is a café set (a round table and two chairs) under a parasol, one per 4 m of width, on a paved slab; a ping-pong table stands on a paved square; a skate park is a concrete slab with a low lip, a row of quarter pipes at each end facing across it, a ledge and a rail; a playground is the slide-and-swing set on a soft surface; market stalls are a row of stalls, one per 3 m; a plaza is a paved slab with a ring of benches, a picnic table under a parasol and a litter bin; daylighting is a ring of bollards, a dangerous intersection a ring of cones round a signal, an island and a curb extension slabs with bollards (and a planter). Parametric shapes are built in the file: an elevator head house, a footbridge on piers, raised crosswalks and curb cuts. A model standing alone scales with the drawing (its width over the type's default, between half and three times); in an arrangement the models keep their real size, smaller only when the drawing is too small for them, and the slab takes the drawing's size. Models load on first use; until one arrives, and if one cannot, a plain shape of its size stands in, never an icon. A route proposal is a lane strip draped along its path, painted for its type (a bike lane green with white edge lines, a bus lane red with dashed edges, a crosswalk in zebra stripes, traffic calming with chevrons); a tree-lined street also gets young trees every 9 m. Materials are matte (Lambert); every object casts the scene's soft shadow. `restyle` swaps an object's materials for plain copies (translucent for a ghost, one tint for a refused placement) that the scene's tier shading leaves alone, and `footprint` is the disc or square of a drawing's size that stands under a ghost and a preset's picture.

## Submissions and votes

`20-describe-a-submission.ts` holds the `Submission` record (the contract shared with `50-find-hotspots`: coordinates in local metres with surface height), its zod schema, the `SubmissionStore` interface, and an in-memory store. `40-store-through-the-api.ts` talks to `50-serve-the-votes.py`, a FastAPI app (at `/api` through Vite in dev, at `VITE_API_URL` in a build) and parses every reply against its schema. One vote per device per submission; re-voting replaces, voting 0 removes. A POST saves the drawing with its author's + in the same write. Only the author edits or deletes, whoever else has voted (`othersVoted` says so); someone else changes a drawing by posting a new one of their own that names it in `forkedFrom` (schema change `80-remember-the-fork.sql`).

The API keeps its rows through `45-keep-the-votes.py`: one `Store` interface with two implementations. SQLite is the default (`EXIT12N_DB_PATH`, else `votes.sqlite` here, gitignored); Postgres is used when `EXIT12N_DATABASE_URL` names a database (psycopg 3 with a small connection pool). The tables come from the numbered SQL files in `schema-changes/`, applied once each and recorded in `schema_changes`; a database made before that record is recognised by its tables and columns, so its rows stay (Eric's local `votes.sqlite` was recognised this way on 2026-10-23, with all 13 drawings and 27 votes). The replies are declared as pydantic models (`SubmissionOut`, `MeOut`); on 2026-10-23 a submission gained two optional fields, `rotationDeg` (a placed shape's turn, degrees clockwise from north, −360 to 360) and `label` (a create-your-own proposal's name, at most 60 characters), with the schema change `40-add-rotation-and-a-name.sql`; older clients that leave them out keep working. Pages on another origin may call the API when `EXIT12N_ALLOWED_ORIGINS` (a comma-separated list) names them, by default any localhost port; `GET /healthz` answers `{"ok": true, "store": "sqlite" | "postgres", "tales": true | false}` once the store answers, and `GET /api/health` answers the same where the host keeps `/healthz` for itself (Cloud Run does). Behind a proxy, run uvicorn with `--proxy-headers` so the ip hash sees the participant (`70-deploy-the-prototype/Dockerfile`).

Identity follows City Edit's split: the browser keeps a random voter id in localStorage (`30-identify-the-voter.ts`) and sends it as `X-Voter-Id`; the server stores only a salted sha256 of it as the **storage** identity that owns rows, plus an ip hash as a possible **counting** identity (`VOTE_COUNT_IDENTITY=ip`). Locally everything comes from 127.0.0.1, so counting defaults to the device hash.

## Names

Everyone goes by a name (`35-name-the-voter.ts`). On a first visit the plate in `../20-show-the-ground/80-ask-your-name.ts` asks for one with an anonymous default already in the field, in Google Docs' manner: an adjective and an animal from two lists of 40 ("Happy Narwhal"), picked by a 32-bit FNV-1a hash of the device hash, so every screen derives the same default for someone who never chose. A chosen name is kept in localStorage (`exit12n.name`, beside the voter id) and sent with `PUT /api/me {name}`; `48-know-the-people.py` keeps it in the `people` table (`schema-changes/60-create-people.sql`) under the device hash, with the counting hash that person's votes carry, and `GET /api/people` lists every kept name by both hashes. Names are cleaned the same way on both sides (NFC, control and format characters such as bidi overrides out, spaces collapsed, at most 32 characters) and kept as text; the chrome escapes them where it shows them. `NamedStore` wraps the store so each submission arrives with `authorName` and a `name` on each vote, fetching the names again only when someone unknown appears; the selection's card says "By Maya Lopez" and "For: Happy Narwhal, Maya and 2 more" (a default whole, a chosen name by its first word).

Sign-in with City Edit (`47-sign-in-with-city-edit.py`) is off until `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_REDIRECT_URI` and a signing key (`EXIT12N_SESSION_SECRET`, else `AUTH0_CLIENT_SECRET`) are set; `GET /api/auth/session` says whether it is on, and only then does the plate offer it. It follows City Edit's `server/accounts.py` (a Regular Web Application, PKCE, a signed state cookie, the callback at `/api/auth/callback`, no audience) with one change: since the page and the API are on different sites there is no session cookie. `POST /api/auth/start` turns the page's voter id into a ten-minute ticket, `GET /api/auth/login?ticket=&returnTo=` keeps the ticket's device with the state and verifier in the cookie, and the callback ties that device's `people` row to the Auth0 subject, takes the account's name, and returns to the page with `#signed-in` (or `#sign-in-failed`). `POST /api/auth/logout` unties it. The dashboard settings are in `../70-deploy-the-prototype/README.md`.

Run the API alone: `PYTHONPATH=10-fetch-the-ground:40-vote-on-proposals:60-describe-hotspots .venv/bin/python -m uvicorn serve_the_votes:app --app-dir 40-vote-on-proposals --port 5112`. Tests: `.venv/bin/python -m pytest 40-vote-on-proposals`; the Postgres test runs the store's whole contract in a schema of its own (dropped afterwards) when `EXIT12N_TEST_DATABASE_URL` names a database, and is skipped otherwise.

## Files

- `10-define-proposal-types.ts`: Define City Edit's NYC types and Exit 12N's own presets with per-type drawing defaults and width limits, the place menu's order, each drawing's name (its own for create-your-own), and each type's bundled icon (test beside it).
- `12-group-the-types.ts`: Group the types into ten families with one hue each, colour each type by its family's hue at its own lightness, and ask the API to resolve a create-your-own name (test beside it).
- `15-model-each-proposal.ts`: Model each proposal type as a low-poly object on the map: one of step 35's models loaded on first use, an arrangement of them, or a parametric shape, and a route proposal as a painted lane strip (test beside it: every model file's budget, material, colours, centre and size, and an object for every place type).
- `20-describe-a-submission.ts`: Describe a Submission and its zod schema, whether it stands on the map (someone is for it), the store interface, and the in-memory store (test beside it).
- `30-identify-the-voter.ts`: Identify this browser with a stored voter id, and say when storage is off.
- `35-name-the-voter.ts`: Name the people: the anonymous default from two lists of 40, cleaning a name, how names read in a list, the kept name, the people directory and sign-in calls, and the store wrapper that names authors and voters (test beside it).
- `40-store-through-the-api.ts`: Store submissions and votes through the votes API, parsing every reply.
- `45-keep-the-votes.py`: Keep the submissions, votes and hotspot descriptions in SQLite or Postgres behind one interface, applying the schema changes (test beside it).
- `47-sign-in-with-city-edit.py`: Sign in with City Edit's Auth0 when it is configured: PKCE, the state, signed timed values, the code exchange, the way back.
- `48-know-the-people.py`: Know the people: keep each browser's name, list them, and run the sign-in routes, as a router 50 mounts (test beside it, with the tenant mocked).
- `50-serve-the-votes.py`: Serve submissions, votes and identity with FastAPI over the store, with CORS and a health route; mounts step 60's routes (test beside it).
- `52-resolve-the-type.py`: Resolve a create-your-own name to a proposal type and family with Clef on Workers AI, cached in the store, or a local word-overlap fallback without a token (test beside it).
- `55-share-the-presence.py`: Share the presence on the live socket (`/api/live`): relay each page's placement under way as a ghost to the pages that see that spot, announce placed drawings and changed submissions and votes, rate-limit each page, and fan out across instances over Postgres LISTEN/NOTIFY; presence lives in memory only (test beside it).

Also here: `nyc-proposal-types.json` (data: City Edit's NYC vote-type hierarchy, borrowed verbatim); `proposal-families.json` (data: the families, their hues and members, the resolver's synonyms and keywords, and Exit 12N's presets); `models/` (the models the objects use, built by `../35-model-the-furniture`, with a note on their licence); `schema-changes/` (the numbered SQL changes, see its README); `icons/` (City Edit's proposal icons, copied verbatim from `client-react/public/icons`, see `../BORROWED.md`; `iconFor()` in `10-define-proposal-types.ts` maps a type to one, and Vite bundles them). The API also serves `GET /api/export.geojson`, every submission with its votes in lon/lat.
