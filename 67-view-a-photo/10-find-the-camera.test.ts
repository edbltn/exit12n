// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("stage 1, pose", () => {
  it.skip("takes a whole hint as it is, and still measures its error", () => {
    notBuilt("a Street View link's position, heading, pitch and field of view come back unchanged with from: given, and errorUV is measured against the survey, not assumed");
  });
  it.skip("finds a made-up camera again", () => {
    notBuilt("on synthetic ground with 12 surveyed points, a camera moved 3 m and turned 4 degrees from its hint is found to within 0.25 m, 0.2 degrees and 0.2 degrees of field of view");
  });
  it.skip("fits the six 2026-11-10 frames as well as the Python did", () => {
    notBuilt("for panos ljgR, XG0f, qdLc, W6gg and NYxB the fitted correction is within 0.5 m of panos.json's dx, dy and eye, and errorUV is at most MAX_POSE_ERROR_UV");
  });
  it.skip("finds a phone photo from its GPS and four marked places", () => {
    notBuilt("for each of Morwenna's test photos (position hint good to 10 m, four matches), 8 held-out surveyed points land within 1% of the photo's width of where she marked them");
  });
  it.skip("says no when it cannot tell", () => {
    notBuilt("a photo of sky, a photo taken off the board, and a hint with two matches each give ok: false with a reason, never a pose");
  });
});
