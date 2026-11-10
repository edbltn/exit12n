"""Write the prompts for each view: step 1 regenerates the Street View frame as a clean before picture in the chosen
look, changing nothing; step 2 edits that before into the after, from the zoning sketch, the plan map, the view's site
plan, the rules every view shares and the style guide. Also the few lines of JavaScript that paste a prompt into
ChatGPT's composer.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from plan_the_views import View, plan_text, rules_text

HERE = Path(__file__).resolve().parent

LOOKS = {
    "photo": dict(
        short="a photoreal architectural render",
        before="a high-quality photograph of exactly the same scene, as if shot on a full-frame camera",
        look=("A real photograph, not a CGI or game render: natural colour, the before's season, sky and light, crisp detail, "
              "true-to-life materials. People at true scale (a person is 1.7 m), a few of them, none close to the camera. "
              "The same 3:2 landscape frame as the before."),
    ),
    "drawing": dict(
        short="an architectural rendering",
        before=("an architectural rendering of exactly the same scene in the style below, "
                "showing the existing condition"),
        look=("A restrained architectural rendering of the kind a landscape architecture firm puts in front of a community board "
              "or NYC Parks: a soft daylight perspective, gently simplified, not a photograph. Clean surfaces with real "
              "materials kept legible (hex pavers, timber, granite, black steel), soft shadows from a high afternoon sun, "
              "a light watercolour wash in the foliage and sky, a muted natural palette (warm greys, sage and olive greens, "
              "autumn ochres), fine dark linework only where it clarifies an edge. Entourage: a few people drawn simply "
              "but in true proportion (a person is 1.7 m), walking, cycling, sitting; none close to the camera. The same "
              "late-autumn season as the photograph. The same 3:2 landscape frame."),
    ),
}

PLACES = {
    "v1": ("the Exit 12N off-ramp in Riverside Park, Manhattan, at W 119th St, looking south-southwest down the ramp toward the "
           "Henry Hudson Parkway",
           "the ramp, its curbs and lane markings, the car, the guardrails, the lamp posts, the tennis courts with their blue "
           "windscreens on the left, the small fenced planting with a white sign at the far left, every tree"),
    "v2": ("the Exit 12N off-ramp in Riverside Park, Manhattan, at W 120th St, looking northeast up the ramp",
           "the ramp, its curbs, lane markings and the white X on it, both guardrails, the tall lamp posts, the black fence and the "
           "tall grasses inside it on the right, every tree"),
    "v3": ("the Exit 12N off-ramp in Riverside Park, Manhattan, at W 121st St, looking north-northeast up the ramp, with a wide "
           "lawn on its left between the ramp and the edge of the drop to the rail and the Henry Hudson Parkway",
           "the ramp, its curbs and lane markings, the guardrail on the right, the lamp posts, the lawn and the grey grate and "
           "white tent on it, the big bare tree overhanging the left, every tree on the slope"),
    "v4": ("the north end of the Exit 12N off-ramp, Manhattan, looking north-northeast to where it meets St Clair Place under the "
           "steel arches of the Riverside Drive viaduct; the rail line runs behind the tall black fence on the left",
           "the ramp and its curbs and markings, the tall black iron fence on the left, the lamp post, the viaduct arches, the "
           "traffic lights and cars at St Clair Place, every tree"),
    "v5": ("the south end of the Exit 12N off-ramp in Riverside Park, Manhattan, near W 118th St, where it leaves the Henry "
           "Hudson Parkway; looking south-southwest with the wooded slope on the left and the parkway and the Hudson River on "
           "the right",
           "the ramp lane and the car on it, the parkway lanes, their markings and traffic, the hatched gore, the median "
           "guardrail, the lamp posts, the yellow call box on its post, the grass verge, every tree, the river and the far shore"),
    "v6": ("the Exit 12N off-ramp in Riverside Park, Manhattan, near W 123rd St, looking south-southwest down the ramp, with the "
           "wooded slope rising on the left and a guardrail and scrub on the right above the rail line, glimpses of the Hudson "
           "beyond",
           "the ramp, its curbs, the yellow edge line, the lane markings and the white X on it, the two cars, the lamp posts, the "
           "guardrail, every tree, the scrub and the leaves on the slope"),
}

CHECKS = """Before you finish, check the picture and fix anything that fails:
- Every structure is physically possible and complete: stairs and ramps reach the ground at both ends, decks have supports, rails run where there is a drop.
- Every path connects at both ends.
- Scale: a person is 1.7 m, a parkway lane 3.6 m, a basketball court 28.7 × 15.2 m.
- The parkway, the on-ramp back, the viaduct, the rail, Riverside Drive and the river are exactly as in the before, traffic included.
- Nothing is added that the plan does not ask for.
- Where the plan says the roadbed is gone, no asphalt road, lane line or roadway guardrail remains.
- The safety items are there: high fences at ball courts beside a drop, fences between people and traffic, guards on every edge.
- Shadows and light agree with the before.
- There is no text, lettering, logo or watermark anywhere."""


def style_text(look: str) -> str:
    t = (HERE / "style-guide.md").read_text()
    t = t.split("\n## Sources")[0]
    t = t.replace("{LOOK}", LOOKS[look]["look"])
    t = re.sub(r"^# .*\n+", "", t)
    t = re.sub(r"^One page that every prompt includes\. ", "", t)
    t = re.sub(r"\n(Chosen on|Format:)[^\n]*\n", "\n", t)       # why the look was chosen is for people, not the model
    return t.strip()


def before(view: View, look: str) -> str:
    place, objects = PLACES[view.name]
    style = "" if look == "photo" else "\n\nThe style, which the after picture will share:\n" + LOOKS[look]["look"]
    return f"""Step 1 of 2: the before picture.

The attached image is a Google Street View frame of {place}. Regenerate it as {LOOKS[look]['before']}, for a community board's before-and-after pair.

Keep everything identical: the camera position, eye height, lens and framing, the horizon and perspective, and every object in its exact place, size and shape ({objects}). Keep the season.

Improve only the image quality: remove the Street View compression blur, smearing, stitching seams and any faint "© Google" marks, and restore crisp detail.{style}

Do not add, remove, move or straighten anything. Same 3:2 landscape frame. No text."""


def after(view: View, look: str) -> str:
    zones = "\n".join(f"- {z.label}" for z in dict((z.label, z) for z in view.zones).values())
    away = ("\n- the roadbed voted away, hatched grey and white" if view.removed else "")
    return f"""Step 2 of 2: the after picture.

Edit the before picture you just made (not the images attached now) into {LOOKS[look]['short']} of what neighbours voted for here, seen from exactly the same spot after it is built. Keep the before's camera, lens, horizon, perspective and framing exactly.

The two attached images come from survey data (the city's map and a 1 m terrain model) projected into this exact camera:
- The first is a zoning sketch: the same view, with each voted item's zone as a numbered translucent colour. Fences and rails show as light veils.
- The second is a plan: the same numbered zones from above, with the camera and the edges of its view.

The zones in the sketch:
{zones}{away}

Put each item roughly in its zone and arrange it as the site plan below says. A zone shows where something goes, not its exact outline. Do not draw the sketch's colours, hatching, outlines, numbers or labels.

Site plan for this view:

{plan_text(view.name)}

Rules for every view:

{rules_text()}

Style guide:

{style_text(look)}

{CHECKS}"""


def paste_js(text: str) -> str:
    return ("const text = " + json.dumps(text) + "; const el = document.querySelector('.ProseMirror'); el.focus(); "
            "const dt = new DataTransfer(); dt.setData('text/plain', text); "
            "el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); el.innerText.length")


def fix_js(text: str) -> str:
    return paste_js(text)
