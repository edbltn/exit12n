// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("stage 3, render", () => {
  it.skip("draws the same bytes from the same inputs", () => {
    notBuilt("the overlay of one Projection and one window is identical on two runs");
  });
  it.skip("keeps the overlay on the photo at every zoom", () => {
    notBuilt("a marked place stays within 1 px of its outline at 1x, 4x and 16x windows, and the photo layer is cut from the full-size source, not scaled up from the 1x picture");
  });
  it.skip("answers which proposal is under a place", () => {
    notBuilt("proposalAt returns the nearest visible proposal where two overlap on the photo, the front one's id, and null on empty ground and sky");
  });
  it.skip("shows a drawn after only when it holds the frame", () => {
    notBuilt("a drawn after whose SIFT and RANSAC drift from the photo is over MAX_DRAWN_DRIFT_UV, or that fails 55-check-the-after.py's outline check for any zone, is left out and the view says why");
  });
  it.skip("never shows a Street View frame on the public page", () => {
    notBuilt("a photo with source street-view renders in a local run and is refused where the build is public");
  });
});
