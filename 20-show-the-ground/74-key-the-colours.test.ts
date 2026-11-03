import { describe, expect, it } from "vitest";
import { FAMILIES, familyColor, familyOf } from "@vote-on-proposals/12-group-the-types";
import { familiesInUse, familyKeyHtml, familyKeyRows } from "./74-key-the-colours";

const sub = (typeId: string, dirs: number[]) => ({ typeId, votes: dirs.map((dir) => ({ dir })) });

describe("the families in use", () => {
  it("are those of the drawings someone is for, once each, in the families' order", () => {
    const subs = [sub("add-tree", [1]), sub("add-bench", [1, 1]), sub("add-tree", [1]), sub("add-bike-lane", [-1])];
    const ids = familiesInUse(subs);
    expect(ids).toEqual([familyOf("add-tree").id, familyOf("add-bench").id].sort((a, b) => FAMILIES.findIndex((f) => f.id === a) - FAMILIES.findIndex((f) => f.id === b)));
    expect(ids).not.toContain(familyOf("add-bike-lane").id); // no + on it: not on the map
  });
  it("puts Other last", () => {
    expect(familiesInUse([sub("create-your-own", [1]), sub("add-tree", [1])])).toEqual([familyOf("add-tree").id, "other"]);
  });
});

describe("the key's rows", () => {
  it("take each family's own colour and label, no new colours, and drop unknown ids", () => {
    const rows = familyKeyRows(["sitting", "greening", "nope"]);
    expect(rows.map((r) => r.id)).toEqual(["greening", "sitting"]);
    for (const r of rows) expect(r.color).toBe(familyColor(r.id));
    expect(rows[0]!.label).toBe(FAMILIES.find((f) => f.id === "greening")!.label);
  });
  it("render as a list with a swatch each, or a line when nothing is on the map", () => {
    const html = familyKeyHtml(familyKeyRows(["play"]));
    expect(html).toContain(`data-family="play"`);
    expect(html).toContain(`class="swatch" style="background:${familyColor("play")}"`);
    expect(html).toContain("Play and sport");
    expect(familyKeyHtml([])).toContain("Nothing on the map yet");
  });
});
