Render what the votes ask for: tally the live votes, plan each view as a landscape architect would, project a zoning sketch of the voted zones into a Street View frame through the survey data, and check the before and after pictures an image model makes from them against the site.

# 65-render-the-votes

The renders are for putting the votes in front of the community board and NYC Parks. An image model (GPT Image, in ChatGPT) draws them. This step gives it what it cannot work out alone:

- where each voted thing is in the picture, from the app's map and the 1 m terrain model through a camera fitted to the frame;
- what the votes take away: the off-ramp's roadbed where it is voted closed, and the proposals voted down;
- a written site plan per view, which arranges the zones by good practice;
- one style guide: New York parkitecture, safety, and "only the off-ramp changes".

It then checks the pictures that come back. The method, the views and the chat links of each round are in the round's `render-prompts.md`, kept outside git with the pictures.

Street View frames, and every picture made from them, stay out of git. Google's terms do not allow its imagery to be redistributed, so the repo keeps only the pano ids, headings and fields of view (`panos.json`, `40-plan-the-views.py`) that re-capture the same frames.

## Files

- `00-render-the-votes.py`: the front door, run once per step of a round: `tally`, `sketch`, `fit`, `prompts`, `align`, `check`, `boards`.
- `10-read-the-site.py`: the DEM (heights.i16.gz, or heights.f32 when present), the orthophoto, site.json, streets.json and, when the fetch step left it, planimetrics.json, in local metres. Also the off-ramp's way, its 200 m vote pieces and its roadbed ring.
- `15-tally-the-votes.py`: the live submissions (GET only) sorted into voted in, voted down and voted away. A removal's + means remove. Copies on one spot are joined.
- `20-aim-the-camera.py`: the pinhole camera of a pano link. The link's `y` is the vertical field of view in any window. Each pano's fitted GPS correction is applied.
- `25-shape-the-items.py`: zones as solids:
  - pads, draped or level, with a fill face down to lower ground;
  - strips with a width, draped or at given heights;
  - stairs and ADA ramps;
  - bridge decks;
  - the voted-away roadbed.
- `30-draw-the-zoning-sketch.py`: the sketch, through a depth buffer with the ground as an occluder. Fences are see-through veils, removed roadbed is hatched, labels sit on the visible part. Also the plan map on the orthophoto.
- `35-check-the-camera.py`: the overlay of surveyed road edges, the meadow fence and tree trunks, and the pose fit that corrects a pano's GPS fix.
- `40-plan-the-views.py`: the views, each a camera, its numbered zones, what to keep and what is voted away, matching `site-plans.md`.
- `45-write-the-prompts.py`: the before and after prompts from the style guide, the rules and the view's plan, in the photographic or the drawn look.
- `50-check-the-alignment.py`: browser captures cut to the frame, and the drift of a regenerated before from its frame (SIFT and RANSAC).
- `55-check-the-after.py`: the zones' visible outlines traced over an after, and a sheet with the sketch, before, after and check.
- `60-make-the-boards.py`: before and after boards under a typeset caption strip, and the contact sheet.
- `panos.json`: the Google car panos on and beside the ramp, with fitted corrections.
- `site-plans.md`: one written plan per view, and the rules every view shares.
- `style-guide.md`: the look, the parkitecture, safety, and the sources.
- `*.test.py`: tests beside each module, on synthetic ground and cameras, so they need no data files.
