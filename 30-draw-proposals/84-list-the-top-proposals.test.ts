import { describe, expect, it } from "vitest";
import { TOP_N, stepThrough, topListHtml, topProposals } from "./84-list-the-top-proposals";

type V = { voterId: string; dir: 1 | -1 };
const sub = (id: string, ups: number, downs: number, createdAt = 0) => ({
  id, createdAt, votes: [...Array.from({ length: ups }, (_, i): V => ({ voterId: `u${i}`, dir: 1 })), ...Array.from({ length: downs }, (_, i): V => ({ voterId: `d${i}`, dir: -1 }))],
});

describe("the top proposals", () => {
  it("ranks the most voted first by their count, ties by more votes, then the newest", () => {
    const list = topProposals([sub("a", 1, 0, 5), sub("b", 3, 1, 1), sub("c", 2, 0, 2), sub("d", 3, 1, 9), sub("e", 4, 2, 3)]);
    expect(list.map((s) => s.id)).toEqual(["e", "d", "b", "c", "a"]);
  });
  it("leaves out what no one is for (hidden), and keeps at most ten", () => {
    const many = Array.from({ length: 14 }, (_, i) => sub(`s${i}`, 1 + (i % 3), 0, i));
    expect(topProposals(many)).toHaveLength(TOP_N);
    expect(topProposals([sub("gone", 0, 2), sub("kept", 1, 0)]).map((s) => s.id)).toEqual(["kept"]);
  });
  it("steps through the list both ways, round, and from outside it to its ends", () => {
    const ids = ["a", "b", "c"];
    expect(stepThrough(ids, "a", 1)).toBe("b");
    expect(stepThrough(ids, "c", 1)).toBe("a");
    expect(stepThrough(ids, "a", -1)).toBe("c");
    expect(stepThrough(ids, "zz", 1)).toBe("a");
    expect(stepThrough(ids, null, -1)).toBe("c");
    expect(stepThrough([], "a", 1)).toBeNull();
  });
  it("lists each with its rank, name and count, each a button that opens it", () => {
    const html = topListHtml([{ id: "a<b", name: "Tennis <court>", net: 3, color: "#123456" }, { id: "c", name: "Bench", net: -1, color: "#654321" }], "c");
    expect(html).toContain('data-id="a&lt;b"');
    expect(html).toContain("Tennis &lt;court&gt;");
    expect(html).toMatch(/1\.[\s\S]*Tennis[\s\S]*\+3/);
    expect(html).toMatch(/2\.[\s\S]*Bench[\s\S]*−1/);
    expect(html).toContain('aria-current="true"');
    expect(topListHtml([], null)).toContain("Nothing proposed yet");
  });
});
