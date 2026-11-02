import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { withFamilies } from "./00-show-hotspots";

const sub = (id: string, typeId: string, votes: Submission["votes"]): Submission => ({
  id, kind: "point", typeId, widthM: 2, shape: "circle", color: "#000000", rotationDeg: 0,
  coords: [[0, 0, 0]], authorId: "a", votes, createdAt: 1, note: null,
});

describe("withFamilies", () => {
  it("marks a removal as one, and only a removal", () => {
    const rows = withFamilies([
      sub("rm", "remove-tree", [{ voterId: "a", dir: 1 }]),
      sub("add", "add-tree", [{ voterId: "a", dir: 1 }]),
      sub("mv", "move-court", [{ voterId: "a", dir: 1 }]),
    ]);
    expect(rows.map((r) => [r.id, r.familyId, r.removal])).toEqual([
      ["rm", "changes", true],
      ["add", rows[1]!.familyId, undefined],
      ["mv", "changes", undefined],
    ]);
  });

  it("drops a removal made by a keep: its only vote is its author's −1, which the finder would drop too", () => {
    expect(withFamilies([sub("rm", "remove-tree", [{ voterId: "a", dir: -1 }])])).toEqual([]);
  });
});
