// Placeholders: each is skipped and would fail, with the acceptance check it stands for written in it. Building a stage
// means replacing its placeholders with tests that do what they say, and watching them fail first.
import { describe, it } from "vitest";

const notBuilt = (check: string): never => { throw new Error(`not built: ${check}`); };

describe("stage 5, back-projection", () => {
  it.skip("goes to the ground and back", () => {
    notBuilt("a ground point within 50 m of the camera, sent to the photo by toPhoto and back by toGround, returns within 0.5 m; at 150 m within 3 m");
  });
  it.skip("refuses the sky", () => {
    notBuilt("a place above the horizon, and one whose ground is past 300 m, give null and a MapChange of nothing with a reason a person can read");
  });
  it.skip("a vote on a proposal is that proposal's vote", () => {
    notBuilt("a vote input carries its proposalId straight to a vote change: no geometry, no question");
  });
  it.skip("a vote on a section goes to what is there", () => {
    notBuilt("a section covering one proposal votes on it; covering three of one type it votes on the most voted; covering none it becomes an alternate that asks first (the route stream's area rule, Eric 2026-11-12)");
  });
  it.skip("a comment that names a thing becomes an alternate", () => {
    notBuilt("\"a bench here instead\" on empty ground drafts an add-bench at the patch's centre with the comment as its note and waits for one tap; a comment with no thing in it becomes a note on the proposal it covers");
  });
  it.skip("says how sure it is", () => {
    notBuilt("a patch's errorM grows with distance: under 1 m at 20 m, and a section whose far edge is over 10 m uncertain asks the person to mark it on a nearer photo");
  });
});
