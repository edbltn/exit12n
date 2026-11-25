// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("stage 4, the photo UI", () => {
  it.skip("votes on a proposal with one tap", () => {
    notBuilt("a tap on a proposal's outline opens its name, its count and + and -; a tap on + reports one vote input with that proposal's id and dir 1, and a second tap takes it back with dir 0");
  });
  it.skip("marks a section to comment on", () => {
    notBuilt("a drag reports a comment input whose section is in fractions of the whole photo, the same section whatever the zoom it was drawn at");
  });
  it.skip("shows every proposal, and says what is hidden", () => {
    notBuilt("each seen proposal has an outline and a label on its visible part; behind and outside ones are counted in one line (12 more are out of this photo)");
  });
  it.skip("works on a phone", () => {
    notBuilt("at 390 px wide every control is at least 44 px, pinch zooms the photo and never the page, and nothing scrolls sideways");
  });
  it.skip("writes nothing itself", () => {
    notBuilt("with no handler attached, taps and drags change no stored vote");
  });
});
