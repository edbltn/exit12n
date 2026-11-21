import { describe, expect, it } from "vitest";
import type { Suggestion } from "./66-word-a-suggestion";
import { chooseSuggestions } from "./67-choose-the-suggestions";
import { areaName, inputFrom, listKey, seenAt, suggestionsHtml, type MapFacts } from "./68-show-the-suggestions";

const frame = { left: 0, top: 0, right: 1280, bottom: 800, covered: { left: 8, top: 60, right: 398, bottom: 700 } };
const noop = { vote() {}, visitArea() {}, takeInstead() {}, link() {} };
const facts = (over: Partial<MapFacts> = {}): MapFacts => ({ proposals: [], areas: [], frame, nearby: null, openIds: [], dismissed: [], ...over });

describe("what of the map can be seen (Eric, 2026-11-21: \"vote on most voted visible proposal\")", () => {
  it("is a point inside the map's frame and not under the window", () => {
    expect(seenAt({ x: 800, y: 400 }, frame)).toBe(true);
    expect(seenAt({ x: 200, y: 400 }, frame)).toBe(false);   // under the window
    expect(seenAt({ x: 200, y: 750 }, frame)).toBe(true);    // below the window
    expect(seenAt({ x: 1300, y: 400 }, frame)).toBe(false);
    expect(seenAt({ x: 800, y: -4 }, frame)).toBe(false);
    expect(seenAt(null, frame)).toBe(false);                 // behind the camera
    expect(seenAt({ x: 200, y: 400 }, { ...frame, covered: null })).toBe(true);
  });
});

describe("the chooser's inputs, gathered from the map as it stands", () => {
  const bench = { id: "bench", name: "Bench", votes: 4, voted: false, at: { x: 800, y: 300 } };
  const tree = { id: "tree", name: "Tree", votes: 9, voted: false, at: { x: 900, y: 500 } };
  const hidden = { id: "under", name: "Fountain", votes: 30, voted: false, at: { x: 100, y: 300 } };
  const behind = { id: "behind", name: "Lamp", votes: 40, voted: false, at: null };
  const mine = { id: "mine", name: "Path", votes: 50, voted: true, at: { x: 700, y: 300 } };

  it("offers only the proposals in view: the most voted I have not voted for is the one suggested", () => {
    const input = inputFrom(facts({ proposals: [bench, tree, hidden, behind, mine] }));
    expect(input.visible.map((p) => p.id)).toEqual(["bench", "tree", "mine"]);
    expect(input.visible.find((p) => p.id === "mine")?.alreadyVoted).toBe(true);
    const [first] = chooseSuggestions({ ...input, ...noop });
    expect(first).toMatchObject({ id: "vote:tree", kind: "vote-top-visible", proposalIds: ["tree"] });
  });
  it("leaves the proposal open in the window to its own vote: the next one is suggested", () => {
    const input = inputFrom(facts({ proposals: [bench, tree], openIds: ["tree"] }));
    expect(chooseSuggestions({ ...input, ...noop })[0]).toMatchObject({ id: "vote:bench" });
    // and so are the several selected: "Vote for all together" is that view's own action
    expect(chooseSuggestions({ ...inputFrom(facts({ proposals: [bench, tree], openIds: ["tree", "bench"] })), ...noop })).toEqual([]);
  });
  it("with nothing in view, sends me to the nearest area with proposals that is not in view", () => {
    const areas = [
      { id: "here", proposalIds: ["a"], at: null, outline: [{ x: 900, y: 300 }], distanceM: 20 },      // a corner of it is in view
      { id: "far", proposalIds: ["b", "c"], at: { x: 5000, y: 300 }, outline: [], distanceM: 900 },
      { id: "near", proposalIds: ["d"], at: { x: -400, y: 300 }, outline: [], distanceM: 240 },
      { id: "empty", proposalIds: [], at: { x: -100, y: 300 }, outline: [], distanceM: 10 },
    ];
    const input = inputFrom(facts({ proposals: [hidden, behind], areas }));
    expect(input.visible).toEqual([]);
    expect(input.currentAreaIds).toEqual(["here"]);
    expect(input.areas.map((a) => a.id)).toEqual(["here", "far", "near"]);
    const [first, ...rest] = chooseSuggestions({ ...input, ...noop });
    expect(first).toMatchObject({ id: "area:near", kind: "go-elsewhere", title: "See proposals in an area 240 m away", proposalIds: ["d"] });
    expect(rest).toEqual([]);
  });
  it("passes on the nearby proposal a placement found, and what I closed", () => {
    const nearby = { mineId: "mine", targetId: "bench", targetName: "Bench", distanceM: 3, targetVotes: 4, identical: true };
    const input = inputFrom(facts({ proposals: [mine], nearby, dismissed: ["vote:x"] }));
    expect(input.nearby).toEqual(nearby);
    expect(input.dismissedIds).toEqual(["vote:x"]);
    expect(chooseSuggestions({ ...input, ...noop }).map((s) => s.kind)).toEqual(["vote-identical-instead", "link-my-vote"]);
  });
  it("while a placement's nearby proposal is offered, offers its answers alone: not a vote for the same thing a third way", () => {
    const nearby = { mineId: "mine", targetId: "bench", targetName: "Bench", distanceM: 3, targetVotes: 4, identical: true };
    const areas = [{ id: "far", proposalIds: ["b"], at: { x: 5000, y: 300 }, outline: [], distanceM: 900 }];
    const input = inputFrom(facts({ proposals: [bench, tree, mine], areas, nearby }));
    expect(input.visible).toEqual([]);
    expect(input.areas).toEqual([]);
    expect(chooseSuggestions({ ...input, ...noop }).map((s) => s.kind)).toEqual(["vote-identical-instead", "link-my-vote"]);
  });
  it("names an area by how far it is", () => {
    expect(areaName(243)).toBe("an area 240 m away");
    expect(areaName(8)).toBe("an area 10 m away");
    expect(areaName(1260)).toBe("an area 1.3 km away");
  });
});

describe("the suggestions in the window's slot, in the panes' one system", () => {
  const s = (over: Partial<Suggestion>): Suggestion => ({ id: "vote:t", kind: "vote-top-visible", title: "Vote for Tree", body: "It is the most voted in view.", actionLabel: "Add my vote", proposalIds: ["t"], run() {}, ...over });
  const instead = s({ id: "instead:m:b", kind: "vote-identical-instead", title: "Support the nearby proposal instead", body: "Someone proposed a bench 3 m away.", actionLabel: "Vote there instead" });
  const link = s({ id: "link:m:b", kind: "link-my-vote", title: "Link your vote to the nearby proposal", body: "Your vote here is only cast if that proposal wins.", actionLabel: "Link my vote" });

  it("is nothing when there is nothing to suggest", () => {
    expect(suggestionsHtml([])).toBe("");
  });
  it("draws the first whole: the quiet label with the close at its end, what to do, what happens, its one plain button", () => {
    const html = suggestionsHtml([s({})]);
    expect(html).toMatch(/^<div class="pane-suggest" id="suggestions">/);
    expect(html).toMatch(/<h3 class="pane-label"><span>Suggested<\/span><button type="button" class="icon-btn" id="suggest-close" title="Not now" aria-label="Close the suggestions">/);
    // (the one that follows the camera is not announced each time the view moves; a placement's nearby proposal is)
    expect(html).toMatch(/<p class="what" id="suggest-words">Vote for Tree<\/p><p class="why">It is the most voted in view\.<\/p>/);
    expect(suggestionsHtml([instead])).toMatch(/<p class="what" id="suggest-words" role="status" aria-live="polite">Support the nearby proposal instead<\/p>/);
    expect(html).toMatch(/<div class="pane-actions"><button type="button" class="btn" id="suggest-vote" data-suggest="0">Add my vote<\/button><\/div>/);
    expect(html).not.toContain("primary");          // the accent stays with the view's own action
    expect(html).not.toContain("suggest-keep");     // Keep mine answers a nearby proposal only
    expect(html.indexOf("suggest-close")).toBeLessThan(html.indexOf("suggest-words"));
  });
  it("draws the rest as a row each, the words of what happens under its name, and Keep mine after a nearby proposal's", () => {
    const html = suggestionsHtml([s({}), instead, link]);
    expect(html.match(/class="pane-row" data-kind="do"/g)).toHaveLength(2);
    expect(html).toMatch(/<button type="button" class="pane-row" data-kind="do" id="suggest-take" data-suggest="1">/);
    expect(html).toMatch(/<button type="button" class="pane-row" data-kind="do" id="suggest-link" data-suggest="2">/);
    expect(html).toMatch(/<span class="label" title="Support the nearby proposal instead">Support the nearby proposal instead<\/span><span class="sub">Someone proposed a bench 3 m away\.<\/span>/);
    expect(html).toMatch(/<button type="button" class="btn" id="suggest-keep">Keep mine<\/button>/);
    expect(html.indexOf("suggest-link")).toBeLessThan(html.indexOf("suggest-keep"));
  });
  it("gives a nearby proposal's answer its id wherever it stands, and each kind its own", () => {
    expect(suggestionsHtml([instead])).toMatch(/class="btn" id="suggest-take" data-suggest="0">Vote there instead</);
    expect(suggestionsHtml([instead])).toContain('id="suggest-keep"');
    expect(suggestionsHtml([s({ id: "area:a", kind: "go-elsewhere", actionLabel: "Go there" })])).toMatch(/id="suggest-go" data-suggest="0">Go there</);
  });
  it("escapes a proposal's name", () => {
    expect(suggestionsHtml([s({ title: "Vote for <b>x</b>" })])).toContain("Vote for &lt;b&gt;x&lt;/b&gt;");
  });
  it("is drawn again only when what it says changes", () => {
    expect(listKey([s({}), link])).toBe(listKey([s({ run() {} }), link]));
    expect(listKey([s({})])).not.toBe(listKey([s({ title: "Vote for Bench" })]));
    expect(listKey([])).toBe("");
  });
});
