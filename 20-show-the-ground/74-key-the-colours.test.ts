import { describe, expect, it } from "vitest";
import { serving } from "@vote-on-proposals/13-serve-by-persona";
import { OTHER_COLOUR, typeColor } from "@vote-on-proposals/12-group-the-types";
import { groupKeyHtml, groupKeyRows, groupsInUse } from "./74-key-the-colours";

const sub = (typeId: string, dirs: number[]) => ({ typeId, votes: dirs.map((dir) => ({ dir })) });
const groupIds = serving.groups.map((g) => g.id);

describe("the groups in use", () => {
  it("are those of the drawings someone is for, once each, in the groups' order", () => {
    const subs = [sub("dog-run", [1]), sub("add-crosswalk", [1, 1]), sub("dog-run", [1]), sub("add-bike-lane", [-1])];
    const ids = groupsInUse(subs);
    expect(ids).toEqual(["getting-around", "daily-regulars"]);
    expect(ids).toEqual(groupIds.filter((g) => ids.includes(g)));
  });
  it("leave out the group of a drawing no one is for", () => {
    expect(groupsInUse([sub("climbing-boulder", [-1]), sub("add-tree", [1])])).toEqual([serving.groupOf("add-tree")!.id]);
  });
  it("puts Other last", () => {
    expect(groupsInUse([sub("create-your-own", [1]), sub("add-tree", [1])])).toEqual([serving.groupOf("add-tree")!.id, "other"]);
  });
});

describe("the key's rows", () => {
  it("take each group's own colour and name, the colour the map paints with, and drop unknown ids", () => {
    const rows = groupKeyRows(["players", "getting-around", "nope"]);
    expect(rows.map((r) => r.id)).toEqual(["getting-around", "players"]);
    expect(rows.map((r) => r.label)).toEqual(["Getting around", "Players"]);
    expect(rows[1]!.color).toBe(typeColor("climbing-boulder"));
    for (const r of rows) expect(r.color).toBe(serving.groups.find((g) => g.id === r.id)!.colour);
  });
  it("name Other in grey", () => {
    expect(groupKeyRows(["other"])).toEqual([{ id: "other", label: "Other", color: OTHER_COLOUR }]);
  });
  it("render as a list with a swatch each, or a line when nothing is on the map", () => {
    const html = groupKeyHtml(groupKeyRows(["players"]));
    expect(html).toContain(`data-group="players"`);
    expect(html).toContain(`class="swatch" style="background:${typeColor("climbing-boulder")}"`);
    expect(html).toContain("Players");
    expect(groupKeyHtml([])).toContain("Nothing on the map yet");
  });
});
