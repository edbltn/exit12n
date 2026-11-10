Let a visitor tap a microphone and say what the map should do, decided by the shared, cheap decision endpoint, with one tap to confirm anything that writes.

The browser's own speech recognition (the Web Speech API) turns speech into words; this page never touches the audio and stores none, and where the browser has no recognition there is no button. The words go to `POST /api/decide` (`40-vote-on-proposals/51-decide-cheaply.py`) with a closed list of actions: go to a proposal by name (the most voted of each name) or to a named place (the camera's views), open the top proposals, go back to the first view, vote on the open proposal, hide or show the trees, the buildings or both, and put a new proposal of a type where the view is centred. The endpoint answers most lines from its local match in about a millisecond and asks Clef-flash only when unsure. A move, a list or a layer happens at once and says what it did in one line; a vote or a new proposal is said back and waits for one tap on Confirm (and lapses after 10 s); a line the endpoint is not sure of does nothing and says so.

`70-measure-the-decisions.py` measures the endpoint on the labelled lines in `utterances.json` (179) and `utterances-held-out.json` (60, written after the wording was adjusted on the first set), against always asking the model:

    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... .venv/bin/python 65-speak-to-the-map/70-measure-the-decisions.py [--lines utterances-held-out.json]

Without the token it measures the pipeline without a model, which is what the app does with the credential unset.

## Files

- `00-speak-to-the-map.ts`: Make the map's voice actions from the steps already up (the selection, votes and placing, the flights to a proposal and the top proposals, the camera's views and first view, the layers) and mount the microphone in the dock's `#voice-slot`, or floating when there is none.
- `10-list-the-actions.ts`: List the actions a line may ask for as the endpoint's choices, read its answer back into one action, and say each back in one line (test beside it).
- `20-ask-for-a-decision.ts`: Send the words and the choices to POST /api/decide and read the answer; no answer in time is "not understood".
- `30-follow-the-voice.ts`: Show the line heard, decide it, do a move at once, hold a vote or a new proposal for one Confirm tap, and do nothing when unsure (test beside it).
- `40-show-the-microphone.ts`: The microphone button and its one line, listening through the browser's speech recognition; mounted by one call, absent without recognition.
- `45-style-the-microphone.css`: The microphone's look, in the page's own tokens.
- `70-measure-the-decisions.py`: Measure accuracy, the share answered without a model, latency and cost per 1,000 decisions, for always asking the model and for the pipeline.
- `choices-for-the-eval.json`: The choices the page sends for `proposals-for-the-eval.json`, written by `10-list-the-actions.test.ts`.
- `proposals-for-the-eval.json`: Production's proposals of 2026-11-10 (id, type, name, net votes; no people), the evaluation's go-to choices.
- `utterances.json`: 179 labelled lines: commands, misheard words and lines that should do nothing.
- `utterances-held-out.json`: 60 more labelled lines, measured once after the wording was settled.
