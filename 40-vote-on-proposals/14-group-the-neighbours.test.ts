import { describe, expect, it } from "vitest";
import library from "./personas.json";
import { DIDNT_SAY, NEIGHBOUR_GROUPS, cleanGroups, groupsLine, personasOfGroups, questionFor } from "./14-group-the-neighbours";

describe("the nine groups of the first visit's question (Eric's answer 54)", () => {
  it("are nine, in Eric's order and words", () => {
    expect(NEIGHBOUR_GROUPS.map((g) => g.label)).toEqual([
      "I walk here", "I need an easy, safe path", "I bike here", "I drive or ride transit", "I'm here with kids, or I'm a kid",
      "I play or work out here", "I sit and stay a while", "I come for the river and the green", "I come for events, art or the market",
    ]);
  });
  it("map every persona that may be shown exactly once, and never the sensitive one", () => {
    const all = NEIGHBOUR_GROUPS.flatMap((g) => g.personas);
    const shown = (library.personas as { id: string; sensitive?: boolean }[]).filter((p) => !p.sensitive).map((p) => p.id);
    expect(all.length).toBe(50);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...shown].sort());
    expect(all).not.toContain("unhoused-neighbour");
  });
  it("give the personas of what was picked, in the groups' order, for the Add menu's first level", () => {
    expect(personasOfGroups(["bike"])).toEqual(["cyclist", "bike-commuter", "learner-rider", "delivery-rider"]);
    expect(personasOfGroups(["sit", "walk"])).toEqual(["walker", "dog-walker", "runner", "bench-regular", "remote-worker", "lunch-break-worker", "picnicker", "shade-seeker"]);
    expect(personasOfGroups([])).toEqual([]);
  });
});

describe("cleanGroups", () => {
  it("keeps known ids once, in the groups' order, and drops the rest", () => {
    expect(cleanGroups(["sit", "walk", "sit", "nope", 3])).toEqual(["walk", "sit"]);
    expect(cleanGroups("walk")).toEqual([]);
    expect(cleanGroups(null)).toEqual([]);
  });
});

describe("the words", () => {
  it("name the place: Exit 12N's ramp, or the area's own", () => {
    expect(questionFor(null)).toBe("What brings you to the old Exit 12N ramp?");
    expect(questionFor("Riverside Park")).toBe("What brings you to Riverside Park?");
  });
  it("say what was picked, or Didn't say", () => {
    expect(groupsLine(["walk", "bike"])).toBe("I walk here, I bike here");
    expect(groupsLine([])).toBe(DIDNT_SAY);
    expect(DIDNT_SAY).toBe("Didn't say");
  });
});
