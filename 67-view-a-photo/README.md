Link the map and a photo both ways: find where a photo was taken, show every proposal and its votes on it at any zoom, let people vote and comment on the photo, and carry that back to the map as votes and alternate proposals.

# 67-view-a-photo

A skeleton (2026-11-25): the contract, one stub per stage and the acceptance checks, written as skipped tests. Nothing here runs in the app yet and nothing imports it. It grows out of the before-and-after pictures of 2026-11-10 (`65-render-the-votes/` on branch `renders-round-3-2026-11-10`), which went one way, map to picture, by hand.

## The stages

Each stage takes the one before's output and nothing else, so each can be built, checked and replaced alone. The types are in `05-define-the-contract.ts`.

1. Pose (`10-find-the-camera.ts`). A `Photo` and a `PoseHint` in, a `CameraPose` or a refusal out. A whole hint (a Street View link, a surveyed position) is taken as given; a partial one (a phone's GPS and compass, a few places a person marked) is solved against the survey. Either way the pose carries its measured error, and a pose over the limit is a refusal.
2. Projection (`20-project-the-proposals.ts`). A `CameraPose` and the map's submissions in, a `Projection` out: each proposal's visible outline on the photo, its votes, whether the top map shows it, or that it is hidden or out of frame.
3. Render (`30-render-the-view.ts`). A `Projection` and a `PhotoWindow` in, a `RenderedView` out: the photo cut to the window, the exact overlay, the drawn after when one passed its checks, and which proposal is under any place.
4. Photo UI (`40-vote-on-the-photo.ts`). A `RenderedView` in, `PhotoInput`s out: a vote on a proposal, a vote on a section, a comment on a section.
5. Back-projection (`50-carry-it-back-to-the-map.ts`). A `PhotoInput` and the `CameraPose` in, a `MapChange` out: a vote, an alternate proposal that waits for one tap, a note, or nothing with a reason. The change is written through the votes API, so every open map updates as it does for any vote.

A place on the photo is always a fraction of the whole photo, and a place on the ground is always local metres. Pixels appear only in a `PhotoWindow`.

## What a photo may be

A photo the team took itself, a Street View frame, or a picture of the app's own 3D scene. Street View frames and pictures made from them stay out of git and off the public page: Google's terms limit what may be done with its imagery. The end-to-end test uses the app's own scene, which borrows nothing and whose camera is known exactly.

A phone photo's location is read for the pose before the photo is stored, and the stored copy carries none of it, as `30-draw-proposals/88-attach-a-photo.ts` already does for a ponding report.

## Files

- `00-view-a-photo.test.ts`: the end-to-end check, on a made-up photo and on a real one.
- `00-view-a-photo.ts`: the front door: map to photo (stages 1 to 3) and photo to map (stage 5 on what stage 4 collected).
- `05-define-the-contract.ts`: what each stage takes and hands on.
- `10-find-the-camera.test.ts`: stage 1's checks: a given pose, a made-up camera found again, the six 2026-11-10 frames, a phone photo, and saying no.
- `10-find-the-camera.ts`: stage 1, pose (a stub that throws).
- `20-project-the-proposals.test.ts`: stage 2's checks: arithmetic on flat ground, agreement with the Python camera, hiding, zoom, every proposal and vote carried.
- `20-project-the-proposals.ts`: stage 2, projection (a stub that throws).
- `30-render-the-view.test.ts`: stage 3's checks: the same bytes twice, the overlay kept on the photo at every zoom, what is under a place, a drawn after only when it holds the frame, no Street View frame in public.
- `30-render-the-view.ts`: stage 3, render (a stub that throws).
- `40-vote-on-the-photo.test.ts`: stage 4's checks: one tap to vote, a section to comment on, every proposal shown, a phone, nothing written.
- `40-vote-on-the-photo.ts`: stage 4, the photo UI (a stub that throws).
- `50-carry-it-back-to-the-map.test.ts`: stage 5's checks: to the ground and back, the sky refused, a vote, a section, a comment, how sure it is.
- `50-carry-it-back-to-the-map.ts`: stage 5, back-projection (a stub that throws).
