Let a visitor tap a microphone and say what the map should do, decided by the shared, cheap decision endpoint, with one tap to confirm anything that writes.

The browser's own speech recognition (the Web Speech API) turns speech into words; this page never touches the audio and stores none, and where the browser has no recognition the button opens a line to type in. The words go to `POST /api/decide` (`40-vote-on-proposals/51-decide-cheaply.py`) with a closed list of actions: go to a proposal by name (the most voted of each name) or to a named place (the camera's views), open the top proposals, go back to the first view, vote on the open proposal, hide or show the trees, the buildings or both, and put a new proposal of a type where the view is centred. The endpoint answers most lines from its local match in about a millisecond and asks Clef-flash only when unsure. A move, a list or a layer happens at once and says what it did in one line; a vote or a new proposal is said back and waits for one tap on Confirm (and lapses after 10 s); a line the endpoint is not sure of does nothing and says so.

`70-measure-the-decisions.py` measures the endpoint on the labelled lines in `utterances.json` (179) and `utterances-held-out.json` (60, written after the wording was adjusted on the first set), against always asking the model:

    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... .venv/bin/python 65-speak-to-the-map/70-measure-the-decisions.py [--lines utterances-held-out.json]

Without the token it measures the pipeline without a model, which is what the app does with the credential unset.

Places come from a voice index, one per area: a hierarchy of named places, bands of five cross streets, then each street, then the places by it (its corner and entrance, named and unnamed stairs, paths, parks, playgrounds, gardens, fields and courts, bridges, landmarks, the off-ramp's ends), each on a 20 m tile. `50-build-the-voice-index.py` builds it from the area's own data and writes `data/voice-index.json` (Exit 12N) and `data/<area>/voice-index.json`; rerun it when the area's data changes (its test fails until you do). Each line heard goes to `POST /api/decide/place` (`40-vote-on-proposals/53-walk-the-voice-index.py`) at the same time as `/api/decide`: a place it names is where the camera flies ("the bench by the 96th Street steps", "St. Clair entrance", "north end of the ramp"), or where a new proposal said with it is put ("put a bench by the 96th Street steps", after the tap); a vote, the list or a layer always goes first, and a named view stands unless the words named a place outright.

The decision model behind both is Clef-flash on Workers AI, inside the account's free 10,000 Neurons a day and each gate's ceiling; the place walk asks it only when the free local steps found nothing and a place is wanted (nothing else understood, a move, a new proposal). `75-measure-the-place-walk.py` measured it on `places-held-out.json` (61 descriptions, 2026-11-15) against Clef and two generative models on the same free allocation; the first run, before the review's fixes (a street's own words kept out of the places by it, a fallback guess never walked down):

| Model | Riverside right | Exit 12N right | Mean / max ms | $ per 1,000 lines |
|---|---|---|---|---|
| none (local steps only) | 81% | 83% | 15 / 223 | 0 |
| Clef-flash | 88% | 86% | 70 / 485 | 0.012 |
| Clef | 91% | 90% | 152 / 1,332 | 0.070 |
| Llama 3.1 8B (fp8 fast) | 81% | 83% | 154 / 1,013 | 0.014 |
| Granite 4.0 H micro | 81% | 83% | 134 / 1,141 | 0.003 |

and after them: local steps 84% / 83%, Clef-flash 91% / 86% (61 / 579 ms), Clef 91% / 90% (129 / 1,240 ms). Clef is at most a line or two ahead per area, within the noise of 30 lines, at twice the latency and six times the Neurons, and a walk can take three levels; Llama sent commands such as "turn off the trees" to a place; Granite never named one.

Every surveyed facility is sayable since 2026-11-15 (the shepherd found "where kids ride skateboards up near the hundred and tenth" answered nothing): the place facilities stand in ("Skate Park And Basketball Courts") and each facility's own name ("Hudson Beach") are places of their own; Exit 12N takes Riverside's survey of the park north of W 96th St (in-the-park.json, carried into its metres), OpenStreetMap's courts beyond it and the playgrounds, gardens and dog runs no map names, each by its nearest street; a street said without "street" ("the hundred and tenth") counts. The off-ramp's ends: the bare-earth heights cannot say which is the top (south end 3.77 m, north end 3.91 m, the high point 13.6 m mid-ramp on its embankment), so the way traffic runs does: start, bottom and foot are the south end, where the northbound exit leaves the parkway; end and top are the north end at St Clair Place. On the held-out set with 19 new lines for these (80 in all; "where people take their dogs" is now tuned, the named dog runs taking the unnamed ones' words): local steps 91% / 89%, Clef-flash 95% / 92% (60 / 606 ms).

On a phone the microphone floats on the right under the top bar, because the dock steps aside under a card. Where the browser has no speech recognition (Chrome on an iPhone, Firefox), or the microphone is refused (Safari with Siri off), the same button opens a line to type in.

## The voice log

Every line said to the map, typed in its place, or lost to the recognizer leaves one record, so that "voice did not work for this" can be looked up: the time, the interim and final words with the recognizer's confidence and language, what the voice index made of them (the entry, how it was found, its score and the places that scored next) or that the model's walk was asked for, the action decided and by what, what the map did and where on the map (or the line it showed instead), how long each step took, the build of the page and of the API, the user agent, the viewport, whether the page ran from the home screen, and whether it had the visitor's location. Never the audio (the page has none), never an address, never where the visitor is. The page sends it when the turn ends (`35-record-each-turn.ts` to `POST /api/voice/log`, `40-vote-on-proposals/54-keep-the-voice-log.py`); a record the API did not take waits in localStorage and goes on the next load; a vote or a new proposal is sent when it asks and again under the same id when the tap, the cancel or the lapse settles it. Rows are kept 90 days.

The log is off unless an environment turns it on: Riverside and staging do (`VOICE_LOG=on` in the two deploy scripts and `voiceLog` in `fast-lane.json`, kept in step by a test); Exit 12N production does not. Where it is off the page makes no log (nothing posted, no sentence at the microphone), both routes answer 404, and `/api/health` says `"voiceLog": false`.

Where it is on, it is everyone's use of the microphone, because the page cannot tell one phone from another. So the first tap on the microphone on a device shows one sentence, "What you say to the map is kept as text so we can fix what it gets wrong. No audio is kept.", and a device can name itself: opening the page once with `?device=eric-iphone` keeps that name in the browser (a home-screen copy has its own storage, so add it to the home screen from that link), and the name travels with each record. `?device=` takes it off.

Reading it is one command on this Mac, signed in to gcloud as an owner of the project (the key is in Secret Manager; nothing public can read the log):

    .venv/bin/python 65-speak-to-the-map/80-read-the-voice-log.py --env riverside --device eric-iphone
    .venv/bin/python 65-speak-to-the-map/80-read-the-voice-log.py --env riverside -n 50 --problems --since 2h

`--problems` keeps the lines that failed or whose outcome hung on the model; `--since` and `--until` take `90m`, `2h`, `3d` or a local time; `--env staging` reads staging's (production's is off); `--json` prints the records as kept.

## Files

- `00-speak-to-the-map.ts`: Make the map's voice actions from the steps already up (the selection, votes and placing, the flights to a proposal and the top proposals, the camera's views and first view, the layers) and mount the microphone in the dock's `#voice-slot`, or floating when there is none.
- `10-list-the-actions.ts`: List the actions a line may ask for as the endpoint's choices, read its answer back into one action, and say each back in one line (test beside it).
- `20-ask-for-a-decision.ts`: Send the words and the choices to POST /api/decide and read the answer; no answer in time is "not understood".
- `30-follow-the-voice.ts`: Show the line heard, decide it, do a move at once, hold a vote or a new proposal for one Confirm tap, and do nothing when unsure (test beside it).
- `35-record-each-turn.ts`: Make one record for each line heard, typed or lost, send it to the voice log when the turn ends, and hold what the API did not take until the next load; the device's random id and the name it gave itself (test beside it).
- `40-show-the-microphone.ts`: The microphone button and its one line, listening through the browser's speech recognition; mounted by one call, absent without recognition.
- `45-style-the-microphone.css`: The microphone's look, in the page's own tokens.
- `50-build-the-voice-index.py`: Build an area's voice index from its data: bands of cross streets, the streets, the places by them with the ways people say them, each on its 20 m tile (test beside it).
- `70-measure-the-decisions.py`: Measure accuracy, the share answered without a model, latency and cost per 1,000 decisions, for always asking the model and for the pipeline.
- `75-measure-the-place-walk.py`: Measure POST /api/decide/place on the held-out place descriptions, per area and per model: right, right area, no model, calls, latency, dollars.
- `80-read-the-voice-log.py`: Print the last lines said to the map and what the app did with each, newest first, as plain text, for one device, a time window or only what went wrong (test beside it).
- `data/`: The voice indexes `50-build-the-voice-index.py` writes, one per area, which the API image carries.
- `choices-for-the-eval.json`: The choices the page sends for `proposals-for-the-eval.json`, written by `10-list-the-actions.test.ts`.
- `proposals-for-the-eval.json`: Production's proposals of 2026-11-10 (id, type, name, net votes; no people), the evaluation's go-to choices.
- `utterances.json`: 179 labelled lines: commands, misheard words and lines that should do nothing.
- `places-held-out.json`: 80 spoken place descriptions, two areas, each with the places that count as right.
- `utterances-held-out.json`: 60 more labelled lines, measured once after the wording was settled.
