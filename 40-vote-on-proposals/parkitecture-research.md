What NYC actually puts in parks and on reclaimed roadway, with each item's standard size, so the proposal catalogue offers the real "parkitecture" rather than the few things one meeting happened to name.

# NYC parkitecture: the catalogue behind the Add menu

Written 2026-11-01 by the parkitecture worker after Eric's note of the same day ("Add pickleball courts. #ultrathink on what this was missed! standard piece of parkitecture in NYC. also volleyball sand pit? idk what this is called. monkey rings another thing to consider. be more thorough"). Sources were read on 2026-11-01; nycgovparks.org refuses automated reads (HTTP 403/401), so its taxonomy below is taken from the search index of its facility pages and from the NYC Open Data directories that mirror them, each named.

## Why things were missing

The current list (`proposal-families.json` presets x01–x12) came from the 2026-10-23 Granola meeting notes ("food trucks, seating, ping-pong tables, a skate park") plus one placeable thing per family so no family was empty (playground, tennis and basketball courts, market stalls, public art, rain garden). It was never checked against a catalogue of what NYC Parks builds. City Edit's 38 NYC types are street changes (lanes, signals, curbs), not park amenities. So the standard park facilities, pickleball first among them, were simply never on the list. The list below fixes that.

## 1. NYC Parks' own facility taxonomy

NYC Parks lists facilities by kind under nycgovparks.org/facilities (one page each, every page a searchable map), and NYC Open Data publishes a "Directory of …" dataset for most of them. Kinds seen on 2026-11-01: Athletic Facilities (ball fields, cricket, football, soccer, running tracks), Basketball Courts, Handball Courts (Directory of Handball Courts, data.gov), Tennis Courts, Pickleball Courts (nycgovparks.org/facilities/pickleball: "Learn how to play at one of our recreation centers, and then take to an outdoor court near you"), Volleyball Courts, Bocce Courts (Directory of Bocce Courts, data.gov), Skate Parks, Playgrounds, Fitness Equipment ("adult fitness equipment", nycgovparks.org/facilities/fitnessequipment), Dog Runs, Designated Barbecuing Areas (Directory of Barbecuing Areas; grills ten feet from trees and buildings, no propane), Spray Showers (NYC Parks Spray Showers dataset; on when it reaches 80 °F), Comfort Stations (Parks' word for restrooms), Drinking Fountains, Kayak and Canoe Launch Sites (Riverside Park's is at 79th St), Community Gardens (GreenThumb), Chess Tables and game tables (listed on park pages, e.g. Bath Beach Park's "chess tables, cast iron water fountains"), Picnic Areas, Bike Racks, and the furniture that every park has: World's Fair and Central Park benches, litter and recycling baskets, lamp posts, wayfinding signs, fencing, pergolas, gazebos, bandshells and amphitheaters, lawns, tree pits, bioswales and rain gardens.

Sources: nycgovparks.org facility pages indexed under php1-84.nycgovparks.org/facilities/{pickleball, fitnessequipment, barbecue, sprayshowers}; catalog.data.gov "Directory of Handball Courts", "Directory of Bocce Courts", "Directory of Barbecuing Areas", "NYC Parks Spray Showers", "Parks Closure Status Due to COVID-19: Adult Exercise Equipment"; Time Out NY (2020-07) listing dog runs, basketball, tennis, volleyball, handball and bocce courts as the amenities that reopened in phase 3.

## 2. Riverside Park Conservancy: what it builds

Riverside Park (M071) between 72nd and 158th: six dog runs over its six miles (riversideparknyc.org/riverside-pups), the 108th St skate park (1995, half-pipes and ramps), Clay Tennis courts at 96th, the 79th St kayak launch, designated barbecue areas, ballfields, sand volleyball courts, a playground and swings, lawns and a dog run in Riverside Park South's 2020 section (65th–68th, 6sqft 2020), outdoor fitness equipment at 151st St (2024, with Outletics), the pollinator meadow by 125th that bounds our easement, and the Hudson River Greenway. Sources: riversideparknyc.org (pups page, 2024 fitness post), nycgovparks.org park-features/riverside-park/virtual-tour/skate-park, 6sqft "Riverside Park South phase five opens" (2020), ilovetheupperwestside.com on the 105th St runs (2019).

## 3. Precedents for closed ramps and reclaimed roadway

- The High Line: a linear park on a rail viaduct: a boardwalk of planks over planted beds, lawns, an amphitheater over 10th Ave, overlooks, movable chaises, art, food vendors, stairs and elevators down to the street.
- Starlight Park, Bronx: 13 acres between the Bronx River and the Sheridan Expressway, rebuilt 2013 and 2023 ($41 M): two playgrounds with water play, picnic areas, bike trails, ballfields, lawns, waterfront access, a dog run, sitting areas and two bridges; the city's Sheridan plan proposed closing the northbound on-ramp at Edgewater Rd so the entrance is not beside high-speed traffic. Sources: nycgovparks.org Starlight Park pages, Gothamist, PIX11 (2023), nyc.gov planning Sheridan–Hunts Point summary recommendations.
- NYC DOT Plaza Program and Open Streets: interim plazas made of movable tables and chairs, umbrellas, planters, granite blocks, flexible delineators and painted pavement, then permanent CityBenches, bike parking and trees (NACTO interim public plazas; NYC DOT Audubon Ave Open Street plan 2025-09, Beverley Rd plaza 2023, Hudson Square plaza 2026-03; Global Street Design Guide case study of the NYC Plaza Program). Play Streets, markets, performance stages and murals are the programmed uses.

## 4. The catalogue, one line per item

Dimensions are the standard where one exists, in metres (feet in brackets), with the source. "Footprint" is what the preset places: the schema has circle and square footprints only, so a court is placed as the square of its long side, the paved pad real courts sit in, with the true-size court lined on it (see requests-parkitecture.md for a `rect` footprint later).

Play and sport
- Pickleball court. Lines 6.1 × 13.4 m (20 × 44 ft); USA Pickleball calls a 9.1 × 18.3 m (30 × 60 ft) total surface the minimum and 10.4 × 19.5 m (34 × 64 ft) preferred (USA Pickleball rulebook court construction; pickleball.com dimensions guide). Net 0.91 m at the posts, 0.86 m at centre. Footprint square 13.4 m (180 m², about the minimum pad). Colour: the map's court blue.
- Sand volleyball court ("sand pit"; NYC Parks says volleyball courts, USAV says beach court). Court 8 × 16 m with a 3 m (USAV/AVP minimum) to 5–6 m (FIVB) free zone, so a pit of about 12 × 20 m (USAV "How to build a beach court"; AVP rulebook); sand 30–60 cm deep (12–24 in). Net 2.43 m (men) / 2.24 m. Footprint square 16 m (256 m², the 12 × 20 m pit's area). Colour: a sand buff of its own.
- Handball court (one-wall, the NYC form). Wall 6.1 m wide × 4.9 m high (20 × 16 ft), floor 6.1 × 10.4 m (20 × 34 ft), short line at 4.9 m (NYC Parks Barrier Playground history page; dimensions.com; GAA one-wall spec). Footprint square 10.4 m.
- Bocce court. Regulation 4 × 26.5–27.7 m (13.12 × 86.9 ft USBF; 13 × 91 ft commonly cited); park and club courts are often 3.7 × 18.3 m (12 × 60 ft) (USBF open rules; Houzz; usa-shade court guide). Footprint square 18 m, the court 3.7 m wide along it.
- Ring trek (Eric's "monkey rings": overhead rings, hand over hand). A manufacturer's component about 2 × 5 m with a 2.1–2.3 m fall height (Little Tikes Commercial "Ring Trek"; Landscape Structures "Ring Bridge" 82–90 in max fall height); CPSC allows overhead hanging rings where swinging rings on long chains are not. Footprint square 5 m on a soft surface.
- Fitness station (NYC Parks "adult fitness equipment"). A cluster of a dozen pieces on a 10 × 10 m soft pad (Bronx Park "more than a dozen workout stations", Pelham Bay 13 pieces, Riverside 151st St 2024). Footprint square 10 m.
- Swings. A two-bay frame about 6 × 3 m, 2.4 m high (as modelled in the playground set). Footprint square 6 m.
- Climbing boulder. A sculpted boulder 2–3 m across, 2.5 m high, on a soft surface. Footprint circle 4 m.
- Chess tables. A concrete game table about 0.8 m square with two stools, 2.5 m of room each. Footprint square 4 m.
- Spray shower (splash pad). A post sprinkler on a wet concrete pad 6–8 m across (NYC Parks spray showers; Aquatix pad examples from 25 ft diameter). Footprint circle 8 m.
- Mini pitch. A small-sided pitch 16–20 × 25–40 m (futsal 20 × 40; NYC Parks' turf mini pitches); the ramp is 7–8 m wide, so only the wedge fits one. Footprint square 25 m, pitch green.
- Jogging loop (route). A running path 2.5 m wide, rubber or fine gravel (NYC Parks running tracks). Width 2.5 m.

Sitting and gathering
- Picnic area. Picnic tables 1.8 m long, one per 4 m, with a bin (NYC Parks picnic areas). Footprint square 8 m.
- Pergola. Posts and slatted beams, about 6 × 4 m, 2.8 m high (NYC Parks pergolas in Riverside and Carl Schurz). Footprint square 6 m.
- Shade sail. A triangular canopy on three posts, 6–8 m on a side, 3–4 m high (NYC Parks shade structures over play areas). Footprint circle 8 m.
- Scenic overlook. A deck with a railing at the ramp's edge over the park and the river, 8 × 4 m (the High Line's overlooks; Riverside's belvederes). Footprint square 8 m.

Art and culture
- Performance stage. A platform 8–10 m wide, 0.9 m high, with a roof (NYC Parks bandshells; Open Streets stages). Footprint square 10 m.
- Amphitheater. Steps in a half ring 12–16 m across (the High Line's 10th Ave Square; Starlight). Footprint circle 16 m.

Greening
- Community garden. GreenThumb beds 1.2 × 2.4 m (4 × 8 ft, the common raised bed; GreenThumb accessibility toolkit has a raised-bed section) behind a low fence. Footprint square 12 m.
- Lawn. An open lawn 15 m across. Footprint circle 15 m.

Nature and water
- Pollinator meadow. A planted meadow 12 m across (Riverside's 125th St meadow, which bounds the easement). Footprint circle 12 m.
- Kayak launch. A floating dock and ramp 10 × 3 m (Riverside Park 79th St launch; Downtown Boathouse). Footprint square 10 m.

Food and markets
- Barbecue area. Pedestal grills ten feet apart and from trees with a picnic table (NYC Parks barbecuing rules). Footprint square 8 m.
- Café kiosk. A 3 × 3 m kiosk with a hatch and awning (Riverside's Hudson Beach Café, the Plaza Program's kiosks). Footprint square 5 m.

Cycling
- Bike repair stand. A post with tools and a pump, 1.5 m tall (NYC Parks and DOT fix-it stations). Footprint square 1.5 m.

Walking
- Wayfinding sign. A post and panel 2.5 m tall (NYC Parks wayfinding standard). Footprint circle 1.5 m.
- Add stairs (route). Steps 2.5 m wide down a slope (the High Line's stairs; Riverside's slope stairs). Width 2.5 m.
- Boardwalk (route). Timber planking 3 m wide (the High Line; Riverside South). Width 3 m.

Park facilities (new family)
- Comfort station. NYC Parks' prototype restroom is about 60 m² (650 sq ft: Luis Lopez Playground modular station, 1100 Architect; Valentino Park, Red Hook). Footprint square 10 m.
- Drinking fountain. NYC Parks' cast-iron pedestal fountain, 1 m tall, often with a bottle filler ("hydration station"). Footprint circle 1.5 m.
- Litter and recycling bins. A pair of baskets. Footprint square 1.5 m.
- Dog run. NYC runs range from 220 m² (Leroy St, 2,400 sq ft) to 1,700 m² (Tompkins Sq); Prospect Park's new run is 650 m² (7,000 sq ft) and Hudson River Park's 690 m²; Philadelphia's guideline sets 465 m² (5,000 sq ft) and 1.2 m fencing as the floor (amNY; Philadelphia Parks & Rec dog run design guidelines 2023). Footprint square 24 m (about 6,000 sq ft).

Transit and traffic
- Granite blocks. The Plaza Program's edge: granite blocks and bollards closing a street to cars (NYC DOT Beverley Rd, Audubon Ave plans). Footprint square 6 m.

Considered and left out: zip lines (30 m runs do not fit a footprint square), full ballfields and cricket pitches (too large for the strip; the mini pitch stands for them), gazebos (the pergola and the stage cover them), fencing on its own, lamp posts (Add intersection lighting is already a lamp), movable chairs (Add seating is already a café set), bike racks and Citi Bike docks (City Edit's types), murals (public art), bioswales (rain garden synonyms), play streets and markets (Open Streets programming rather than a built thing; market stalls exist).

## 5. Compared with the current list

Present before this work (points): food truck, seating, ping-pong table, skate park, playground, market stalls, public art, rain garden, tennis court, basketball court, create your own; City Edit's bench, tree, planters, bus shelter, bike parking, Citi Bike, lighting and the street-safety types. Routes: a path and City Edit's lanes.

Missing, now added: everything in section 4 (28 point types and 3 route types), with pickleball, sand volleyball and the ring trek first in the menu order after the meeting's own presets. "Tennis court" no longer says "or pickleball", "Basketball court" no longer says "or handball": each has its own type and the resolver maps "pickle ball", "beach volleyball", "monkey bars" to the new ids.
