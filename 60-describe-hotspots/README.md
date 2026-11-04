Tie a Tales description room to each hotspot, seeded with the hotspot's vote summary, so people can write up what the area needs.

Since 2026-11-04 the room is no longer offered from the app (Eric: "people can just add a note when they create the proposal"); the step stays in the tree, unwired from `05-start-the-app.ts`, and `check-it-works/40-describe-in-tales.mjs` is left out of the build suite.

## Files

- `00-describe-hotspots.ts`: Post the summary, open the signed room in a new tab, and show the description in the hotspot card as City Edit does ("Add description" / "Edit description"), following the hotspot the app says is selected; hidden when the API opens no rooms.
- `10-describe-hotspots.py`: Build the prompt, sign the open-link, remember the turn in the votes API's store, take the closure (test beside it); without `TALES_BASE_URL` (production) it opens no rooms and `GET /api/hotspots/tales` says so.
- `20-fake-a-tales-room.py`: A dev-only fake Tales room that verifies the link and posts the description back (local namespace only).

Also here: `tales_link.py` (borrowed verbatim from City Edit: the signed open-link contract (exempt from numbering)); `place_summary.py` (borrowed verbatim from City Edit: the templated summary lines, PRD 0013 (exempt)).
