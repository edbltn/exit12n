import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { castPress, sizeFields, sizeStops, noticeFirst, noticeText, pickListHtml, proposalCardHtml, shapeFields, shortcutsApplyTo, thingCardHtml, undoKeyOf, undoKeysApplyTo, withdrawWordsBefore, removeVoteLine } from "./60-show-the-drawing-chrome";
import { WIDTH_LIMITS, sizeLimitsOf } from "@vote-on-proposals/10-define-proposal-types";
import { roadThing, treeThing } from "./65-pick-what-is-there";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { paneFaults } from "@show-the-ground/78-build-a-pane";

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
  it("counts the proposals not saved yet, offline or not, and says nothing when all is saved", () => {
    expect(noticeText("memory", 0)).toBe("");
    expect(noticeText("memory", 1)).toBe("1 proposal not saved yet · it will be sent when the server is back");
    expect(noticeText("memory", 3)).toBe("3 proposals not saved yet · they will be sent when the server is back");
    expect(noticeText("memory", 3)).not.toMatch(/offline/i);
    expect(noticeText("api", 2)).toBe("2 proposals not saved yet · trying again");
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
    expect(html).toMatch(/<div class="what">Here today: \+ keeps it, − removes it<\/div>/);
    expect(html).not.toMatch(/textarea|Note|pop-type|pop-circle|pop-wn/);
    expect(html).toMatch(/id="cast-down"[^>]*>−</);
    expect(html).toMatch(/id="cast-up"[^>]*>\+</);
    expect(html).not.toMatch(/existing-remove|existing-move|class="meta"|Quercus/);
    expect(html).toMatch(/For:&nbsp;0 · Against:&nbsp;0/);
  });
  it("counts the removal's votes as keep and remove: + is for keeping it (a − on the removal), − against", () => {
    const html = thingCardHtml(oak, removal([{ voterId: "them", dir: 1 }, { voterId: "me", dir: -1, name: "Amber Capybara" }, { voterId: "x", dir: -1 }]), 1, "");
    expect(html).toMatch(/For:&nbsp;2 · Against:&nbsp;1/);
    expect(html).toMatch(/<span class="count" id="cast-count"[^>]*>\+1<\/span>/);
    expect(html).toMatch(/id="cast-up" aria-pressed="true"/);
    expect(html).toMatch(/id="cast-down" aria-pressed="false"/);
    expect(html).toMatch(/id="supporters">For: Amber Capybara/);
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
  it("says Hidden when no + but mine is on it (taken back or switched to −), else what becomes of my +", () => {
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }] }, 1)).toBe("Hidden: your + is gone");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }] }, 1, -1)).toBe("Hidden: your + is gone");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: -1 }] }, 1)).toBe("Hidden: your + is gone");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: 1 }] }, 1)).toBe("Your + is taken back");
    expect(withdrawWordsBefore({ votes: [{ voterId: "me", dir: 1 }, { voterId: "them", dir: 1 }] }, 1, -1)).toBe("Your + is now a −");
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

describe("the selection card on one grid: a label cell and a control cell per row, the meta in the header, one tally style", () => {
  const vote = (voterId: string, dir: 1 | -1, name?: string) => ({ voterId, dir, ...(name ? { name } : {}) });
  const bench: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 7, shape: "square", color: "#888888", coords: [[0, 0, 0]],
    authorId: "me", authorName: "Shepherd", votes: [vote("me", 1, "Shepherd")], createdAt: 1 };
  const path: Submission = { ...bench, id: "p1", kind: "line", typeId: "add-path", widthM: 2.5, shape: undefined, coords: [[0, 0, 0], [182, 0, 0]] };
  const theirs: Submission = { ...bench, id: "t1", authorId: "them", authorName: "Maya", votes: [vote("them", 1, "Maya"), vote("x", 1, "Amber Capybara"), vote("y", -1)] };
  const removal: Submission = { ...bench, id: "r1", typeId: "remove-tree", widthM: 6, shape: "circle", authorId: "them", authorName: "Maya", votes: [vote("them", 1, "Maya")],
    existing: { kind: "tree", id: "tree-1", footprint: { x: 0, y: 0, radiusM: 3 } } };
  const mineFacts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const theirFacts = { mine: false, editable: false, shapeable: true, myVote: 0 as const, provisional: false, unsaved: false };
  it("keeps the voted-content explanation visible in the phone peek", () => {
    const html = proposalCardHtml(bench, { ...mineFacts, othersVoted: true }, undefined, undefined, "pane");
    expect(html).toMatch(/<p class="pane-hint peek-keep"[^>]*>Others have voted on this, so your changes make a new proposal\.<\/p>/);
    expect(proposalCardHtml(bench, mineFacts)).not.toContain("Others have voted on this");
  });
  /** Every grid row: its label and that a control cell follows it. */
  it("keeps zero-cast linked proposals out of Hidden and displays the selected linked count", () => {
    const zero = { ...bench, votes: [], conditionalVotes: 2 };
    expect(proposalCardHtml(zero, mineFacts)).not.toContain("hidden (no +)");
    expect(proposalCardHtml(zero, mineFacts)).not.toContain('id="hidden-hint"');
    expect(proposalCardHtml(zero, { ...mineFacts, displayedScore: 2, inherited: 2 })).toContain('2 linked');
  });
  const rows = (html: string) => [...html.matchAll(/<div class="field[^"]*"[^>]*>\s*<(?:span|label) class="label"[^>]*>([^<]*)<\/(?:span|label)>\s*<div class="control/g)].map((m) => m[1]);
  const fieldCount = (html: string) => (html.match(/<div class="field/g) ?? []).length;
  const head = (html: string) => /<div class="head">([\s\S]*?)<\/div>\s*<!-- \/head -->/.exec(html)?.[1] ?? "";
  const details = (html: string) => /<div class="card-details"[^>]*>([\s\S]*)$/.exec(html)?.[1] ?? "";

  it("mine, a point (a square): Width and Length above Details, then Type, Shape and Note rows under it; the byline and size as its caption; no usage tip", () => {
    const html = proposalCardHtml(bench, mineFacts);
    expect(rows(html)).toEqual(["Width", "Length", "Type", "Shape", "Note"]);
    expect(fieldCount(html)).toBe(5);
    expect(details(html)).toMatch(/<div class="meta">By Shepherd · 3.5&nbsp;m radius, square<\/div>/);
    expect(html).not.toMatch(/turns and sizes|drag the line|No note|style="margin-top/);
    expect(html).toMatch(/<textarea id="note" rows="2"/);
    expect(html).toMatch(/<div class="tally">1&nbsp;for · 0&nbsp;against<\/div>/);
    expect(head(html)).toMatch(/<button[^>]*class="close"[^>]*>×<\/button>/);
    expect(html).toMatch(/<div class="people"><div class="caption" id="supporters">For: Shepherd<\/div><\/div>/);
  });
  it("mine, a line: Type, Width (the slider and its value), Note, Cast; its length and width in the header", () => {
    const html = proposalCardHtml(path, mineFacts);
    expect(rows(html)).toEqual(["Type", "Width", "Note"]);
    expect(details(html)).toMatch(/<div class="meta">By Shepherd · 182&nbsp;m long, 2\.5&nbsp;m wide<\/div>/);
  });
  it("someone else's without a note: no Note row and nothing that says so; with one, a Note row holding the words", () => {
    const bare = proposalCardHtml(theirs, theirFacts);
    expect(rows(bare)).toEqual(["Width", "Length", "Type", "Shape"]);
    expect(bare).not.toMatch(/Note|No note/);
    expect(bare).toMatch(/id="cast-count"[^>]*>\+1<\/span>/);
    expect(bare).toMatch(/<div class="tally">2&nbsp;for · 1&nbsp;against<\/div>/);
    expect(bare).toMatch(/id="supporters">For: Maya and Amber Capybara</);
    const noted = proposalCardHtml({ ...theirs, note: "Shade for the bus stop" }, theirFacts);
    expect(rows(noted)).toEqual(["Width", "Length", "Type", "Shape", "Note"]);
    // the note shows only behind Details (Eric, 2026-11-16), never as the card's one line: that is the type's description either way
    expect(head(noted)).not.toMatch(/Shade for the bus stop/);
    expect(head(noted)).toMatch(/<div class="what">A food truck or a food cart parked here<\/div>/);
    expect(head(bare)).toMatch(/<div class="what">A food truck or a food cart parked here<\/div>/);
    expect(noted).toMatch(/<div class="control"><div class="description">Shade for the bus stop<\/div>/);
  });
  it("a removal: Here today · removal, no fields, the Cast row, the tally in the same style", () => {
    const html = proposalCardHtml(removal, { ...theirFacts, shapeable: false });
    expect(html).toMatch(/<div class="eyebrow">Here today · removal<\/div>/);
    expect(rows(html)).toEqual([]);
    expect(html).toMatch(/<div class="tally">Against&nbsp;keeping&nbsp;it/);
    expect(html).not.toMatch(/<span class="muted/);
  });
  it("not saved yet: said in the eyebrow, no people lines", () => {
    const html = proposalCardHtml(bench, { ...mineFacts, provisional: true, unsaved: true, unsavedWhy: "offline" });
    expect(html).toMatch(/id="unsaved"[^>]*>not saved yet</);
    expect(html).not.toMatch(/class="people"/);
  });
  it("hidden (mine, no + left): a Hidden row whose control is the Show again button, before the Cast row", () => {
    const html = proposalCardHtml({ ...bench, votes: [] }, { ...mineFacts, myVote: 0 });
    expect(rows(html)).toEqual(["Hidden", "Width", "Length", "Type", "Shape", "Note"]);
    expect(html.indexOf('id="hidden-hint"')).toBeLessThan(html.indexOf('id="cast"'));
    expect(html).toMatch(/id="hidden-hint"/);
    expect(html).toMatch(/<button type="button" class="textbtn" id="show-again">Show again<\/button>/);
  });
  it("the here-today card takes the same shape: the vote, its count, the tally under Details", () => {
    const html = thingCardHtml(treeThing(10, 20, 4, 12, "Quercus rubra"), null, 0, "");
    expect(rows(html)).toEqual([]);
    expect(html).toMatch(/id="cast-count"[^>]*>0<\/span>/);
    expect(details(html)).toMatch(/<div class="tally">For:&nbsp;0 · Against:&nbsp;0<\/div>/);
  });
  it("puts the vote first: a big − and + with the count between them, then Share, Details and the steps; the rest folds", () => {
    const html = proposalCardHtml(theirs, { ...theirFacts, myVote: 1 }, () => "", { share: true, steps: true, detailsOpen: false });
    expect(html).toMatch(/<div class="vote" id="cast"[^>]*>\s*<button[^>]*id="cast-down"[^>]*>−<\/button>\s*<span class="count" id="cast-count"[^>]*>\+1<\/span>\s*<button[^>]*id="cast-up"[^>]*aria-pressed="true"[^>]*>\+<\/button>/);
    expect(html).toMatch(/id="card-prev"[\s\S]*id="share"[\s\S]*id="card-details-button" aria-expanded="false"[\s\S]*id="card-next"/);
    expect(html).toMatch(/<div class="card-details" id="card-details" hidden>/);
    expect(html.indexOf('id="cast"')).toBeLessThan(html.indexOf('id="card-details"'));
    expect(html.indexOf('id="pop-type"')).toBeGreaterThan(html.indexOf('id="card-details"'));
    const open = proposalCardHtml(theirs, theirFacts, () => "", { share: true, steps: true, detailsOpen: true });
    expect(open).toMatch(/<div class="card-details" id="card-details">/);
    expect(open).toMatch(/id="card-details-button" aria-expanded="true"/);
    const plain = proposalCardHtml(theirs, theirFacts, () => "", { share: false, steps: false, detailsOpen: true });
    expect(plain).not.toMatch(/id="share"|id="card-prev"|id="card-next"/);
  });
});

describe("a rectangle on the card (Eric, 2026-11-04): its width and length", () => {
  const bench: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 4, lengthM: 6.5, shape: "square", color: "#888888", coords: [[0, 0, 0]],
    authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 };
  const f = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  it("the caption reads W × L; Width and Length are two sliders on the card's grid, each with its value beside it", () => {
    const html = proposalCardHtml(bench, f);
    expect(html).toMatch(/4\.0&nbsp;×&nbsp;6\.5&nbsp;m rectangle/);
    expect(html).toMatch(/<div class="field[^"]*"><label class="label" for="pop-w">Width<\/label><div class="control"><input id="pop-w" class="size" type="range"/);
    expect(html).toMatch(/<label class="label" for="pop-l">Length<\/label><div class="control"><input id="pop-l" class="size" type="range"/);
    expect(html).toMatch(/id="pop-w-n"[^>]*value="4\.0"/);
    expect(html).toMatch(/id="pop-l-n"[^>]*value="6\.5"/);
  });
  it("a square shows its side in both; a circle has the same two sliders, held together; a fixed-size object none", () => {
    const sq = proposalCardHtml({ ...bench, lengthM: undefined }, f);
    expect(sq).toMatch(/id="pop-l-n"[^>]*value="4\.0"/);
    const circle = proposalCardHtml({ ...bench, shape: "circle", lengthM: undefined }, f);
    expect(circle).toMatch(/id="pop-w" class="size" type="range"/);
    expect(circle).toMatch(/id="pop-l" class="size" type="range"/);
    expect(circle).not.toMatch(/id="pop-s"/);
    expect(proposalCardHtml(bench, f).match(/type="range"/g)).toHaveLength(2);
  });
});

describe("the size sliders' steps: 0.1 m under 5 m, 0.5 m above", () => {
  it("runs from the minimum to the maximum, 0.1 up to 5, 0.5 after, ending exactly on the maximum", () => {
    const s = sizeStops(0.5, 12);
    expect(s[0]).toBe(0.5);
    expect(s[s.length - 1]).toBe(12);
    expect(s).toContain(4.9); expect(s).toContain(5); expect(s).toContain(5.5); expect(s).not.toContain(5.1);
    expect(s.every((v, i) => i === 0 || v > s[i - 1]!)).toBe(true);
  });
  it("a maximum that is not on a step is still reachable; a range under 5 m is all 0.1 m", () => {
    expect(sizeStops(1, 5.2).at(-1)).toBe(5.2);
    expect(sizeStops(0.5, 2)).toHaveLength(16);
  });
});

describe("− is a downvote and + an upvote on every drawing, mine too (cast-vote, 2026-11-04); Copy is on every card", () => {
  const bench: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 7, shape: "square", color: "#888888", coords: [[0, 0, 0]],
    authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 };
  const mineFacts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const down = (html: string) => /id="cast-down"[^>]*>([^<]*)</.exec(html)?.[1];
  const btn = (html: string, id: string) => { const m = new RegExp(`<button[^>]*id="${id}"[^>]*>([^<]*)<`).exec(html); return m && {
    text: m[1], pressed: /aria-pressed="(\w+)"/.exec(m[0])?.[1], title: /title="([^"]*)"/.exec(m[0])?.[1], disabled: /\sdisabled[\s>]/.test(m[0]) }; };
  it("mine, fresh (only my +): + pressed, titled Take your vote back; − a plain −, Vote against; no Remove, no hint row", () => {
    const html = proposalCardHtml(bench, mineFacts);
    expect(down(html)).toBe("−");
    expect(btn(html, "cast-up")).toEqual({ text: "+", pressed: "true", title: "Take your vote back", disabled: false });
    expect(btn(html, "cast-down")).toEqual({ text: "−", pressed: "false", title: "Vote against", disabled: false });
    expect(html).not.toMatch(/Remove|remove-hint|takes it off/);
  });
  it("mine with my − on it: − pressed (Take your vote back), + unpressed (Vote for); the hidden row when no + is left", () => {
    const html = proposalCardHtml({ ...bench, votes: [{ voterId: "me", dir: -1 }] }, { ...mineFacts, myVote: -1 });
    expect(btn(html, "cast-down")).toEqual({ text: "−", pressed: "true", title: "Take your vote back", disabled: false });
    expect(btn(html, "cast-up")).toEqual({ text: "+", pressed: "false", title: "Vote for", disabled: false });
    expect(html).toMatch(/id="hidden-hint"/);
    expect(html).toMatch(/id="cast-count"[^>]*>−1<\/span>/);
    expect(html).toMatch(/<div class="tally">0&nbsp;for · 1&nbsp;against<\/div>/);
  });
  it("someone else's: + Vote for, − Vote against, each Take your vote back when pressed; never Remove", () => {
    const theirs = { ...bench, authorId: "them" }, f = { ...mineFacts, mine: false, editable: false };
    expect(btn(proposalCardHtml(theirs, { ...f, myVote: 0 }), "cast-down")).toEqual({ text: "−", pressed: "false", title: "Vote against", disabled: false });
    expect(btn(proposalCardHtml(theirs, { ...f, myVote: 0 }), "cast-up")).toMatchObject({ pressed: "false", title: "Vote for" });
    expect(btn(proposalCardHtml(theirs, { ...f, myVote: -1 }), "cast-down")).toMatchObject({ pressed: "true", title: "Take your vote back" });
    expect(btn(proposalCardHtml(theirs, { ...f, myVote: 1 }), "cast-up")).toMatchObject({ pressed: "true", title: "Take your vote back" });
    expect(proposalCardHtml(theirs, { ...f, myVote: 0 })).not.toMatch(/Remove/);
  });
  it("one not saved yet: + pressed, − drops it (said in its title), no hint", () => {
    const html = proposalCardHtml(bench, { ...mineFacts, provisional: true });
    expect(btn(html, "cast-down")).toMatchObject({ text: "−", pressed: "false", title: "Drop it (it is not saved yet)" });
    expect(html).not.toMatch(/remove-hint|Remove/);
  });
  it("a Copy button in the header of a drawing's card, mine or not; none on a removal, a here-today card or one not saved yet", () => {
    const copy = /<button type="button" class="textbtn copy" id="copy"[^>]*>Copy<\/button>/;
    expect(proposalCardHtml(bench, mineFacts)).toMatch(copy);
    expect(proposalCardHtml({ ...bench, authorId: "them" }, { ...mineFacts, mine: false, editable: false, myVote: 0 })).toMatch(copy);
    expect(proposalCardHtml({ ...bench, typeId: "remove-tree", existing: { kind: "tree", id: "t", footprint: { x: 0, y: 0, radiusM: 3 } } }, { ...mineFacts, shapeable: false })).not.toMatch(copy);
    expect(proposalCardHtml(bench, { ...mineFacts, provisional: true })).not.toMatch(copy);
    expect(thingCardHtml(treeThing(10, 20, 4, 12, "Quercus rubra"), null, 0, "")).not.toMatch(copy);
  });
});

describe("the list of what lies under a click (overlap-copy, 2026-11-03)", () => {
  it("one row per proposal in the given order: a swatch in its colour, its type, its author, its net; a thing that is there labelled Here today", () => {
    const html = pickListHtml([
      { id: "a", colour: "#123456", type: "Bench", author: "Maya", net: 2 },
      { id: "b", colour: "#abcdef", type: "Planter boxes", author: null, net: -1 },
      { id: "existing:tree-1", colour: null, type: "Tree", author: null, net: 0, hereToday: true },
    ]);
    const rows = [...html.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual(["a", "b", "existing:tree-1"]);
    expect(html).toMatch(/data-id="a"[^>]*>[\s\S]*?<span class="swatch" style="background:#123456"[\s\S]*?Bench[\s\S]*?Maya[\s\S]*?\+2/);
    expect(html).toMatch(/data-id="b"[\s\S]*?Planter boxes[\s\S]*?−1/);
    expect(html).toMatch(/data-id="existing:tree-1"[\s\S]*?Tree[\s\S]*?Here today/);
    expect(html).toMatch(/role="menu"/);
    expect(html.match(/role="menuitem"/g)).toHaveLength(3);
  });
  it("escapes what people typed", () => {
    expect(pickListHtml([{ id: "a", colour: "#123456", type: "<b>x</b>", author: "<i>y</i>", net: 0 }])).not.toMatch(/<b>|<i>/);
  });
});

describe("Undo and Redo's keys (undo-redo, 2026-11-03)", () => {
  const key = (k: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it("reads Cmd/Ctrl+Z as undo and Cmd/Ctrl+Shift+Z or Ctrl+Y as redo, nothing else", () => {
    expect(undoKeyOf(key("z", { metaKey: true }))).toBe("undo");
    expect(undoKeyOf(key("z", { ctrlKey: true }))).toBe("undo");
    expect(undoKeyOf(key("Z", { metaKey: true, shiftKey: true }))).toBe("redo");
    expect(undoKeyOf(key("y", { ctrlKey: true }))).toBe("redo");
    expect(undoKeyOf(key("z"))).toBeNull();
    expect(undoKeyOf(key("z", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(undoKeyOf(key("c", { metaKey: true }))).toBeNull();
  });
  it("apply on the page, the canvas or a button, never in a text field", () => {
    expect(undoKeysApplyTo(null)).toBe(true);
    expect(undoKeysApplyTo({ tagName: "BODY" })).toBe(true);
    expect(undoKeysApplyTo({ tagName: "CANVAS" })).toBe(true);
    expect(undoKeysApplyTo({ tagName: "BUTTON" })).toBe(true);
    expect(undoKeysApplyTo({ tagName: "TEXTAREA" })).toBe(false);
    expect(undoKeysApplyTo({ tagName: "INPUT" })).toBe(false);
    expect(undoKeysApplyTo({ tagName: "DIV", isContentEditable: true })).toBe(false);
  });
});

describe("a fixed-size object on the card (Eric, 2026-11-16)", () => {
  const fountain: Submission = { id: "f1", kind: "point", typeId: "drinking-fountain", widthM: 1.5, shape: "circle", color: "#24ca21", coords: [[0, 0, 0]], authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1, name: "Shepherd" }], createdAt: 1, note: "A low one, for kids, by the shade" } as Submission;
  const facts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  it("where the area has fixed sizes (Riverside), has no Shape and no Size rows behind Details, only its type and the note", async () => {
    // the card as Riverside's page draws it (the types read the area's file when they are first imported)
    vi.resetModules();
    vi.stubEnv("VITE_AREA", "riverside-85-120");
    const riverside = await (async () => { try { return await import("./60-show-the-drawing-chrome"); } finally { vi.unstubAllEnvs(); } })();
    const html = riverside.proposalCardHtml(fountain, facts, () => "", { share: false, steps: false, detailsOpen: true });
    expect(html).not.toMatch(/id="pop-w"|id="pop-circle"|Size<\/span>|Shape<\/span>/);
    expect(html).toMatch(/id="note"[^>]*>A low one, for kids, by the shade</);
  });
  it("where the area has none (Exit 12N), a bench keeps its Shape row, and its Size row as a square, as before (the review of 2026-11-16)", () => {
    // (Riverside places a bench at its one size; the fountain itself has one size everywhere since every type has limits, 2026-11-20)
    const bench = { ...fountain, typeId: "add-bench", widthM: 1.8 };
    const html = proposalCardHtml(bench, facts, () => "", { share: false, steps: false, detailsOpen: true }); // this test run is Exit 12N's page
    expect(html).toMatch(/id="pop-circle"/);
    expect(html).toMatch(/id="note"[^>]*>A low one, for kids, by the shade</);
    const square = proposalCardHtml({ ...bench, shape: "square" }, facts, () => "", { share: false, steps: false, detailsOpen: true });
    expect(square).toMatch(/id="pop-w"/);
    expect(proposalCardHtml(fountain, facts, () => "", { share: false, steps: false, detailsOpen: true })).not.toMatch(/id="pop-circle"|id="pop-w"/);
  });
  it("shows the spoken note only behind Details, never as the card's one line", () => {
    const closed = proposalCardHtml(fountain, facts, () => "", { share: false, steps: false, detailsOpen: false });
    expect(/<div class="what">([^<]*)</.exec(closed)?.[1]).not.toMatch(/for kids/); // the card's one line is the type's description
    const open = proposalCardHtml(fountain, facts, () => "", { share: false, steps: false, detailsOpen: true });
    expect(open).toMatch(/for kids/);
  });
});

describe("the card's size fields carry the type's own limits (Brook 5, Morwenna 4; Track R's proposal-sizes.json)", () => {
  const facts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const point = (over: Partial<Submission>): Submission => ({ id: "s1", kind: "point", typeId: "add-bench", widthM: 2, lengthM: 1, shape: "square", color: "#888888", coords: [[0, 0, 0]], authorId: "me", votes: [], createdAt: 1, ...over });
  it("W and L go from the kind's smallest to the type's largest (a bench's shorter side is its depth)", () => {
    const max = sizeLimitsOf("add-bench", "point").max;
    expect(max).toBeLessThan(WIDTH_LIMITS.point.max);
    const html = sizeFields(point({}));
    expect(html).toMatch(new RegExp(`id="pop-w"[^>]* data-min="${WIDTH_LIMITS.point.min}" data-max="${max}"`));
    expect(html).toMatch(new RegExp(`id="pop-l"[^>]* data-min="${WIDTH_LIMITS.point.min}" data-max="${max}"`));
  });
  it("a line's Width slider runs between its type's smallest and largest", () => {
    const lim = sizeLimitsOf("widen-sidewalk", "line");
    const html = shapeFields(point({ kind: "line", typeId: "widen-sidewalk", widthM: 2, lengthM: undefined, shape: undefined, coords: [[0, 0, 0], [20, 0, 0]] }), facts);
    expect(html).toMatch(new RegExp(`id="pop-wn" type="range" min="${lim.min}" max="${lim.max}"`));
  });
  it("a type with one size (a signal pole) shows its type and no shape or size to set", () => {
    const html = shapeFields(point({ typeId: "add-pedestrian-signal", widthM: 3, lengthM: undefined, shape: "circle" }), facts);
    expect(shapeFields(point({ typeId: "add-tree", widthM: 3, lengthM: undefined, shape: "circle" }), facts)).toContain('id="pop-circle"'); // a tree has a shape to set
    expect(html).toContain('id="pop-type"');
    expect(html).not.toContain('id="pop-circle"');
    expect(html).not.toContain('id="pop-w"');
  });
});

describe("a proposal's view in the panes' one system (Eric, 2026-11-21: every pane the same)", () => {
  const vote = (voterId: string, dir: 1 | -1, name?: string) => ({ voterId, dir, name });
  const bench: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 7, shape: "square", color: "#888888", coords: [[0, 0, 0]],
    authorId: "me", authorName: "Shepherd", votes: [vote("me", 1, "Shepherd")], createdAt: 1 };
  const theirs: Submission = { ...bench, id: "t1", authorId: "them", authorName: "Maya", note: "Shade for the bus stop", votes: [vote("them", 1, "Maya"), vote("x", 1, "Amber Capybara"), vote("y", -1, "Sunny Kestrel")] };
  const mineFacts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const theirFacts = { mine: false, editable: false, shapeable: false, myVote: 0 as const, provisional: false, unsaved: false, others: [{ id: "o1", name: "Bench <b>", net: 2, color: "#a00" }] };
  const nav = { share: true, steps: false, detailsOpen: true };
  const detailsOf = (html: string) => /<div class="pane-part card-details" id="card-details"[^>]*>([\s\S]*)<\/div>$/.exec(html)?.[1] ?? "";

  it("is built only from the system's parts, at the top and inside Details", () => {
    for (const html of [proposalCardHtml(bench, mineFacts, () => "", nav, "pane"), proposalCardHtml(theirs, theirFacts, () => "", nav, "pane")]) {
      expect(paneFaults(html)).toEqual([]);
      expect(detailsOf(html)).not.toBe("");
      expect(paneFaults(detailsOf(html))).toEqual([]);
    }
    expect(paneFaults(thingCardHtml(treeThing(10, 20, 4, 12, "Quercus rubra"), null, 0, "", nav, "pane"))).toEqual([]);
  });
  it("draws no Details where nothing would be behind it (a thing that is there, nobody yet for or against)", () => {
    const html = thingCardHtml(treeThing(10, 20, 4, 12, "Quercus rubra"), null, 0, "", nav, "pane");
    expect(html).not.toMatch(/card-details/);
    expect(html).not.toMatch(/pane-actions/);
  });
  it("has no head of its own (the window's header names it) and no close of its own", () => {
    const html = proposalCardHtml(bench, mineFacts, () => "", nav, "pane");
    expect(html).not.toMatch(/class="head"|id="close"|class="title"/);
  });
  it("reads in order: what it is, its group and by whom, the vote with its tally, the actions, then Details", () => {
    const html = proposalCardHtml(theirs, theirFacts, () => "", nav, "pane");
    const at = (s: string) => { const i = html.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    expect(at('id="card-what"')).toBeLessThan(at('id="card-meta"'));
    expect(at('id="card-meta"')).toBeLessThan(at('id="cast"'));
    expect(at('id="cast"')).toBeLessThan(at('id="share"'));
    expect(at('id="share"')).toBeLessThan(at('id="copy"'));
    expect(at('id="copy"')).toBeLessThan(at('id="card-details-button"'));
    expect(at('id="card-details-button"')).toBeLessThan(at('id="card-details"'));
    expect(html).toMatch(/<p class="pane-lead peek-keep" id="card-what">A food truck or a food cart parked here<\/p>/);
    expect(html).toMatch(/<p class="pane-hint peek-keep" id="card-meta"><span class="swatch" style="background:[^"]+" aria-hidden="true"><\/span>Gathering · By Maya · 3\.5&nbsp;m radius, square<\/p>/);
  });
  it("keeps every control's id: the vote, Share, Copy, Details, and the shaping fields", () => {
    const html = proposalCardHtml(bench, mineFacts, () => "", nav, "pane");
    for (const id of ["cast", "cast-down", "cast-count", "cast-up", "share", "copy", "card-details-button", "card-details", "pop-type", "pop-circle", "pop-square", "pop-w", "pop-l", "note"]) expect(html, id).toContain(`id="${id}"`);
    expect(html).toMatch(/<button type="button" class="btn up" id="cast-up" aria-pressed="true"/);
    expect(html).toMatch(/<span class="count" id="cast-count"[^>]*>\+1<\/span>/);
    expect(html).toMatch(/<span class="tally" id="cast-tally">1&nbsp;for · 0&nbsp;against<\/span>/);
  });
  it("puts the fields in value rows under What it is: Type, Shape, Note", () => {
    const html = detailsOf(proposalCardHtml(bench, mineFacts, () => "", nav, "pane"));
    expect(html).toMatch(/^<section class="pane-section" id="card-fields"><h3 class="pane-label">What it is<\/h3>/);
    const fields = /<section class="pane-section" id="card-fields">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? "";
    expect([...fields.matchAll(/data-kind="value"[^>]*><(?:span|label) class="key"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(["Type", "Shape", "Note"]);
    expect(html).toMatch(/<label class="key" for="note">Note<\/label>/);
  });
  it("names who is for and against as value rows under People, and lists the other proposals here as proposal rows", () => {
    const html = detailsOf(proposalCardHtml(theirs, theirFacts, () => "", nav, "pane"));
    expect(html).toMatch(/<h3 class="pane-label">People<\/h3><div class="pane-row" data-kind="value" id="supporters"><span class="key">For<\/span><span class="val" title="Maya and Amber Capybara">Maya and Amber Capybara<\/span><\/div><div class="pane-row" data-kind="value" id="opponents"><span class="key">Against<\/span><span class="val" title="Sunny Kestrel">Sunny Kestrel<\/span><\/div>/);
    expect(html).toMatch(/<section class="pane-section" id="others-here"><h3 class="pane-label">Other proposals here<\/h3><button type="button" class="pane-row other" data-kind="proposal" data-id="o1" title="Open it">/);
    expect(html).toContain("Bench &lt;b&gt;");
    // someone else's note is read, not edited
    expect(html).toMatch(/<span class="key">Note<\/span><span class="val"><div class="description">Shade for the bus stop<\/div><\/span>/);
  });
  it("closes Details with the attribute the button names", () => {
    const html = proposalCardHtml(bench, mineFacts, () => "", { ...nav, detailsOpen: false }, "pane");
    expect(html).toMatch(/<div class="pane-part card-details" id="card-details" hidden>/);
    expect(html).toMatch(/id="card-details-button"[^>]*aria-expanded="false" aria-controls="card-details"/);
  });
  it("a create-your-own of mine: its name is a field in a value row, not in a head", () => {
    const own: Submission = { ...bench, typeId: "create-your-own", label: "Chess tables" };
    const html = proposalCardHtml(own, mineFacts, () => "", nav, "pane");
    expect(detailsOf(html)).toMatch(/<span class="key">Name<\/span><span class="val"><input id="pop-name"/);
  });
  it("a thing that is there today says so in its quiet line, and keeps the same vote", () => {
    const html = thingCardHtml(treeThing(10, 20, 4, 12, "Quercus rubra"), null, 0, "", nav, "pane");
    expect(html).toMatch(/<p class="pane-lead peek-keep" id="card-what">Here today: \+ keeps it, − removes it<\/p>/);
    expect(html).toMatch(/id="card-meta">Here today/);
    expect(html).toContain('id="cast-up"');
    expect(html).not.toContain('id="share"');
    expect(html).not.toContain('id="copy"');
  });
  it("leaves the card of an area without the panel as it was (Riverside)", () => {
    const html = proposalCardHtml(bench, mineFacts);
    expect(html).toMatch(/<div class="head">/);
    expect(html).toMatch(/<div class="vote" id="cast"/);
    expect(html).not.toContain("pane-row");
  });
});

describe("+ on an object I placed asks Remove your vote? before it takes the vote back (Eric, 2026-11-21)", () => {
  const bench: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 7, shape: "square", color: "#888888", coords: [[0, 0, 0]],
    authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 };
  const mineFacts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const nav = { share: true, steps: false, detailsOpen: true };

  it("what a press does: + on mine with my + on it (or not saved yet) asks first; every other press is as before", () => {
    expect(castPress("up", { mine: true, myVote: 1, provisional: false })).toEqual({ do: "ask" });
    expect(castPress("up", { mine: true, myVote: 0, provisional: true })).toEqual({ do: "ask" });
    expect(castPress("down", { mine: true, myVote: 1, provisional: false })).toEqual({ do: "withdraw", dir: -1 });
    expect(castPress("down", { mine: true, myVote: 0, provisional: true })).toEqual({ do: "withdraw", dir: 0 });
    // someone else's, or mine with my + already gone: a vote, never a question
    expect(castPress("up", { mine: false, myVote: 1, provisional: false })).toEqual({ do: "cast", dir: 0 });
    expect(castPress("up", { mine: false, myVote: 0, provisional: false })).toEqual({ do: "cast", dir: 1 });
    expect(castPress("up", { mine: true, myVote: -1, provisional: false })).toEqual({ do: "cast", dir: 1 });
    expect(castPress("down", { mine: false, myVote: -1, provisional: false })).toEqual({ do: "cast", dir: 0 });
    expect(castPress("down", { mine: false, myVote: 0, provisional: false })).toEqual({ do: "cast", dir: -1 });
  });
  it("the card itself carries no question any more: it is the page's pop-up (82-ask-are-you-sure), whatever the style", () => {
    for (const as of ["pane", "card"] as const) {
      expect(proposalCardHtml(bench, mineFacts, () => "", nav, as), as).not.toMatch(/Remove your vote|remove-vote/);
      expect(proposalCardHtml(bench, { ...mineFacts, confirmRemove: true } as typeof mineFacts, () => "", nav, as), as).not.toMatch(/Remove your vote|remove-vote/);
    }
  });
  it("the line under the question says what withdrawal does, as the notice does", () => {
    const sub = (votes: Submission["votes"], extra: Partial<Submission> = {}): Submission => ({ ...bench, votes, ...extra });
    // saved, mine the only +: it is hidden with it, and Undo brings it back (no time limit, no number: Eric, 11/21)
    expect(removeVoteLine(sub([{ voterId: "me", dir: 1 }]), 1, false)).toBe("The object you placed is hidden with it. Undo brings it back.");
    // not saved yet: dropped
    expect(removeVoteLine(sub([]), 0, true)).toBe("It is not saved yet, so it is dropped. Undo brings it back.");
    for (const line of [removeVoteLine(sub([{ voterId: "me", dir: 1 }]), 1, false), removeVoteLine(sub([]), 0, true)]) expect(line).not.toMatch(/\d|second/i);
    // others still for it: only my + goes, the object stays
    expect(removeVoteLine(sub([{ voterId: "me", dir: 1 }, { voterId: "you", dir: 1 }]), 1, false)).toBe("Your + is taken back. The object stays, as others are for it.");
    expect(removeVoteLine(sub([{ voterId: "me", dir: 1 }], { conditionalVotes: 1 }), 1, false)).toBe("Your + is taken back. The object stays, as others are for it.");
    // it agrees with the notice: hidden exactly when withdrawWordsBefore says so
    for (const [v, my] of [[[{ voterId: "me", dir: 1 }], 1], [[{ voterId: "me", dir: 1 }, { voterId: "you", dir: 1 }], 1]] as const)
      expect(removeVoteLine(sub([...v]), my, false).startsWith("The object")).toBe(withdrawWordsBefore(sub([...v]), my).startsWith("Hidden"));
  });
});

describe("every object has a Width and a Length slider, wherever the view puts them (Eric, 2026-11-21: \"all objects editable in both L and W, even on mobile\")", () => {
  const facts = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
  const nav = { share: false, steps: false, detailsOpen: false };
  const objects = (JSON.parse(readFileSync(new URL("../40-vote-on-proposals/proposal-sizes.json", import.meta.url), "utf8")).types as Record<string, { kind: string; min: number; max: number }>);
  const ids = Object.entries(objects).filter(([, r]) => r.kind === "point" && r.min !== r.max).map(([id]) => id);
  const at = (typeId: string, shape: "circle" | "square"): Submission => ({ id: "s1", kind: "point", typeId, widthM: 8, shape, color: "#888888", coords: [[0, 0, 0]], authorId: "me", votes: [], createdAt: 1 });
  it("covers every sizeable object type", () => { expect(ids.length).toBeGreaterThan(20); expect(ids).toContain("add-pedestrian-bridge"); });
  it("the pedestrian bridge, by name, in either shape: both sliders", () => {
    for (const shape of ["circle", "square"] as const) {
      const html = proposalCardHtml(at("add-pedestrian-bridge", shape), facts);
      expect(html, shape).toMatch(/id="pop-w" class="size" type="range"/);
      expect(html, shape).toMatch(/id="pop-l" class="size" type="range"/);
    }
  });
  it("every object type, as a circle or a square: both sliders, in the card and in the pane", () => {
    for (const id of ids) for (const shape of ["circle", "square"] as const) for (const as of ["card", "pane"] as const) {
      const html = proposalCardHtml(at(id, shape), facts, () => "", nav, as);
      expect(html, `${id} ${shape} ${as}`).toMatch(/id="pop-w" class="size" type="range"/);
      expect(html, `${id} ${shape} ${as}`).toMatch(/id="pop-l" class="size" type="range"/);
    }
  });
  it("on a phone (Details closed) the sliders are outside the hidden Details, in the pane and the card", () => {
    for (const as of ["card", "pane"] as const) {
      const html = proposalCardHtml(at("add-pedestrian-bridge", "circle"), facts, () => "", nav, as);
      const hidden = /<div class="(?:pane-part )?card-details" id="card-details" hidden>/.exec(html);
      expect(hidden, as).not.toBeNull();
      expect(html.indexOf('id="pop-w"'), as).toBeGreaterThan(-1);
      expect(html.indexOf('id="pop-w"'), as).toBeLessThan(hidden!.index);
      expect(html.indexOf('id="pop-l"'), as).toBeLessThan(hidden!.index);
    }
  });
  it("a drawn path keeps its one Width slider", () => {
    const line = { ...at("widen-sidewalk", "square"), kind: "line" as const, shape: undefined, coords: [[0, 0, 0], [20, 0, 0]] as Submission["coords"] };
    expect(proposalCardHtml(line, facts)).toMatch(/id="pop-wn" type="range"/);
  });
});
