// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("stage 2, projection", () => {
  it.skip("puts a square on flat ground where arithmetic says", () => {
    notBuilt("a 10 m square centred 20 m ahead of a level camera 2.5 m up with a 50 degree field of view has its four corners within 0.0005 of the hand-computed (u, v)");
  });
  it.skip("agrees with the Python camera", () => {
    notBuilt("for the six 2026-11-10 views, 200 ground points go to the same (u, v) as 20-aim-the-camera.py's, within 1 px at 1258 px (a fixture written once by the Python)");
  });
  it.skip("hides what the ground hides", () => {
    notBuilt("a bench behind a 6 m rise is where: behind with no outline; the same bench in front is seen; one behind the camera is outside");
  });
  it.skip("does not depend on the zoom", () => {
    notBuilt("outlines are in fractions of the whole photo: the same pose gives the same Projection whatever window is later rendered");
  });
  it.skip("carries every proposal and its votes", () => {
    notBuilt("133 submissions in give 133 ProjectedProposals out, each with the up and down counts of the votes API and top set exactly as chooseTopMap sets it at that turn");
  });
});
