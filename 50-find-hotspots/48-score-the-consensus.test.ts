import { describe, expect, it } from "vitest";
import { CONSENSUS, activityFloor, scoreTheConsensus, votersOnTheMap } from "./48-score-the-consensus";

type Row = { typeId: string; votes: { voterId: string; dir: 1 | -1 }[] };
const up = (...ids: string[]) => ids.map((voterId) => ({ voterId, dir: 1 as const }));
const down = (...ids: string[]) => ids.map((voterId) => ({ voterId, dir: -1 as const }));
const row = (typeId: string, votes: Row["votes"]): Row => ({ typeId, votes });

describe("emerging consensus", () => {
  it("keeps its thresholds in one constant", () => {
    expect(CONSENSUS).toEqual({ minVoters: 2, voterShare: 0.1, maxConflict: 0.35 });
  });

  it("asks for 2 voters on a near-empty map and 10% of the map's voters once it fills", () => {
    expect(activityFloor(0)).toBe(2);
    expect(activityFloor(5)).toBe(2);
    expect(activityFloor(20)).toBe(2);
    expect(activityFloor(21)).toBe(3);
    expect(activityFloor(100)).toBe(10);
  });

  it("counts the distinct voters on the map", () => {
    expect(votersOnTheMap([row("add-tree", up("a", "b")), row("add-bench", [...up("b"), ...down("c")])])).toBe(3);
  });

  it("finds a cluster where several people back the same type and nobody objects", () => {
    const s = scoreTheConsensus("add-tree", [row("add-tree", up("a", "b")), row("add-tree", up("c", "a"))], 3);
    expect(s).toEqual({ activity: 3, conflict: 0, emerging: true });
  });

  it("rejects a lone vote: activity 1 is under the floor", () => {
    expect(scoreTheConsensus("add-tree", [row("add-tree", up("a"))], 1).emerging).toBe(false);
  });

  it("counts votes against and votes for another type as conflict", () => {
    // 3 for the dominant type; 1 against it and 2 for a bench: conflict = 1 − 3/6 = 0.5
    const s = scoreTheConsensus("add-tree", [row("add-tree", [...up("a", "b", "c"), ...down("d")]), row("add-bench", up("e", "f"))], 6);
    expect(s.activity).toBe(6);
    expect(s.conflict).toBeCloseTo(0.5);
    expect(s.emerging).toBe(false);
  });

  it("tolerates a little dissent: 1 against out of 5 is conflict 0.2", () => {
    const s = scoreTheConsensus("add-tree", [row("add-tree", [...up("a", "b", "c", "d"), ...down("e")])], 5);
    expect(s.conflict).toBeCloseTo(0.2);
    expect(s.emerging).toBe(true);
  });

  it("raises the bar as the map fills: 3 voters are not enough when 40 people vote", () => {
    const rows = [row("add-tree", up("a", "b", "c"))];
    expect(scoreTheConsensus("add-tree", rows, 3).emerging).toBe(true);
    expect(scoreTheConsensus("add-tree", rows, 40).emerging).toBe(false);
  });

  it("treats a cluster with no votes as all conflict, never consensus", () => {
    expect(scoreTheConsensus("add-tree", [row("add-tree", [])], 0)).toEqual({ activity: 0, conflict: 1, emerging: false });
  });
});
