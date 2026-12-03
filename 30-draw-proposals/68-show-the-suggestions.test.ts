import { afterEach, describe, expect, it, vi } from "vitest";
import { TIE_COLOURS, type Suggestion } from "./66-word-a-suggestion";
import { paneHeadHtml, voteHtml } from "@show-the-ground/78-build-a-pane";
import { chooseSuggestions } from "./67-choose-the-suggestions";
import { actionOf, areaName, dismissedThisSession, inputFrom, listKey, mountSuggestions, seenAt, suggestionsHtml, type MapFacts } from "./68-show-the-suggestions";

const frame = { left: 0, top: 0, right: 1280, bottom: 800, covered: { left: 8, top: 60, right: 398, bottom: 700 } };
const noop = { random: () => 0, vote() {}, visitArea() {}, downvote() {}, link() {} };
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

  it("offers only the proposals in view: one I have not voted for is drawn, not the most voted", () => {
    const input = inputFrom(facts({ proposals: [bench, tree, hidden, behind, mine] }));
    expect(input.visible.map((p) => p.id)).toEqual(["bench", "tree", "mine"]);
    expect(input.visible.find((p) => p.id === "mine")?.alreadyVoted).toBe(true);
    const [first] = chooseSuggestions({ ...input, ...noop, random: () => 0.99 });
    expect(first).toMatchObject({ id: "vote:tree", kind: "vote-in-view", proposalIds: ["tree"] });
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
    expect(first).toMatchObject({ id: "area:near", kind: "go-elsewhere", title: "Move to a hotspot 240 m away", proposalIds: ["d"] });
    expect(rest).toEqual([]);
  });
  it("passes on the nearby proposal a placement found, and what I closed", () => {
    const nearby = { mineId: "mine", targetId: "bench", targetName: "Bench", distanceM: 3, targetVotes: 4 };
    const input = inputFrom(facts({ proposals: [mine], nearby, dismissed: ["vote:x"] }));
    expect(input.nearby).toEqual(nearby);
    expect(input.dismissedIds).toEqual(["vote:x"]);
    expect(chooseSuggestions({ ...input, ...noop }).map((s) => s.kind)).toEqual(["link-my-vote", "downvote-nearby"]);
  });
  it("while a placement's nearby proposal is offered, offers its answers alone: not a vote for the same thing a third way", () => {
    const nearby = { mineId: "mine", targetId: "bench", targetName: "Bench", distanceM: 3, targetVotes: 4 };
    const areas = [{ id: "far", proposalIds: ["b"], at: { x: 5000, y: 300 }, outline: [], distanceM: 900 }];
    const input = inputFrom(facts({ proposals: [bench, tree, mine], areas, nearby }));
    expect(input.visible).toEqual([]);
    expect(input.areas).toEqual([]);
    expect(chooseSuggestions({ ...input, ...noop }).map((s) => s.kind)).toEqual(["link-my-vote", "downvote-nearby"]);
  });
  it("names an area by how far it is", () => {
    expect(areaName(243)).toBe("an area 240 m away");
    expect(areaName(8)).toBe("an area 10 m away");
    expect(areaName(1260)).toBe("an area 1.3 km away");
  });
});

describe("the suggestion in the strip under the bar (Eric, 2026-11-21: Vote on XYZ with + and −, else Move to XYZ)", () => {
  const s = (over: Partial<Suggestion>): Suggestion => ({ id: "vote:t", kind: "vote-in-view", name: "Tree", title: "Vote on Tree", body: "A proposal in view.", actionLabel: "Add my vote", proposalIds: ["t"], run() {}, against() {}, ...over });
  const move = s({ id: "area:a", kind: "go-elsewhere", name: "an area 240 m away", title: "Move to an area 240 m away", body: "Nothing in view.", actionLabel: "Go there", against: undefined });
  const instead = s({ id: "downvote:m:b", kind: "downvote-nearby", title: "Downvote the nearby proposal", body: "Someone proposed a bench 3 m away.", actionLabel: "Downvote it", against: undefined });
  const link = s({ id: "link:m:b", kind: "link-my-vote", title: "Link your vote to the nearby proposal", body: "Your vote here is only cast if that proposal wins.", actionLabel: "Link my vote", against: undefined });

  it("is nothing when there is nothing to suggest", () => {
    expect(suggestionsHtml([])).toBe("");
  });
  it("votes: its words, then the proposal view's vote (− count +, − on the left); the X is the panel header's, in the header", () => {
    const html = suggestionsHtml([s({ votes: 3 })]);
    expect(html).toMatch(/^<div class="strip-suggest" id="suggestions"[^>]*>/);
    expect(html).toMatch(/<span class="pane-lead strip-words" id="suggest-words">Vote on Tree<\/span>/);
    expect(html).toMatch(/<div class="pane-vote" id="suggest-vote" role="group" aria-label="Vote on Tree">/);
    expect(html).toMatch(/<button type="button" class="btn down" id="suggest-minus" data-suggest="0" data-dir="down" title="Vote − on Tree" aria-label="Vote − on Tree">/);
    expect(html).toMatch(/<button type="button" class="btn up" id="suggest-plus" data-suggest="0" data-dir="up" title="Vote \+ on Tree" aria-label="Vote \+ on Tree">/);
    expect(html).toMatch(/<span class="count" id="suggest-count" aria-live="polite">\+3<\/span>/);
    expect(html).toMatch(/<button type="button" class="icon-btn pane-close" id="suggest-close" data-suggest="0" title="Not now" aria-label="Not now: do not suggest Tree again">/);
    const at = (id: string) => html.indexOf(`id="${id}"`);
    const order = ["suggest-label", "suggest-close", "suggest-words", "suggest-minus", "suggest-count", "suggest-plus"].map(at);   // the header (label, X at the right), the words, then the vote
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(html).not.toContain("strip-btn");
    expect(html).toMatch(/<h3 class="pane-label strip-label" id="suggest-label">Suggestion<\/h3>/);   // the panes' section label, then the title
    expect(html.indexOf("suggest-label")).toBeLessThan(html.indexOf("suggest-words"));
    expect(html).not.toContain("<p ");             // no second line: the vote is the whole of it
  });
  it("gives a vote an Open proposal button that opens it, and no other kind (Eric, 11/21)", () => {
    const html = suggestionsHtml([s({ votes: 3, open() {} })]);
    expect(html).toMatch(/<button type="button" class="btn open-proposal" id="suggest-open" data-suggest="0" title="Open Tree" aria-label="Open Tree">\s*<svg/);
    expect(html).not.toContain("LOCATE");
    expect(html).not.toContain("suggest-locate");
    expect(html).not.toContain("Go to Tree");
    expect(html).not.toMatch(/<circle/);   // not the locate target: that keeps meaning "where you stand"
    expect(html.indexOf("suggest-plus")).toBeLessThan(html.indexOf("suggest-open"));
    for (const k of [move, instead, link]) expect(suggestionsHtml([k])).not.toContain("suggest-open");
  });
  it("stands the X in the header, on the label's line at the right, not in the row of buttons", () => {
    const html = suggestionsHtml([s({})]);
    const head = /<div class="strip-head">([\s\S]*?)<\/div>/.exec(html)![1]!;
    expect(head).toContain('id="suggest-label"');
    expect(head).toContain('id="suggest-close"');
    expect(head.indexOf("suggest-label")).toBeLessThan(head.indexOf("suggest-close"));
    expect(/<span class="strip-actions">([\s\S]*?)<\/span>/.exec(html)![1]).not.toContain("suggest-close");
  });
  it("runs the Open proposal button's open for a vote, once, and for no other control", async () => {
    const open = vi.fn(), run = vi.fn();
    await actionOf([s({ open, run })], "suggest-open")?.();
    expect(open).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    expect(actionOf([s({})], "suggest-open")).toBeNull();
    expect(actionOf([move], "suggest-open")).toBeNull();
  });
  it("builds the vote and the X with the pane system's own functions: the same markup as the proposal view's", () => {
    const html = suggestionsHtml([s({ votes: 3 })]);
    const mine = voteHtml({ id: "suggest-vote", label: "Vote on Tree",
      down: { id: "suggest-minus", attrs: 'data-suggest="0" data-dir="down"', title: "Vote − on Tree", aria: "Vote − on Tree" },
      up: { id: "suggest-plus", attrs: 'data-suggest="0" data-dir="up"', title: "Vote + on Tree", aria: "Vote + on Tree" },
      count: { id: "suggest-count", text: "+3" } });
    expect(html).toContain(mine);
    const head = paneHeadHtml({ title: "T" });
    const closeOf = (h: string) => /<svg[\s\S]*?<\/svg>/.exec(/<button[^>]*pane-close[^>]*>([\s\S]*?)<\/button>/.exec(h)![1]!)![0];
    expect(closeOf(html)).toBe(closeOf(head));
    expect(/<button type="button" class="([^"]*)"[^>]*pane-close|class="(icon-btn pane-close)"/.exec(html)).not.toBeNull();
  });
  it("shows no count where the suggestion has none", () => {
    expect(suggestionsHtml([s({})])).not.toContain('class="count"');
  });
  it("moves: its words and the one button that flies there, no + or −", () => {
    const html = suggestionsHtml([move]);
    expect(html).toContain(">Move to an area 240 m away</span>");
    expect(html).toMatch(/<button type="button" class="btn primary" id="suggest-go" data-suggest="0">Go<\/button>/);
    expect(html).not.toContain("suggest-plus");
    expect(html).not.toContain("suggest-minus");
    expect(html).toContain('id="suggest-close"');
  });
  it("keeps the words of a nearby proposal's answers, and says what happens on a quiet second line", () => {
    const a = suggestionsHtml([instead]);
    expect(a).toMatch(/<span class="pane-lead strip-words" id="suggest-words" role="status" aria-live="polite">Downvote the nearby proposal<\/span>/);
    expect(a).toMatch(/id="suggest-downvote" data-suggest="0">Downvote it</);
    expect(a).toContain('<p class="pane-hint strip-why">Someone proposed a bench 3 m away.</p>');
    const b = suggestionsHtml([link]);
    expect(b).toMatch(/id="suggest-link" data-suggest="0">Link my vote</);
    expect(b).toContain("Your vote here is only cast if that proposal wins.");
  });
  it("shows one suggestion, never a list: the first, and the next only once it is dismissed", () => {
    const html = suggestionsHtml([s({}), instead, link]);
    expect(html).toContain("Vote on Tree");
    expect(html).not.toContain("Downvote the nearby proposal");
    expect(html).not.toContain("suggest-link");
    expect(html.match(/id="suggestions"/g)).toHaveLength(1);
  });
  it("draws a nearby offer as one box, its first answer, with its X, label and words (Eric, 12/2: one suggestion at a time)", () => {
    const html = suggestionsHtml([link, instead]);
    expect(html.match(/class="strip-suggest"/g)).toHaveLength(1);
    expect(html).toContain("suggest-link");
    expect(html).not.toContain("suggest-downvote");
    for (const id of ["suggestions", "suggest-close", "suggest-words", "suggest-label", "suggest-link"]) expect(html.match(new RegExp(`id="${id}"`, "g")), id).toHaveLength(1);
    expect(html).not.toMatch(/-2"/);
    expect(suggestionsHtml([link, instead, s({})]).match(/class="strip-suggest/g), "never a second").toHaveLength(1);
    expect(suggestionsHtml([s({}), link, instead]).match(/class="strip-suggest"/g), "a vote in view stands alone").toHaveLength(1);
  });
  it("answers for the one box shown: the link box's button runs the link, and there is no second box to press", () => {
    const runLink = vi.fn(), runDown = vi.fn(), list = [{ ...link, run: runLink }, { ...instead, run: runDown }];
    expect(actionOf(list, "suggest-downvote", 1)).toBeNull();
    actionOf(list, "suggest-link", 0)?.();
    expect(runLink).toHaveBeenCalledOnce(); expect(runDown).not.toHaveBeenCalled();
    actionOf([{ ...instead, run: runDown }], "suggest-downvote", 0)?.();   // once the link is closed, the downvote is the one box
    expect(runDown).toHaveBeenCalledOnce();
  });
  it("has no Suggested label, no Keep mine and no panel row: the strip has the one line", () => {
    const html = suggestionsHtml([instead]);
    expect(html).not.toContain("Suggested");
    expect(html).not.toContain("suggest-keep");
    expect(html).not.toContain("pane-row");
  });
  it("escapes a proposal's name", () => {
    expect(suggestionsHtml([s({ name: "<b>x</b>", title: "Vote on <b>x</b>" })])).toContain("Vote on &lt;b&gt;x&lt;/b&gt;");
    expect(suggestionsHtml([s({ name: '"x"', title: 'Vote on "x"' })])).not.toContain('Vote + on "x"');
  });
  it("is drawn again only when what it says changes", () => {
    expect(listKey([s({}), link])).toBe(listKey([s({ run() {} }), link]));
    expect(listKey([s({})])).not.toBe(listKey([s({ title: "Vote on Bench" })]));
    expect(listKey([])).toBe("");
  });
});

describe("what a press on the strip does", () => {
  const calls: string[] = [];
  const make = (over: Partial<Suggestion>): Suggestion => ({ id: "vote:t", kind: "vote-in-view", name: "Tree", title: "Vote on Tree", body: "", actionLabel: "Add my vote", proposalIds: ["t"], run: () => { calls.push("plus"); }, against: () => { calls.push("minus"); }, ...over });
  it("runs the + for the + and the − for the −: the vote path the proposal's own buttons take", async () => {
    calls.length = 0;
    const list = [make({})];
    await actionOf(list, "suggest-plus")?.();
    await actionOf(list, "suggest-minus")?.();
    expect(calls).toEqual(["plus", "minus"]);
  });
  it("runs a move's one button, and nothing for a − it has not", async () => {
    calls.length = 0;
    const list = [make({ kind: "go-elsewhere", against: undefined })];
    await actionOf(list, "suggest-go")?.();
    expect(calls).toEqual(["plus"]);
    expect(actionOf(list, "suggest-minus")).toBeNull();
    expect(actionOf([], "suggest-go")).toBeNull();
  });
  it("answers for the suggestion shown, the first, and no other", () => {
    const run = vi.fn(), other = vi.fn();
    actionOf([make({ run }), make({ id: "x", run: other })], "suggest-plus")?.();
    expect(run).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  });
});

describe("what I closed stays closed this session (the next suggestion may come)", () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m } as unknown as Storage & { m: Map<string, string> }; };
  it("remembers a dismissed id, and a page reloaded in the same session remembers it too", () => {
    const st = store();
    const a = dismissedThisSession(st);
    expect(a.has("vote:t")).toBe(false);
    a.add("vote:t");
    expect(a.has("vote:t")).toBe(true);
    expect(a.list()).toEqual(["vote:t"]);
    expect(dismissedThisSession(st).list()).toEqual(["vote:t"]);   // the same session: it does not come back
    expect(dismissedThisSession(store()).list()).toEqual([]);      // another one: it may
  });
  it("works with storage off", () => {
    const off = { getItem() { throw new Error("off"); }, setItem() { throw new Error("off"); } } as unknown as Storage;
    const a = dismissedThisSession(off);
    a.add("x");
    expect(a.list()).toEqual(["x"]);
  });
  it("hands the chooser what is closed, so the next suggestion takes its place", () => {
    const st = store();
    const d = dismissedThisSession(st);
    d.add("vote:tree");
    const bench = { id: "bench", name: "Bench", votes: 4, voted: false, at: { x: 800, y: 300 } };
    const tree = { id: "tree", name: "Tree", votes: 9, voted: false, at: { x: 900, y: 500 } };
    const input = inputFrom(facts({ proposals: [bench, tree], dismissed: d.list() }));
    expect(chooseSuggestions({ ...input, ...noop })[0]).toMatchObject({ id: "vote:bench", title: "Vote on Bench" });
  });
});

describe("only ever one suggestion on screen (Eric, 11/21: \"New suggestions should replace the old ones\")", () => {
  /** The strip's slot as far as `mountSuggestions` touches it: its markup, its hidden flag, its listeners. (No DOM library is
   *  installed here; the checks in a browser look at the real element.) */
  function strip() {
    const slot = { innerHTML: "", hidden: true, addEventListener() {}, contains: () => true };
    vi.stubGlobal("document", { activeElement: null, getElementById: () => null });
    for (const name of ["HTMLElement", "HTMLInputElement", "HTMLTextAreaElement"]) vi.stubGlobal(name, class {});
    const outlined: (readonly { ids: readonly string[]; tie: number }[])[] = [];
    const mounted = mountSuggestions(slot as unknown as HTMLElement, { dismiss() {}, failed() {}, outline: (ties) => outlined.push(ties) });
    /** What is on screen: how many suggestion elements, which words. */
    const shown = () => ({ boxes: (slot.innerHTML.match(/class="strip-suggest/g) ?? []).length, labels: (slot.innerHTML.match(/id="suggest-label/g) ?? []).length, words: /id="suggest-words"[^>]*>([^<]*)</.exec(slot.innerHTML)?.[1] ?? null, hidden: slot.hidden });
    return { mounted, shown, outlined };
  }
  afterEach(() => { vi.unstubAllGlobals(); });
  const sug = (over: Partial<Suggestion>): Suggestion => ({ id: "vote:t", kind: "vote-in-view", name: "Tree", title: "Vote on Tree", body: "A proposal in view.", actionLabel: "Add my vote", proposalIds: ["t"], run() {}, against() {}, ...over });
  const vote = sug({}), vote2 = sug({ id: "vote:u", name: "Bench", title: "Vote on Bench", proposalIds: ["u"] });
  const move = sug({ id: "area:a", kind: "go-elsewhere", name: "an area", title: "Move to an area 240 m away", actionLabel: "Go there", against: undefined, proposalIds: ["a", "b"] });
  const instead = sug({ id: "downvote:m:b", kind: "downvote-nearby", title: "Downvote the nearby proposal", actionLabel: "Downvote it", against: undefined, proposalIds: ["b"] });
  const link = sug({ id: "link:m:b", kind: "link-my-vote", title: "Link your vote to the nearby proposal", actionLabel: "Link my vote", against: undefined, proposalIds: ["m", "b"] });
  const all = [vote, vote2, move, instead, link];

  it("leaves exactly one box after two suggestions in a row, the newest (Eric, 12/2: \"only one suggestion modal at a time; when a new suggestion appears, auto-dismiss the previous one\")", () => {
    const { mounted, shown, outlined } = strip();
    const link2 = { ...link, id: "link:n:c", proposalIds: ["n", "c"] }, instead2 = { ...instead, id: "downvote:n:c", proposalIds: ["c"] };
    mounted.show([vote]);
    expect(shown()).toMatchObject({ boxes: 1, labels: 1, words: "Vote on Tree" });
    mounted.show([link, instead]);     // a placement's offer appears: the vote's box goes, and the offer is one box
    expect(shown()).toMatchObject({ boxes: 1, labels: 1, words: "Link your vote to the nearby proposal" });
    expect(outlined.at(-1)).toEqual([{ ids: ["m", "b"], tie: 0 }]);
    mounted.show([link2, instead2]);   // a second placement's offer appears: the first offer's box goes
    expect(shown()).toMatchObject({ boxes: 1, labels: 1, words: "Link your vote to the nearby proposal" });
    expect(outlined.at(-1)).toEqual([{ ids: ["n", "c"], tie: 0 }]);
    expect(suggestionsHtml([link, instead]).match(/class="strip-suggest/g)).toHaveLength(1);
  });
  it("shows one box for one suggestion, none for none, and a new one replaces the one showing", () => {
    const { mounted, shown } = strip();
    mounted.show([]);
    expect(shown()).toMatchObject({ boxes: 0, hidden: true });
    mounted.show([vote]);
    expect(shown()).toMatchObject({ boxes: 1, words: "Vote on Tree", hidden: false });
    mounted.show([link, instead]);   // a placement's offer arrives: it takes the place of the vote, as one box
    expect(shown()).toMatchObject({ boxes: 1, labels: 1, words: "Link your vote to the nearby proposal" });
    mounted.show([vote]);            // the offer is over: the replaced one comes back, where it still applies
    expect(shown()).toMatchObject({ boxes: 1, words: "Vote on Tree" });
  });
  it("never shows more than one, a placement's offer included, whatever the sequence of events and however long the list the chooser gives", () => {
    const { mounted, shown, outlined } = strip();
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 400; i++) {
      const list = all.filter(() => next() < 0.45).sort(() => next() - 0.5);
      mounted.show(list);
      const now = shown();
      const want = list.length ? 1 : 0;
      expect(now.boxes, `after ${i} events, showing ${list.map((x) => x.id)}`).toBe(want);
      expect(now.labels).toBe(want);
      expect(now.hidden).toBe(!list.length);
      if (list[0]) expect(now.words).toBe(list[0].title);
    }
    expect(outlined.length).toBeGreaterThan(0);
  });
  it("outlines on the map only what the one shown is about, with its tie", () => {
    const { mounted, outlined } = strip();
    mounted.show([link, instead]);
    expect(outlined.at(-1)).toEqual([{ ids: ["m", "b"], tie: 0 }]);
    mounted.show([vote, vote2]);
    expect(outlined.at(-1)).toEqual([{ ids: ["t"], tie: 0 }]);
    mounted.show([move]);
    expect(outlined.at(-1)).toEqual([{ ids: ["a", "b"], tie: 0 }]);   // the area to move to wears the tie too
    mounted.show([]);
    expect(outlined.at(-1)).toEqual([]);
  });
  it("marks the box of the strip with its tie colour, the one its ring on the map has", () => {
    const one = suggestionsHtml([vote]), offer = suggestionsHtml([link, instead]);
    expect(one).toContain(`--tie:${TIE_COLOURS[0]}`);
    expect(offer).toContain(`--tie:${TIE_COLOURS[0]}`);
    expect(offer).not.toContain(`--tie:${TIE_COLOURS[1]}`);
  });
  it("is one at a time all the way from the map: a vote in view, then a placement's offers nearest first, then the vote again", () => {
    const proposals = [{ id: "t", name: "Tree", votes: 3, voted: false, at: { x: 800, y: 300 } }];
    const { mounted, shown } = strip();
    const draw = (f: Partial<MapFacts>, dismissed: string[] = []) => mounted.show(chooseSuggestions({ ...inputFrom(facts({ proposals, ...f, dismissed })), ...noop }));
    draw({});
    expect(shown()).toMatchObject({ boxes: 1, words: "Vote on Tree" });
    const nearby = { mineId: "m", targetId: "b1", targetName: "Add pedestrian bridge", distanceM: 4, targetVotes: 2 };
    draw({ nearby });
    expect(shown()).toMatchObject({ boxes: 1, words: "Link your vote to the nearby proposal" });   // the offer to link outranks the vote in view, alone
    draw({ nearby }, ["link:m:b1"]);
    expect(shown()).toMatchObject({ boxes: 1, words: "Downvote the nearby proposal" });   // each closes on its own
    draw({ nearby: { ...nearby, targetId: "b2", distanceM: 9 } }, ["downvote:m:b1", "link:m:b1", "vote:b1"]);   // Keep mine: the next one, nearest first
    expect(shown()).toMatchObject({ boxes: 1, words: "Link your vote to the nearby proposal" });
    draw({ nearby: null }, ["downvote:m:b1", "link:m:b1", "vote:b1", "downvote:m:b2", "link:m:b2", "vote:b2"]);
    expect(shown()).toMatchObject({ boxes: 1, words: "Vote on Tree" });
  });
});
