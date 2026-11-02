# Exit 12N: the land a closed off-ramp would return

Researched 2026-10-24 for CB9 (2026-11-09). Polygon: `easement.geojson`. Confidence: high/medium/low.

## 1. What Exit 12N is

Exit 12N is OSM way 5669370, a two-lane, one-way ramp (motorway_link, destination "125th Street"). It
leaves the northbound Henry Hudson Parkway (NY 9A) near W 118th St, climbs past the W 119th St tennis
courts and the pollinator garden, crosses the north end of the Amtrak tunnel, and comes down to St
Clair Place at 12th Avenue under the Riverside Drive viaduct. Its centreline is 953 m long. About 850 m
of that is its own pavement; the rest is the taper on the mainline. In the 1 m bare-earth DEM it rises
from about 4 m to a crest of 14.5 m at chainage 450 to 500 m, then falls back to 4 m. The river side sits
5 to 8 m below the deck for most of its length, so the ramp is a bench cut into the slope. (high)

The closure: NYC DOT's Division of Bridges, not NYSDOT, closed the ramp at about 21:00 on Wednesday
2025-07-02, "24/7 until further notice", and sent drivers on to exit 13 at W 158th St (CB9 notice,
cb9m.org/board-announcements/hh-pkwy-ramp-closure.pdf). The brief's "NYSDOT notice, December 2025" is
wrong: December 2025 is when the press coverage appeared. DOT gave the reason as a "condition" that
"required urgent repair" on the under-deck that carries the 1930s parkway over the railroad tracks
(Streetsblog 2025-12-01). DOT's statement to neighbours spoke of "deficiencies that require urgent
repair". The repairs need Amtrak's sign-off, and DOT could not give a reopening date (West Side Rag
2025-12-14). A second DOT notice says crews would mobilise 2026-06-15 to 07-10 with fencing and a
staging area, that the 125th St exit ramp "will remain closed until further notice", and that the
Saint Clair Steps stay open (Streetsblog upload, July 2026). DOT will not say whether the ramp reopens
to cars (Streetsblog 2026-07-06). CB9 told its March 2026 general meeting that, because Amtrak is
involved, change will be slow (exit-12n Google site). (high)

The on-ramp is not part of the closure. OSM way 5669328 is a separate single-lane entrance from St
Clair Place to the southbound parkway (NY 9A South). The exit-12n site calls it "Exit 12S ... currently
active", and neither DOT notice mentions it. (high)

Who has said what. A CB9 member, Felipe Castillo Trujillo, with Ira Gershenhorn and Allegra LeGrande,
presented a proposal to CB9 in February 2025 to turn one lane into park access for walkers, cyclists and
maintenance or emergency vehicles. Castillo Trujillo speaks for himself, not for the board.
Transportation Alternatives runs "Open Exit 12N for People" (transalt.org) asking for a permanently
car-free ramp. DOT, Parks and the Riverside Park Conservancy declined to comment (Streetsblog). I found
no CB9 resolution, no statement from an elected official and no Columbia statement. (medium: absence
of evidence)

## 2. Who owns and controls the land

There are three layers, and "easement" is the wrong word for the middle one. I found no recorded NYSDOT
easement or permit over Riverside Park for this ramp.

- Land: the ramp lies inside mapped Riverside Park. The Parks Properties record M071 (enfh-gkve) has
  `jurisdiction: DPR/CDOT` and `mapped: True`. Its polygon wraps the ramp but leaves out a strip 7.0 to
  7.8 m wide, measured every 50 m: that is the 24 ft pavement and nothing more. The City Map (DCM
  usmc-hn5p) draws the ramp as two "Infrastructure" lines 2.5 to 4 m either side of the centreline, not
  as a mapped street. No tax lot lies under it: the nearest MapPLUTO lot (64uk-42ks) is 37 m away, on St
  Clair Place. Streetsblog and Hoodline report that "the land itself is owned by the Parks Department".
  (high for the layers; medium for title)
- Roadway: NYC DOT has jurisdiction over the ramp strip. It maintains the ramp, inspects it, closed it
  and is repairing it. (high)
- State: the parkway is NY 9A, a State arterial. In Nowlin v. City of New York, 81 N.Y.2d 81 (1993), the
  Court of Appeals recorded that the State "had attained ownership of the Henry Hudson Parkway due to a
  reconstruction under article XII-B" (Highway Law §§ 349-c, 349-d). Jurisdiction went back to the City,
  and the State kept maintenance duties that it delegates to the City by agreement. Whether that
  reconstruction covered this ramp is unknown. NYSDOT owns some neighbouring HHP structures, for example
  BIN 2229339, the parkway over St Clair Place (data.ny.gov wpyb-cjy8). No bridge record names this ramp.
  (medium)
- Below: the ramp crosses Amtrak's West Side Line on the Riverside Park "overbuild", the tunnel roof
  that runs from W 72nd to W 123rd St. The tunnel's north portal (Planimetrics r9cu-9r7b, feat 2310) is
  4.4 m from the centreline at chainage 509 m. (high)

What "returning it" would mean in law. DOT would decide to close the ramp permanently, and the strip
would move from DOT's jurisdiction to Parks'. That is an intra-city transfer, and the land never stopped
being mapped parkland. Turning road back into park is the reverse of alienation, so it should not need
State legislation under the Public Trust Doctrine. If the State's article XII-B interest covers the
ramp, closing a ramp on NY 9A would also need NYSDOT's concurrence. Amtrak keeps its rights to the
structure and to access. (low to medium: this is my reading, not a lawyer's)

## 3. The footprint (`easement.geojson`)

There is one feature, `kind: "returned"`: 11,082 m² (2.74 acres) in the project's flat frame, 11,071 m²
geodesic, 848 m long, 48 vertices, WGS84. The pavement alone is 5,995 m² (1.48 acres) at an average width
of 7.0 m. The other 4,821 m² is the 3 m margin, which already lies on mapped parkland. I made no
`easement-full` feature. The DOT strip, which is everything near the ramp that the Parks polygon leaves
out, covers 6,253 m², and only 4 m² of it falls outside the buffered roadbed. The evidence shows no
right-of-way wider than the pavement.

How it was built (scratchpad `build.py`, shapely, in the project's local metre frame):

1. Take the ramp's own roadbed (i36f-5ih7, 13350001038). 2. Buffer it by 3 m (mitred corners).
3. Union in the non-parkland strip from M071 where it is wider than that (only at the gore).
4. Intersect with a 25 m flat-capped corridor around OSM way 5669370, then subtract every other
   roadbed within 25 m: the mainline 13350000061 at the gore, the St Clair Place and 12th Avenue
   roadbeds 13350000348, 13350001036, 13350001037, 13350003996 and 13350004347, and the open
   southbound on-ramp 12350004221.
5. Keep the largest piece and simplify it at 0.3 m.

The south edge is the gore nose, where the ramp's roadbed parts from the mainline at chainage 97 m
(40.81130, -73.96660). The north edge is the meeting with the St Clair Place roadbed (40.81762, -73.96109).
The taper on the mainline stays with the parkway.

Structure: neither Planimetrics nor `15-scan-the-structures/data/decks.json` records a separate bridge
deck under the ramp, because the crossing is part of the tunnel overbuild. Retaining wall s2pi-ccum
13400000151 (154 m long) runs 5 m off the centreline on the river side near chainage 400 to 550 m, and 17
m of it falls inside the polygon. The portal touches the polygon over 6.5 m². Guardrails are not mapped.

## 4. What constrains proposals

- Load: the closure was for a defect in the deck over the tracks. Until the repair is rated, nothing
  heavy (stages, food trucks, soil planters, crowds) belongs on chainage 350 to 550 m.
- Amtrak: Amtrak's tunnel access sits beside the tennis courts, and its vehicles still use the ramp
  (exit-12n site). Keep a vehicle lane from that access to the street.
- Emergency access: the February 2025 CB9 proposal kept one lane for maintenance and emergency
  vehicles. Expect FDNY, Parks and DOT to want 20 ft clear. This is my inference from the fire code.
- Drainage: overbuild leaks flood the northern promenade (West Side Rag). The city's $348M overbuild
  repair (2021, W 110th to 120th St) overlaps the south end.
- Greenway: desire paths run from the ramp behind the tennis courts to Cherry Walk. The ramp is this
  end of the park's only step-free entrance. The open southbound on-ramp runs beside the north end.

## Open questions

- Does the State's article XII-B title cover the ramp? What are its BIN, repair scope and load rating
  after the repair? NYSDOT Region 11 or the DOT Division of Bridges can answer.
- Will Amtrak need permanent vehicle access, and how wide? Is there a 1930s Parks/DOT jurisdiction
  record for the West Side Improvement? A FOIL request to Parks Map Files could find it.
- Is the 3 m margin right? The pavement alone is 5,995 m².

## 5. The editable area, trimmed (2026-11-01)

Eric asked that the blue voting area leave out the tennis courts, the pollinator meadow and the part of Riverside
Park the park's own paths reach, the parkland the Riverside Park Conservancy looks after. The wedge he drew on
2026-10-24 (the Henry Hudson Parkway, Riverside Drive, W 125th St / St Clair Place, the gore; 111,738 m² on a
0.5 m raster) is kept in `easement.geojson` as the feature of kind `wedge`, unchanged. The `editable` feature is
now built from it by `45-draw-the-editable-area.py`, which anyone can re-run; the `returned` feature (the ramp's
own 11,082 m²) is untouched and always stays inside.

What was cut, in the order the step applies it:

| Piece | m² | Why |
| --- | ---: | --- |
| The W 119th St tennis courts with their fence, the Pollinator Meadow, the 117th St playground | 6,916 | OpenStreetMap's pitches, gardens and playgrounds in site.json (10 courts, 2,782 m², fenced as one block 4 m outside their lines; the meadow 873 m²; the playground 462 m²), grown 1 m |
| Parkland the paths reach | 45,894 | Ground within 45 m walk of a footway, path or steps that is reached from Riverside Drive's sidewalks or the park's own network south of the wedge without stepping on the ramp, over slopes of 27° or less on the 1 m DEM, never across the ramp's land, its OSM centrelines, a retaining wall or the tennis fence |
| Pockets between those | 4,651 | Gaps narrower than 32 m left between the pieces above (the wooded strip between the courts and the Riverside Drive path, the ground between the meadow and the courts), which hold no path of their own |
| Amtrak's corridor (2026-11-01) | 7,682 | Eric: "make that area not be highlighted by blue". The West Side Line's two tracks where they run in the open cut beside the parkway and onto the viaduct (site.json's rails, OpenStreetMap), 6 m each side, with the cut's slopes over 27° within 20 m of them; the tunnel's course is not cut, and the ramp's deck over the north portal stays |
| Slivers | 3,719 | Kept ground narrower than 6 m, or not touching the ramp's land (since the corridor, the flat strip between the tracks and the parkway, 2,986 m² more) |
| Kept | 42,876 | The ramp and its margin, the cut face between the ramp and Riverside Drive north of Grant's Tomb (30 to 40°), the ground beside the ramp west of the courts, and the north tip at St Clair Place |

The OSM data told maintained park from leftover ground everywhere it mattered: south of the courts the ground is
laced with footways from the 116th to 119th St entrances, and north of the meadow the only paths run along the top
of the cut face by Riverside Drive, so the slope rule (no lawn or bed over 27°) and the 45 m reach drew the line.
Two judgements are mine, not the data's: the 45 m reach (25 m left a ragged wooded lobe east of the courts in, 80 m
took the ground beside the ramp south of the courts) and the 16 m closing that takes the strip between the courts
and the Riverside Drive path out with them. The St Clair steps (OSM steps from Riverside Drive down to St Clair
Place) count as a park path, so the slope beside them at the north end is cut. Overlay on the 2022-25 leaf-off
ortho: the shot named in the lead's report.
