// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("the photo view, end to end", () => {
  it.skip("goes all the way round on a made-up photo", () => {
    notBuilt("a picture of the app's own 3D scene from a known camera stands in for a photo (no borrowed imagery): the pose is found within MAX_POSE_ERROR_UV; every proposal the scene shows is seen; a + on one of them in the photo is that proposal's + in the store; a section marked over a known 5 m patch of empty ground with \"a bench here\" becomes an add-bench within 1 m of the patch's centre; and a second open map receives both through the room without a reload");
  });
  it.skip("goes all the way round on a real photo", () => {
    notBuilt("the same on one of Morwenna's own photos of the ramp, by hand once and written down, before the photo view is shown to anyone outside the team");
  });
});
