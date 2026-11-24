import { describe, expect, it } from "vitest";
import { splitTheLine, noteOf } from "./22-split-the-line";

describe("splitting a line into the thing and the place", () => {
  it("takes \"here\" and its near forms as where he stands, and leaves the thing", () => {
    const here = (said: string) => { const s = splitTheLine(said); return [s.thing, s.where]; };
    expect(here("Place a water fountain here")).toEqual(["Place a water fountain", "here"]);
    expect(here("Add a water fountain where I'm at")).toEqual(["Add a water fountain", "here"]);
    expect(here("add a water fountain where I’m at")).toEqual(["add a water fountain", "here"]);
    expect(here("Add a bench where I am standing")).toEqual(["Add a bench", "here"]);
    expect(here("put a bench where I'm standing")).toEqual(["put a bench", "here"]);
    expect(here("Put a bench where I stand")).toEqual(["Put a bench", "here"]);
    expect(here("add a bench right here")).toEqual(["add a bench", "here"]);
    expect(here("add a bench at my location")).toEqual(["add a bench", "here"]);
    expect(here("put a bench near me")).toEqual(["put a bench", "here"]);
    expect(here("here, add a trash can")).toEqual(["add a trash can", "here"]);
  });

  it("splits a thing and a place at the word that joins them", () => {
    const s = splitTheLine("Add a bike rack to the tennis courts on the north end");
    expect(s).toMatchObject({ thing: "Add a bike rack", where: "place", place: "the tennis courts on the north end", beside: true });
    expect(splitTheLine("Add a bike rack near the tennis courts on the north end")).toMatchObject({ thing: "Add a bike rack", place: "the tennis courts on the north end", beside: true });
    expect(splitTheLine("add a bench by the hippo playground")).toMatchObject({ thing: "add a bench", place: "the hippo playground", beside: true });
    expect(splitTheLine("put a bench next to the 96th street steps")).toMatchObject({ thing: "put a bench", place: "the 96th street steps", beside: true });
    expect(splitTheLine("put a bench in front of the monument")).toMatchObject({ thing: "put a bench", place: "the monument", beside: true });
    expect(splitTheLine("add a bench at the north end of the ramp")).toMatchObject({ thing: "add a bench", place: "the north end of the ramp", beside: false });
    expect(splitTheLine("put a bench on 110th street")).toMatchObject({ thing: "put a bench", place: "110th street", beside: false });
  });

  it("splits only a line that asks for something new, and leaves any other line whole", () => {
    for (const said of ["show me the tennis courts near 96th", "the bench by the 96th Street steps", "hide the trees", "I like it here", "go to the north end of the ramp"]) {
      expect(splitTheLine(said), said).toMatchObject({ thing: said, where: null, place: null });
    }
  });

  it("does not take a preposition inside the thing for the place", () => {
    expect(splitTheLine("add a bike rack")).toMatchObject({ thing: "add a bike rack", where: null });
    expect(splitTheLine("add a place to sit by the river")).toMatchObject({ thing: "add a place to sit", place: "the river" });
  });
});

// The review of 2026-11-16: a "please" after the place was looked up as part of its name. (A question that holds "here",
// "show me what people want here", still splits: whether it adds anything is the decision's to say, and the flow asks
// where he stands only after it has, 30-follow-the-voice.)
describe("the politeness after a place", () => {
  it("is left out of the place", () => {
    expect(splitTheLine("put a bench by the river please")).toEqual({ thing: "put a bench", where: "place", place: "the river", beside: true });
    expect(splitTheLine("add a fountain near the tennis courts, thank you")).toMatchObject({ place: "the tennis courts" });
    expect(splitTheLine("put a bench by the river, please.")).toMatchObject({ place: "the river" });
    expect(splitTheLine("add a bench at Please Touch Garden")).toMatchObject({ place: "Please Touch Garden" }); // a name is not politeness
  });
  it("and a request that opens like a question is still split", () => {
    expect(splitTheLine("Where I'm standing, add a bench")).toMatchObject({ where: "here" });
    expect(splitTheLine("what about another bench by the river")).toMatchObject({ where: "place", place: "the river" });
    expect(splitTheLine("tell the city we need a bench here")).toMatchObject({ where: "here" });
  });
});

describe("the spoken description becomes the note", () => {
  const SYN = ["drinking fountain", "water fountain", "fountain", "bottle filler"];
  it("leaves the note empty for the type's own name, with or without the command and the place", () => {
    for (const said of ["add a water fountain", "Add a drinking fountain", "place a fountain here", "Put a new water fountain where I'm at", "add a bottle filler", "add one more fountain", "Add a water fountain by the tennis courts"]) {
      expect(noteOf(said, SYN), said).toBeNull();
    }
  });
  it("leaves it empty for the other ways of asking too, and for a plural", () => {
    for (const said of ["I want a water fountain here", "we need a drinking fountain", "could you add a fountain please", "add water fountains", "I'd like a fountain by the tennis courts", "please put a bottle filler here"]) {
      expect(noteOf(said, SYN), said).toBeNull();
    }
  });
  it("keeps what was said beyond the type, as heard, without the command and place words", () => {
    expect(noteOf("add a drinking fountain with a bottle filler", SYN)).toBe("A drinking fountain with a bottle filler");
    expect(noteOf("Place a drinking fountain with a bottle filler here", SYN)).toBe("A drinking fountain with a bottle filler");
    expect(noteOf("Add a drinking fountain with a dog bowl by the tennis courts on the north end", SYN)).toBe("A drinking fountain with a dog bowl");
    expect(noteOf("put a low water fountain for kids where I'm standing", SYN)).toBe("A low water fountain for kids");
  });
  it("caps the note at 500 characters", () => {
    expect(noteOf(`add a drinking fountain with ${"a very long description ".repeat(40)}`, SYN)!.length).toBeLessThanOrEqual(500);
  });
});

// A route carries two descriptions, kept whole for one contextual lookup.
describe("splitting spoken routes", () => {
  it("keeps the type apart from both ends and leaves relative words intact", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("add a bike path from the bottom of exit 12n to the top")).toEqual({ thing: "add a bike path", from: "the bottom of exit 12n", to: "the top" });
    expect(splitRouteLine("please build a footpath between the tennis courts and 120th street, please.")).toEqual({ thing: "please build a footpath", from: "the tennis courts", to: "120th street" });
    expect(splitRouteLine("put a cycle path from the top to the bottom of Cedar Ramp")).toEqual({ thing: "put a cycle path", from: "the top", to: "the bottom of Cedar Ramp" });
  });
  it("keeps incomplete route descriptions so they can ask for the missing end", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("add a bike path from the tennis courts")).toEqual({ thing: "add a bike path", from: "the tennis courts", to: "" });
  });
  it("leaves point placement and camera commands on their existing flow", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    for (const text of ["put a bench across from the tennis courts", "show me a path from the courts to the river", "add a bike rack to the tennis courts"]) expect(splitRouteLine(text)).toBeNull();
  });
});

describe("a path along the whole length (Eric, 11/22)", () => {
  it("reads the whole length, and the road it names, as both ends", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("a bike path running the whole length")).toEqual({ thing: "a bike path", from: "the whole length", to: "the whole length" });
    expect(splitRouteLine("add a bike path that runs the full length of the ramp")).toEqual({ thing: "add a bike path", from: "the whole length of the ramp", to: "the whole length" });
    expect(splitRouteLine("put a bike lane along the entire stretch of exit 12n please")).toEqual({ thing: "put a bike lane", from: "the whole length of exit 12n", to: "the whole length" });
    expect(splitRouteLine("I want a bike path end to end")).toEqual({ thing: "I want a bike path", from: "the whole length", to: "the whole length" });
    expect(splitRouteLine("the whole length")).toEqual({ thing: "", from: "the whole length", to: "the whole length" });
  });
  it("takes ends said without a verb for adding, and leaves commands alone", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("a bike path from the bottom of exit 12n to the top")).toEqual({ thing: "a bike path", from: "the bottom of exit 12n", to: "the top" });
    expect(splitRouteLine("to the top")).toBeNull();
    for (const said of ["show me the whole length of the ramp", "go along the whole length", "take me from the ramp to the river"]) expect(splitRouteLine(said), said).toBeNull();
  });
});

// The production log of 2026-11-22 (13:44): a line asking for a thing by a place, then why it was wanted in a clause
// holding "from", was read as a path whose start was the words after "from". A "from" inside a purpose,
// or before a verb, is not where a path starts; the purpose is the note, never the place. (Made-up lines of its shape.)
describe("a reason said with the thing (Exit 12N log, 11/22)", () => {
  it("is not a path's ends", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    for (const said of [
      "Add a gate by the old pier to keep kids from climbing onto the rocks",
      "put a railing near the steps to keep kids from falling onto the tracks",
      "add a gate by the lawn so dogs are kept from running into the street",
      "add a hedge that stops people from crossing the ramp",
      "put a barrier at the corner to prevent cars from parking on the grass",
    ]) expect(splitRouteLine(said), said).toBeNull();
    // a path's own ends still split
    expect(splitRouteLine("add a footpath from the tennis courts to the river to keep runners off the road")).toMatchObject({ thing: "add a footpath", from: "the tennis courts", to: "the river" }); // and its reason is not the far end
  });
  it("is cut from the place and kept apart", () => {
    expect(splitTheLine("Add a gate by the old pier to keep kids from climbing onto the rocks")).toMatchObject({ thing: "Add a gate", where: "place", place: "the old pier", purpose: "to keep kids from climbing onto the rocks" });
    expect(splitTheLine("put a bench by the 96th Street steps so that people can watch the boats")).toMatchObject({ thing: "put a bench", place: "the 96th Street steps", purpose: "so that people can watch the boats" });
    expect(splitTheLine("add a fountain near the lawn because it gets hot in summer")).toMatchObject({ place: "the lawn", purpose: "because it gets hot in summer" });
    expect(splitTheLine("add a bike rack to the tennis courts on the north end")).toMatchObject({ place: "the tennis courts on the north end" });
    expect(splitTheLine("put a bench by the path to the river")).toMatchObject({ place: "the path to the river" }); // "to the" names a place
  });
  it("goes into the note, after what was said of the thing", () => {
    expect(noteOf("Add a hedge by the old pier to keep kids from climbing onto the rocks", ["hedge"])).toBe("A hedge to keep kids from climbing onto the rocks");
    expect(noteOf("add a tall hedge with flowers near the lawn so that dogs stay in", ["hedge"])).toBe("A tall hedge with flowers so that dogs stay in");
    expect(noteOf("add a hedge near the lawn", ["hedge"])).toBeNull();
  });
});

// The second review of the log's fixes (11/23, findings b, c, d, f, g): what a thing asked for is called, a name after
// "from", a reason before a path's ends.
describe("the review's findings on the log's fixes (11/23)", () => {
  it("names a thing only after an explicit verb for building, never an abstract noun (b)", async () => {
    const { thingNamed } = await import("./22-split-the-line");
    expect(thingNamed("add a gate by the old pier")).toBe("Gate");
    for (const said of ["I need a better view", "we need a closer look", "I want a minute to think", "there should be a better way", "make a decision", "I'd like a better view of the river"])
      expect(thingNamed(said), said).toBeNull();
    for (const said of ["put a closer look here", "add a better view"]) expect(thingNamed(said), said).toBeNull();
  });
  it("stops a thing's name at its place words (g)", async () => {
    const { thingNamed } = await import("./22-split-the-line");
    expect(thingNamed("add a gate near the old pier")).toBe("Gate");
    expect(thingNamed("build a little free library beside the lawn")).toBe("Little free library");
    expect(thingNamed("install a sculpture at the corner")).toBe("Sculpture");
    expect(thingNamed("add a sundial on the lawn")).toBe("Sundial");
    expect(thingNamed("add a Little Free Library by the lawn")).toBe("Little Free Library"); // the said casing
  });
  it("splits a path from a street whose capitalised name ends in -ing (c)", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("add a bike path from Sterling Place to the river")).toMatchObject({ thing: "add a bike path", from: "Sterling Place", to: "the river" });
    expect(splitRouteLine("add a hedge to keep kids from climbing onto the rocks")).toBeNull();
  });
  it("cuts a reason said before a path's ends and keeps looking for them; the reason is handed back (d, f)", async () => {
    const { splitRouteLine } = await import("./22-split-the-line");
    expect(splitRouteLine("add a bike path so kids can ride safely from the tennis courts to the river"))
      .toEqual({ thing: "add a bike path", from: "the tennis courts", to: "the river", purpose: "so kids can ride safely" });
    expect(splitRouteLine("add a footpath from the tennis courts to the river to keep runners off the road"))
      .toEqual({ thing: "add a footpath", from: "the tennis courts", to: "the river", purpose: "to keep runners off the road" });
    // a "from" in the reason itself is still no end
    expect(splitRouteLine("put a fence so that kids are kept from reaching the road")).toBeNull();
  });
});
