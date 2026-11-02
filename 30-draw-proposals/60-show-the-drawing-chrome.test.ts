import { describe, expect, it } from "vitest";
import { noticeFirst, noticeText, shortcutsApplyTo, thingCardHtml, withdrawWordsBefore } from "./60-show-the-drawing-chrome";
import { roadThing, treeThing } from "./65-pick-what-is-there";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

describe("the keyboard shortcuts apply only with the focus on the page or the canvas", () => {
  it("lets Backspace, Delete, R and Escape through on the body and the canvas, never in a text field", () => {
    expect(shortcutsApplyTo(null)).toBe(true);
    expect(shortcutsApplyTo({ tagName: "BODY" })).toBe(true);
    expect(shortcutsApplyTo({ tagName: "CANVAS" })).toBe(true);
    expect(shortcutsApplyTo({ tagName: "TEXTAREA" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "INPUT" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "BUTTON" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "DIV", isContentEditable: true })).toBe(false);
  });
});

describe("what the standing notice says", () => {
  it("counts the drawings not saved yet, offline or not, and says nothing when all is saved", () => {
    expect(noticeText("memory", 0)).toMatch(/^Offline: /);
    expect(noticeText("memory", 1)).toBe("Offline: 1 drawing not saved yet");
    expect(noticeText("memory", 3)).toBe("Offline: 3 drawings not saved yet");
    expect(noticeText("api", 2)).toBe("2 drawings not saved yet · trying again");
    expect(noticeText("api", 0)).toBe("");
  });
});

describe("the here-today card: the proposal card's path, for a thing that is there", () => {
  const oak = treeThing(10, 20, 4, 12, "Quercus rubra");
  const removal = (votes: Submission["votes"]): Submission => ({ id: "rm-1", kind: "point", typeId: "remove-tree", widthM: 8, shape: "circle", color: "#000000", coords: [[10, 20, 0]], authorId: "them", votes, createdAt: 1,
    existing: { kind: "tree", id: oak.id, footprint: { x: 10, y: 20, radiusM: 4 } } });
  it("is Here today, the thing's name, the Cast row, the tally and the people lines: nothing else (no note, type, shape, details, Remove or Move)", () => {
    const html = thingCardHtml(oak, null, 0, "");
    expect(html).toMatch(/<div class="eyebrow">Here today<\/div>/);
    expect(html).toMatch(/<div class="name">Tree<\/div>/);
    expect(html).not.toMatch(/textarea|Note|pop-type|pop-circle|pop-wn/);
    expect(html).toMatch(/id="cast-down"[^>]*>−</);
    expect(html).toMatch(/id="cast-up"[^>]*>\+</);
    expect(html).not.toMatch(/existing-remove|existing-move|class="meta"|Quercus/);
    expect(html).toMatch(/For&nbsp;keeping&nbsp;it:&nbsp;0 · Against&nbsp;keeping&nbsp;it:&nbsp;0/);
  });
  it("counts the removal's votes as keep and remove: + is for keeping it (a − on the removal), − against", () => {
    const html = thingCardHtml(oak, removal([{ voterId: "them", dir: 1 }, { voterId: "me", dir: -1, name: "Amber Capybara" }, { voterId: "x", dir: -1 }]), 1, "");
    expect(html).toMatch(/For&nbsp;keeping&nbsp;it:&nbsp;2 · Against&nbsp;keeping&nbsp;it:&nbsp;1/);
    expect(html).toMatch(/<span class="net">\+1<\/span>/);
    expect(html).toMatch(/id="cast-up" aria-pressed="true"/);
    expect(html).toMatch(/id="cast-down" aria-pressed="false"/);
    expect(html).toMatch(/id="supporters">For keeping it: Amber Capybara/);
  });
  it("names a road by its street, and asks to keep it open or close it to cars", () => {
    const html = thingCardHtml(roadThing(1, [[0, 0], [50, 0]], "Claremont Avenue", null), null, 0, "");
    expect(html).toMatch(/<div class="name">Road · Claremont Avenue<\/div>/);
    expect(html).toMatch(/id="cast-down"[^>]*title="Close it to cars"/);
    expect(html).toMatch(/id="cast-up"[^>]*title="Keep it open"/);
    expect(thingCardHtml(roadThing(1, [[0, 0], [50, 0]], null, null), null, 0, "")).toMatch(/<div class="name">Road<\/div>/);
  });
});

describe("the Undo notice of a withdrawal shows before the store answers", () => {
  it("says Hidden when no + but mine is on it, else that only my + goes", () => {
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }] }, 1)).toBe("Hidden");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: -1 }] }, 1)).toBe("Hidden");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: 1 }] }, 1)).toBe("Your + is taken back");
  });
  it("renders the notice first, then waits for the store; a refusal clears it and is passed on", async () => {
    const seen: string[] = [];
    let answer: (v: string) => void = () => undefined;
    const done = noticeFirst("Hidden", (w) => seen.push(`show ${w}`), () => seen.push("clear"), () => new Promise<string>((r) => { answer = r; seen.push("asked"); }));
    expect(seen).toEqual(["show Hidden", "asked"]);
    answer("saved");
    expect(await done).toBe("saved");
    expect(seen).toEqual(["show Hidden", "asked"]);
    await expect(noticeFirst("Hidden", (w) => seen.push(`show ${w}`), () => seen.push("clear"), async () => { throw new Error("409"); })).rejects.toThrow("409");
    expect(seen.slice(2)).toEqual(["show Hidden", "clear"]);
  });
});
