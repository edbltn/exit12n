Show the final map: the map once every vote is counted, at https://exit12n.org/final/, where a visitor can only vote on what is shown, and the same selection read only for the results page.

# 47-show-the-final-map

Eric, 11/21: "a static final map ... No placing objects. Users can only vote on what's shown. Shows the max-phase view: the map that results once all votes are counted, i.e. the top-proposal algorithm's output at the max phase", with the DFS tiebreak of step 45, and (his addendum) the results page at https://exit12n.org/results/ must show exactly these proposals without choosing them a second way.

The page is the app's own bundle built with `VITE_VIEW=final` (`05-start-the-app.ts` then starts this folder's front door instead of the editor; the editor's code is not in that bundle). `70-deploy-the-prototype/32-publish-the-final-map.sh` builds it and publishes it in its own folder of a site, and nothing else there.

## How it works

`10-choose-the-final-map.ts` is the one function. `chooseTheFinalMap` is step 45's `chooseTopMap` at the last phase (past every phase there is, so the top map stops at its `maxPhase`), with Eric's switches (votes up to the phase, joint votes once a fellow member is in, phases pooled, Eric 11/22 10:25: the final tally, no phase goes first): every proposal and every vote counts, and a tie among conflicting proposals goes to the branch that lets the most votes show, joint votes switched on as their members go in (45/30's search; there is no random draw anywhere in it). Production's API serves no phase and no joint votes; a feed without them reads as one phase, which is then the last, and no joints. `finalMapOf` adds the rows the results page reads: id, name and type, place or path, a change's action (remove, move), the footprint's coordinates in local metres and as lat/lon, its area (the measure the conflicts use), where it sits along the ramp (the nearest of site.json's two ramp ways, metres along it from its first point and metres off it), the land cover under it (the shares of step 15's surface classes on a 2 m grid, or "park ground" where no surface is laid), and its votes for and against and its score. No two proposals it shows collide by step 45's rule (Eric, 11/21 18:38 and 11/22 09:59): a path and an object never collide, a removal collides with removals only, two with one name never collide (45-choose-the-top-map/README.md), and the test beside it checks the rows of production's proposals of 11/21 with `collisionsAmongSubmissions` (77 shown; 54 at 18:38, 60 with removals standing aside, 65 before one name never collided).

`15-ask-the-votes-api.ts` makes the page's three calls, the ones production has always served: GET /me (the counting id, to show my vote), GET /submissions and POST /submissions/{id}/vote with `{dir}`, each with the browser's voter id (the editor's own, kept in this origin's storage) and nothing else.

`00-show-the-final-map.ts` puts the ground up as the editor does (step 20: the board, the streets, the structures, the one bar with its menu of views), and on it only the final map's proposals, drawn by step 30's painter and objects (changes to what is there by step 30's change objects) under a filter of exactly the selection: no faint losers, nothing kept for being one's own. The drawing tool is there to hold and draw the proposals only: its store takes votes and refuses everything else, nothing is placeable anywhere, no handle is drawn, and no pointer gesture, key, voice line or address reaches a write but the card's two buttons. A tap (not a drag) takes the shown proposal under it, an object standing in front first, then a footprint, a change's too; a pin over a small one does the same. The map is chosen again (12) once per burst of changes, and only when the proposals or their votes changed. The proposals are read again every 5 s while the tab is shown; a list asked for before my last vote landed is dropped. A vote's answer is taken at once and the map chooses again.

`20-open-a-proposal.ts` is the card: the name, what it is, its note, "N for · M against", For and Against (the one pressed is filled; pressing it again takes the vote back), and whether it is on the final map now. On a phone it is a sheet at the bottom; on a desk a plate at the right.

`30-share-the-top-proposals.ts` is the results page's module, built on its own as `top-proposals.js` beside the page (`35-build-the-module.config.ts`): `topProposals()` reads GET /submissions from the API the build names and returns `finalMapOf`'s map, placed on `final-ground.json` (beside it) for the ramp and the land cover. `40-write-the-final-files.ts` writes `final-ground.json` (the origin, the ramp, the cover grid run-length coded) and, at a publish, `top-proposals.json`: the same map from one read of the feed, with the time it was read, for a reader without scripts.

## Files

- `00-show-the-final-map.ts`: The front door of the page at /final/: the ground, the final map's proposals only, a tap opens a card, a vote recomputes; the store takes votes only (`voteOnly`).
- `10-choose-the-final-map.ts`: The one function: the top map at the last phase (`chooseTheFinalMap`) and its rows for the results page (`finalMapOf`, `alongTheRamp`, `coverUnder`) (test beside it).
- `12-keep-the-map-chosen.ts`: Choose the map once per burst of changes and only when the proposals or their votes changed, never for its own filter (the 11/21 freeze: a filter with phase NaN was never the same filter, so the page chose again forever) (test beside it, on production's proposals of 11/21 in `fixtures/`).
- `15-ask-the-votes-api.ts`: The page's three calls to the votes API, production's routes, the voter id and nothing else (test beside it).
- `20-open-a-proposal.ts`: The card: name, kind, note, votes for and against, For and Against.
- `30-share-the-top-proposals.ts`: The results page's module (`top-proposals.js`): the feed, the page's own selection, the rows placed on the ground file (test beside it).
- `35-build-the-module.config.ts`: Vite's library build of that module.
- `40-write-the-final-files.ts`: Write `final-ground.json` (ramp and land cover) and `top-proposals.json` (the snapshot) beside the page.
- `90-style-the-final-map.css`: The line under the bar and the card, in the editor's look.

Also here: `fixtures/production-2026-11-21.json` (production's 104 proposals as read on 11/21, voter and author hashes replaced by p1, p2, …).
