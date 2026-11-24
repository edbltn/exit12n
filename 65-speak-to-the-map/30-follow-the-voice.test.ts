import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Decided, FoundPlace } from "./20-ask-for-a-decision";
import { SPOT_DISTANCE, VoiceFlow, type VoiceActions, type VoiceView } from "./30-follow-the-voice";

function setUp(answer: Partial<Decided>, open: { id: string; name: string } | null = null) {
  const did: string[] = [];
  const actions: VoiceActions = {
    submissions: () => [{ id: "p3", kind: "point", typeId: "basketball-court", widthM: 4, coords: [[0, 0, 0]], authorId: "a", createdAt: 1, votes: [], note: null, color: "#888" } as Submission],
    openProposal: () => open,
    goToProposal: (id) => { did.push(`go ${id}`); },
    goToPlace: (v) => { did.push(`place ${v}`); },
    openTop: () => { did.push("top"); },
    firstView: () => { did.push("first"); },
    vote: async (d, id) => { did.push(`vote ${d} ${id}`); },
    setLayer: (l, on) => { did.push(`${l} ${on}`); },
    startAdding: async (t) => { did.push(`add ${t}`); },
  };
  const views: VoiceView[] = [];
  const flow = new VoiceFlow({ actions, decide: async () => ({ action: null, confidence: 0.9, by: "local", cached: false, ...answer }), show: (v) => views.push(v) });
  return { flow, did, views };
}

describe("VoiceFlow", () => {
  it("does a move at once and says what it did", async () => {
    const { flow, did, views } = setUp({ action: "go:p3" });
    expect(await flow.heard(" show me the basketball court ")).toEqual({ did: "done", action: { kind: "go-proposal", id: "p3", name: "Basketball court" }, by: "local" });
    expect(did).toEqual(["go p3"]);
    expect(views[0]).toEqual({ state: "thinking", heard: "show me the basketball court", line: "“show me the basketball court”" });
    expect(views.at(-1)).toEqual({ state: "idle", heard: "", line: "" }); // the card is open and the camera is there: nothing is said about it
  });

  it("switches both layers for one line", async () => {
    const { flow, did } = setUp({ action: "hide-both" });
    await flow.heard("just the ground please");
    expect(did).toEqual(["trees false", "buildings false"]);
  });

  it("never writes a vote or a proposal without the tap", async () => {
    const { flow, did, views } = setUp({ action: "vote-up" }, { id: "p3", name: "Basketball court" });
    expect((await flow.heard("I like this")).did).toBe("asked");
    expect(did).toEqual([]);
    expect(views.at(-1)).toMatchObject({ state: "confirm", line: "Vote + on Basketball court?" });
    expect(await flow.confirm()).toBe(true);
    expect(did).toEqual(["vote 1 p3"]);
    expect(await flow.confirm()).toBe(false); // one tap, one write

    const add = setUp({ action: "add:add-bench" });
    await add.flow.heard("add a bench");
    add.flow.cancel();
    expect(await add.flow.confirm()).toBe(false);
    expect(add.did).toEqual([]);
  });

  it("lets an unconfirmed write lapse", async () => {
    vi.useFakeTimers();
    try {
      const { flow, did } = setUp({ action: "add:add-bench" });
      await flow.heard("add a bench");
      vi.advanceTimersByTime(10_001);
      expect(await flow.confirm()).toBe(false);
      expect(did).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("asks for an open proposal before a vote", async () => {
    const { flow, did, views } = setUp({ action: "vote-down" });
    expect((await flow.heard("no")).did).toBe("needs-open");
    expect(did).toEqual([]);
    expect(views.at(-1)?.line).toBe("Open a proposal first, then vote");
  });

  it("does nothing for a line it is not sure of, or when the endpoint does not answer", async () => {
    for (const answer of [{ action: null }, { action: "go:p3", confidence: 0.1, by: "fallback" as const }, { action: "go:gone" }, { action: null, by: "offline" as const }]) {
      const { flow, did, views } = setUp(answer);
      expect((await flow.heard("what is the weather")).did).toBe("not-understood");
      expect(did).toEqual([]);
      expect(views.at(-1)?.line).toBe("“what is the weather”: not sure what to do with that");
    }
  });
});

describe("VoiceFlow, when things overlap or fail", () => {
  it("keeps a vote with the proposal it named, even if another is open at the tap", async () => {
    let open = { id: "p3", name: "Basketball court" };
    const did: string[] = [];
    const flow = new VoiceFlow({
      actions: { submissions: () => [], openProposal: () => open, goToProposal: () => {}, goToPlace: () => {}, openTop: () => {}, firstView: () => {},
        vote: async (d, id) => { did.push(`vote ${d} ${id}`); }, setLayer: () => {}, startAdding: async () => {} },
      decide: async () => ({ action: "vote-up", confidence: 0.9, by: "local", cached: false }), show: () => {},
    });
    await flow.heard("I like this");
    open = { id: "p9", name: "Something else" };
    await flow.confirm();
    expect(did).toEqual(["vote 1 p3"]);
  });

  it("drops an answer that comes back after a newer line", async () => {
    const did: string[] = [];
    const answers: ((d: Decided) => void)[] = [];
    const flow = new VoiceFlow({
      actions: { submissions: () => [], openProposal: () => null, goToProposal: () => {}, goToPlace: () => {}, openTop: () => { did.push("top"); }, firstView: () => { did.push("first"); },
        vote: async () => {}, setLayer: () => {}, startAdding: async () => { did.push("add"); } },
      decide: () => new Promise((r) => answers.push(r)), show: () => {},
    });
    const older = flow.heard("add a bench");
    const newer = flow.heard("go back");
    answers[1]!({ action: "first-view", confidence: 0.9, by: "local", cached: false });
    await newer;
    answers[0]!({ action: "add:add-bench", confidence: 0.9, by: "model", cached: false });
    expect((await older).did).toBe("not-understood");
    expect(await flow.confirm()).toBe(false);
    expect(did).toEqual(["first"]);
  });

  it("says so when a confirmed write fails, and is ready for the next line", async () => {
    const views: VoiceView[] = [];
    const flow = new VoiceFlow({
      actions: { submissions: () => [], openProposal: () => null, goToProposal: () => {}, goToPlace: () => {}, openTop: () => {}, firstView: () => {},
        vote: async () => {}, setLayer: () => {}, startAdding: async () => { throw new Error("outside the area"); } },
      decide: async () => ({ action: "add:add-bench", confidence: 0.9, by: "local", cached: false }), show: (v) => views.push(v),
    });
    await flow.heard("add a bench");
    expect(await flow.confirm()).toBe(false);
    expect(views.at(-1)).toMatchObject({ state: "said", line: "It could not be placed here" });
  });
});

describe("VoiceFlow with the voice index", () => {
  const stairs = { id: "stairs-at-w-96th-st", label: "Stairs at W 96th St", kind: "steps", x: -120, y: -460, tile: "t-6_-23", centre: [-110, -450] as [number, number] };
  const band = { id: "b95", label: "W 95th St to W 99th St", kind: "band", x: -100, y: -400 };
  function withPlace(answer: Partial<Decided>, found: Partial<FoundPlace>, open: { id: string; name: string } | null = null) {
    const did: string[] = [];
    const views: VoiceView[] = [];
    const walks: boolean[] = [];
    const flow = new VoiceFlow({
      actions: {
        submissions: () => [{ id: "p3", kind: "point", typeId: "add-bench", widthM: 2, coords: [[0, 0, 0]], authorId: "a", createdAt: 1, votes: [], note: null, color: "#888" } as Submission],
        openProposal: () => open, goToProposal: (id) => { did.push(`go ${id}`); }, goToPlace: (v) => { did.push(`place ${v}`); },
        openTop: () => { did.push("top"); }, firstView: () => { did.push("first"); }, vote: async (d, id) => { did.push(`vote ${d} ${id}`); },
        setLayer: (l, on) => { did.push(`${l} ${on}`); },
        startAdding: async (t, at) => { did.push(`add ${t}${at ? ` at ${at.join(",")}` : ""}`); },
        goToSpot: (x, y, d) => { did.push(`spot ${x},${y} ${d}`); },
        focus: () => [0, 0],
      },
      decide: async () => ({ action: null, confidence: 0.9, by: "local", cached: false, ...answer }),
      findPlace: async (_q, _near, walk) => { walks.push(walk); return { status: "none", place: null, node: null, by: "local", confidence: 0, ...(walk || found.by !== "model" ? found : {}) }; },
      show: (v) => views.push(v),
    });
    return { flow, did, views, walks };
  }

  it("flies to the tile of a place said alone", async () => {
    const { flow, did, views } = withPlace({ action: null }, { status: "place", place: stairs, confidence: 0.9 });
    expect((await flow.heard("the bench by the 96th street steps")).did).toBe("done");
    expect(did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]);
    expect(views.at(-1)?.line).toBe(""); // the camera is there: it says nothing about it
  });

  it("flies wider to an area when only the area was found", async () => {
    const { flow, did } = withPlace({ action: null }, { status: "partial", node: band, by: "model", confidence: 0.7 });
    await flow.heard("somewhere down around the nineties");
    expect(did).toEqual([`spot -100,-400 ${SPOT_DISTANCE.band}`]);
  });

  it("puts a new proposal at the place it names, after the tap", async () => {
    const { flow, did, views } = withPlace({ action: "add:add-bench" }, { status: "place", place: stairs, confidence: 0.9 });
    expect((await flow.heard("put a bench by the 96th street steps")).did).toBe("asked");
    expect(did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]); // it shows where, before the tap
    expect(views.at(-1)?.line).toBe("Put a new bench at Stairs at W 96th St?");
    expect(await flow.confirm()).toBe(true);
    expect(did.at(-1)).toBe("add add-bench at -110,-450");
  });

  it("a layer or the list beats a place, and a vote stays with the open proposal", async () => {
    const a = withPlace({ action: "hide-trees" }, { status: "place", place: stairs, confidence: 0.9 });
    await a.flow.heard("hide the trees");
    expect(a.did).toEqual(["trees false"]);
    const v = withPlace({ action: "vote-up" }, { status: "place", place: stairs, confidence: 0.9 }, { id: "p3", name: "Bench" });
    await v.flow.heard("i like the bench by the steps");
    await v.flow.confirm();
    expect(v.did).toEqual(["vote 1 p3"]);
  });

  it("asks the model's walk only when a place is wanted, and never puts a new proposal at an area's middle", async () => {
    const layer = withPlace({ action: "hide-trees" }, { status: "partial", node: band, by: "model", confidence: 0.7 });
    await layer.flow.heard("hide the trees");
    expect(layer.walks).toEqual([false]);
    const vague = withPlace({ action: null }, { status: "partial", node: band, by: "model", confidence: 0.7 });
    await vague.flow.heard("down around the nineties");
    expect(vague.walks).toEqual([false, true]);
    const add = withPlace({ action: "add:add-bench" }, { status: "partial", node: band, by: "model", confidence: 0.7 });
    await add.flow.heard("put a bench somewhere in the nineties");
    expect(add.did).toEqual([]);
    expect(add.views.at(-1)?.line).toBe("Could not find “the nineties”. Put a new bench in the middle of the view?");
    const plain = withPlace({ action: "add:add-bench" }, { status: "partial", node: band, by: "model", confidence: 0.7 });
    await plain.flow.heard("add a bench");
    expect(plain.views.at(-1)?.line).toBe("Put a new bench here?"); // no place said: the middle of the view, as before
  });

  it("a type's name said with no word for adding is the place that already has one", async () => {
    const park = { ...stairs, label: "Skate Park And Basketball Courts" };
    const go = withPlace({ action: "add:skate-park", by: "local" }, { status: "place", place: park, by: "local", how: "named", confidence: 0.9 });
    expect((await go.flow.heard("the skate park")).did).toBe("done");
    expect(go.did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]);
    const add = withPlace({ action: "add:add-bench", by: "local" }, { status: "place", place: stairs, by: "local", how: "named", confidence: 0.9 });
    expect((await add.flow.heard("put a bench by the 96th street steps")).did).toBe("asked");
  });

  it("navigates to Saint Clair Place without treating Place as an instruction to add", async () => {
    const place = { ...stairs, id: "saint-clair-place", label: "Saint Clair Place" };
    for (const words of ["go to saint clair place", "take me to Saint Clair Place", "show me Saint Clair Place"]) {
      const go = withPlace({ action: "add:add-seating", by: "fallback" }, { status: "place", place, by: "local", how: "named", confidence: 0.9 });
      expect(await go.flow.heard(words)).toMatchObject({ did: "done", action: { kind: "go-place", view: place.id } });
      expect(await go.flow.confirm()).toBe(false);
    }
    const add = withPlace({ action: "add:add-bench", by: "local" }, { status: "place", place, by: "local", how: "named", confidence: 0.9 });
    expect((await add.flow.heard("place a bench at Saint Clair Place")).did).toBe("asked");
  });

  it("a place named outright beats a named view; a view beats a place found only by being nearest", async () => {
    const a = withPlace({ action: "place:ramp" }, { status: "place", place: { ...stairs, label: "North end of the ramp" }, by: "local", how: "named", confidence: 0.9 });
    await a.flow.heard("north end of the ramp");
    expect(a.did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]);
    const b = withPlace({ action: "place:ramp" }, { status: "place", place: stairs, by: "local", how: "nearest", confidence: 0.6 });
    await b.flow.heard("the ramp");
    expect(b.did).toEqual(["place ramp"]);
  });

  it("a place named outright beats a proposal the model guessed, not one the words named", async () => {
    const a = withPlace({ action: "go:p3", by: "model", confidence: 0.6 }, { status: "place", place: stairs, by: "local", confidence: 0.9 });
    await a.flow.heard("the 96th street steps");
    expect(a.did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]);
    const b = withPlace({ action: "go:p3", by: "local", confidence: 0.9 }, { status: "partial", node: band, by: "model", confidence: 0.6 });
    await b.flow.heard("show me the bench");
    expect(b.did).toEqual(["go p3"]);
    const c = withPlace({ action: "go:p3", by: "local", confidence: 0.9 }, { status: "place", place: stairs, by: "local", how: "nearest", confidence: 0.6 });
    await c.flow.heard("show me the bench");
    expect(c.did).toEqual(["go p3"]);
    const d = withPlace({ action: "go:p3", by: "local", confidence: 0.9 }, { status: "place", place: stairs, by: "local", how: "named", confidence: 0.9 });
    await d.flow.heard("the bench by the 96th street steps");
    expect(d.did).toEqual([`spot -110,-450 ${SPOT_DISTANCE.place}`]);
  });
});

describe("VoiceFlow, with the voice log", () => {
  // each line heard leaves one record (35): what was decided, what the map did, and what became of a tap it asked for
  async function logged(answer: Partial<Decided>, open: { id: string; name: string } | null = null, found?: FoundPlace) {
    const { TurnLog } = await import("./35-record-each-turn");
    const sent: import("./35-record-each-turn").TurnRecord[] = [];
    const log = new TurnLog({ send: async (r) => { sent.push(structuredClone(r)); return "kept"; }, storage: null,
      context: () => ({ session: "s-000000000000", device: "d-000000000000", label: null, area: "", clientBuild: "dev", ua: "", viewport: { w: 1, h: 1, dpr: 1 }, standalone: false, locationOn: null }) });
    const base = setUp(answer, open);
    const actions: VoiceActions = { ...base.flow["deps"].actions, goToSpot: () => { base.did.push("spot"); }, focus: () => [12.4, -7.6] };
    const flow = new VoiceFlow({ actions, decide: async () => ({ action: null, confidence: 0.9, by: "local", cached: false, ...answer }),
      findPlace: found ? async () => found : undefined, show: () => {}, turns: log });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { flow, sent, log, settle };
  }

  it("records each turn of a path said over two turns, with the words heard and what was decided (Eric, 11/22)", async () => {
    const { flow, sent, settle } = await logged({ action: "add:add-bike-lane", confidence: 0.739, by: "local" });
    (flow as unknown as { deps: { actions: VoiceActions; findRoute: unknown } }).deps.actions.startPath = async () => {};
    (flow as unknown as { deps: { findRoute: unknown } }).deps.findRoute = async () => ({ status: "route", from: { id: "r", label: "start of R", kind: "ramp", x: 0, y: 0 }, to: { id: "r", label: "end of R", kind: "ramp", x: 90, y: 0 }, confidence: 0.9, by: "local" });
    await flow.heard("add a bike path");
    await flow.heard("the whole length");
    expect(await flow.confirm()).toBe(true);
    await settle();
    const turns = [...new Map(sent.map((r) => [r.id, r])).values()];
    expect(turns.map((r) => r.heard)).toEqual(["add a bike path", "the whole length"]);
    expect(turns[0]).toMatchObject({ decide: { action: "add:add-bike-lane", by: "local" }, outcome: { did: "refused" } });
    expect(turns[1]).toMatchObject({ outcome: { did: "asked", confirm: "confirmed" } });
  });

  it("records a turn whose action threw, so no try leaves no trace (log, 11/22)", async () => {
    const { flow, sent, settle } = await logged({ action: "go:p3" });
    (flow as unknown as { deps: { actions: VoiceActions } }).deps.actions.goToProposal = () => { throw new Error("no camera yet"); };
    expect((await flow.heard("show me the basketball court")).did).toBe("not-understood");
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ heard: "show me the basketball court", error: "flow: no camera yet", outcome: { did: "error", line: "That did not work. Please say it again." } });
    expect(flow.view.line).toBe("That did not work. Please say it again.");
  });

  it("ends a turn that threw as superseded, and leaves the view alone, when a newer line took over (e)", async () => {
    const { flow, sent, settle } = await logged({ action: "hide-trees" });
    const actions = (flow as unknown as { deps: { actions: VoiceActions } }).deps.actions;
    let fail!: () => void;
    actions.setLayer = () => new Promise<void>((_, no) => { fail = () => no(new Error("no ground yet")); });
    const slow = flow.heard("hide the trees");
    await settle(); await settle();
    actions.setLayer = async () => {};
    await flow.heard("hide the trees");
    const line = flow.view.line;
    fail();
    await slow;
    await settle();
    expect(flow.view.line).toBe(line);
    const first = sent.find((r) => r.error?.includes("no ground yet"));
    expect(first?.outcome?.did).toBe("superseded");
  });

  it("records a line done at once, with the action and the line shown", async () => {
    const { flow, sent, settle } = await logged({ action: "go:p3" });
    await flow.heard("show me the basketball court");
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ input: "injected", heard: "show me the basketball court", decide: { action: "go:p3", by: "local" }, error: null,
      outcome: { did: "done", kind: "go-proposal", target: "p3", name: "Basketball court", line: "", confirm: null } });
    expect(sent[0]!.ms.decide).not.toBeNull();
  });

  it("records the place the index found and where the camera went", async () => {
    const place: FoundPlace = { status: "place", place: { id: "hippo-playground", label: "Hippo Playground", kind: "playground", x: 10, y: 20, centre: [10.4, 19.6] }, node: null,
      by: "local", how: "named", confidence: 0.95, score: 6, runnersUp: [{ id: "dinosaur-playground", label: "Dinosaur Playground", score: 2 }] };
    const { flow, sent, settle } = await logged({ action: null, confidence: 0.1, by: "fallback" }, null, place);
    await flow.heard("the hippo playground");
    await settle();
    expect(sent[0]).toMatchObject({ place: { status: "place", id: "hippo-playground", how: "named", score: 6, walked: false, runnersUp: [{ id: "dinosaur-playground" }] },
      outcome: { did: "done", kind: "go-place", target: "hippo-playground", at: [10, 20], line: "" } });
  });

  it("records a line that fell to the model's walk and still found nothing", async () => {
    const none: FoundPlace = { status: "none", place: null, node: null, by: "model", how: "walk", confidence: 0 };
    const { flow, sent, settle } = await logged({ action: null, confidence: 0, by: "fallback" }, null, none);
    await flow.heard("the place with the thing");
    await settle();
    expect(sent[0]).toMatchObject({ place: { status: "none", walked: true, by: "model" }, outcome: { did: "not-understood", kind: null, line: "“the place with the thing”: not sure what to do with that" } });
    expect(sent[0]!.ms.walk).not.toBeNull();
  });

  it("records why when the decision did not answer", async () => {
    const { flow, sent, settle } = await logged({ action: null, confidence: 0, by: "offline", error: "timeout" });
    await flow.heard("hide the trees");
    await settle();
    expect(sent[0]).toMatchObject({ error: "decide: timeout", decide: { by: "offline", error: "timeout" }, outcome: { did: "not-understood" } });
  });

  it("records a vote asked, then the tap; a new proposal asked, then the cancel; and a lapse", async () => {
    const voted = await logged({ action: "vote-up" }, { id: "p3", name: "Basketball court" });
    await voted.flow.heard("I like this");
    await voted.settle();
    expect(voted.sent.at(-1)).toMatchObject({ outcome: { did: "asked", kind: "vote", target: "+ p3", confirm: "pending", line: "Vote + on Basketball court?" } });
    await voted.flow.confirm();
    await voted.settle();
    expect(voted.sent.map((r) => [r.id === voted.sent[0]!.id, r.outcome.confirm, r.outcome.line])).toEqual([[true, "pending", "Vote + on Basketball court?"], [true, "confirmed", ""]]);

    const added = await logged({ action: "add:add-bench" });
    await added.flow.heard("add a bench");
    await added.settle();
    expect(added.sent.at(-1)).toMatchObject({ outcome: { did: "asked", kind: "add", target: "add-bench", at: null, confirm: "pending", source: "view", noted: false } }); // the middle of the view is not kept
    added.flow.cancel();
    await added.settle();
    expect(added.sent.at(-1)!.outcome.confirm).toBe("cancelled");

    vi.useFakeTimers();
    try {
      const lapsed = await logged({ action: "add:add-bench" });
      await lapsed.flow.heard("add a bench");
      await vi.advanceTimersByTimeAsync(10_001);
      expect(lapsed.sent.at(-1)!.outcome.confirm).toBe("lapsed");
    } finally { vi.useRealTimers(); }
  });

  it("records a line a newer one overtook as superseded, and the newer one in full", async () => {
    const { TurnLog } = await import("./35-record-each-turn");
    const sent: import("./35-record-each-turn").TurnRecord[] = [];
    const log = new TurnLog({ send: async (r) => { sent.push(structuredClone(r)); return "kept"; }, storage: null,
      context: () => ({ session: "s-000000000000", device: "d-000000000000", label: null, area: "", clientBuild: "dev", ua: "", viewport: { w: 1, h: 1, dpr: 1 }, standalone: false, locationOn: null }) });
    const waits: (() => void)[] = [];
    const base = setUp({});
    const flow = new VoiceFlow({ actions: base.flow["deps"].actions, show: () => {}, turns: log,
      decide: (q) => new Promise((resolve) => { waits.push(() => resolve({ action: q.includes("top") ? "top" : "first-view", confidence: 0.9, by: "local", cached: false })); }) });
    const first = flow.heard("go back");
    const second = flow.heard("top proposals");
    waits.forEach((w) => w());
    await Promise.all([first, second]);
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.map((r) => [r.heard, r.outcome.did]).sort()).toEqual([["go back", "superseded"], ["top proposals", "done"]]);
  });
});

describe("VoiceFlow, \"here\", a place beside which, and the note (2026-11-16)", () => {
  const monument = { id: "tennis-courts-near-w-120th-st", label: "Tennis courts near W 120th St", kind: "sport", x: 693, y: 1234, tile: "t34_61", centre: [690, 1230] as [number, number] };
  function rig(answer: Partial<Decided>, here: import("./24-find-where-here-is").Here | null, found?: Partial<FoundPlace>) {
    const did: string[] = [], views: VoiceView[] = [], asked: string[] = [], decided: string[] = [];
    const notes: (string | null | undefined)[] = [];
    const flow = new VoiceFlow({
      actions: {
        submissions: () => [], openProposal: () => null, goToProposal: () => {}, goToPlace: () => {}, openTop: () => {}, firstView: () => {}, vote: async () => {}, setLayer: () => {},
        startAdding: async (t, at, note) => { did.push(`add ${t}${at ? ` at ${at.map((v) => Math.round(v)).join(",")}` : " at the middle of the view"}`); notes.push(note); },
        goToSpot: (x, y) => { did.push(`spot ${Math.round(x)},${Math.round(y)}`); }, focus: () => [0, 0],
        whereTheFigureStands: here ? async () => here : undefined,
        besideThe: async ([x, y]) => [x + 30, y],
      },
      decide: async (q) => { decided.push(q); return { action: /fountain|rack/i.test(q) ? "add:drinking-fountain" : null, confidence: 0.9, by: "local", cached: false, ...answer }; },
      findPlace: async (q) => { asked.push(q); return { status: "none", place: null, node: null, by: "local", confidence: 0, ...found }; },
      show: (v) => views.push(v),
    });
    return { flow, did, views, asked, decided, notes };
  }
  const FOUNTAIN = { action: "add:drinking-fountain" };
  const spied = async (r: ReturnType<typeof rig>, said: string) => { const o = await r.flow.heard(said); await r.flow.confirm(); return o; };
  // the choice list has no fountain here (submissions empty, the page's own types are the area's): stand it in for the action
  vi.mock("./10-list-the-actions", async (orig) => {
    const real = await orig<typeof import("./10-list-the-actions")>();
    return { ...real, listTheActions: (...a: Parameters<typeof real.listTheActions>) => { const l = real.listTheActions(...a); return { ...l, actionOf: (id: string) => id === "add:drinking-fountain" ? { kind: "add" as const, typeId: "drinking-fountain", name: "Drinking fountain" } : l.actionOf(id) }; } };
  });

  it("\"here\" is where the blue figure stands: no location is asked, and the one tap puts it there, not at the view's middle", async () => {
    const r = rig(FOUNTAIN, { kind: "figure", at: [-250, 40] });
    expect((await r.flow.heard("Add a water fountain where I'm at")).did).toBe("asked");
    expect(r.decided).toEqual(["Add a water fountain"]); // the place words are not asked of the decision endpoint
    expect(r.asked).toEqual([]); // and "here" is not looked up in the voice index
    expect(r.did).toEqual([]); // the figure is already in view: the camera stays where it is
    expect(r.views.at(-1)).toMatchObject({ state: "confirm", line: "Put a new Drinking fountain here?" });
    await r.flow.confirm();
    expect(r.did.at(-1)).toBe("add drinking-fountain at -250,40");
    expect(r.views.at(-1)).toEqual({ state: "idle", heard: "", line: "" });
  });

  it("\"Place a water fountain here\" too", async () => {
    const r = rig(FOUNTAIN, { kind: "figure", at: [5, 6] });
    await spied(r, "Place a water fountain here");
    expect(r.did.at(-1)).toBe("add drinking-fountain at 5,6");
  });

  it("a figure off the editable area: nothing is placed and the line says what to do, never silence", async () => {
    const r = rig(FOUNTAIN, { kind: "outside" });
    expect((await r.flow.heard("Place a water fountain here")).did).toBe("refused");
    expect(r.views.at(-1)).toMatchObject({ state: "said", line: "The blue figure is outside the editable area: move the map onto the park, then say it again" });
    expect(await r.flow.confirm()).toBe(false);
    expect(r.did).toEqual([]);
    const none = rig(FOUNTAIN, null); // a page with no way to tell where the figure is
    await none.flow.heard("add a water fountain here");
    expect(none.views.at(-1)?.line).toBe("Could not find where you are: tap the map instead");
  });

  // Eric, 11/21: "place a basketball court" on his localhost was not placed. The phone's position was asked for "here", a
  // laptop on localhost had none, and the refusal fades after five seconds. The log of that turn: one decide, no place lookup.
  it("a spoken placing with \"here\" never reads the phone's position", async () => {
    for (const line of ["place a basketball court here", "put a basketball court here", "add a basketball court where I am", "place a basketball court near me"]) {
      const r = rig(FOUNTAIN, { kind: "figure", at: [3, 4] });
      expect((await r.flow.heard(line)).did, line).toBe("asked");
      expect(r.views.at(-1)?.line, line).toBe("Put a new Drinking fountain here?");
    }
    const page = readFileSync(new URL("./00-speak-to-the-map.ts", import.meta.url), "utf8");
    expect(page).not.toMatch(/askWhereYouAre|geolocation/);
  });

  it("a placing with no place said is put at the view's middle, where the blue figure stands, and says so", async () => {
    const r = rig(FOUNTAIN, { kind: "figure", at: [3, 4] });
    expect((await r.flow.heard("place a basketball court")).did).toBe("asked");
    expect(r.views.at(-1)).toMatchObject({ state: "confirm", line: "Put a new Drinking fountain here?" });
    await r.flow.confirm();
    expect(r.did.at(-1)).toBe("add drinking-fountain at the middle of the view");
  });

  it("a placing nobody taps is not lost in silence: the line says it was not placed and what to do", async () => {
    vi.useFakeTimers();
    try {
      const r = rig(FOUNTAIN, { kind: "figure", at: [3, 4] });
      await r.flow.heard("place a water fountain here");
      vi.advanceTimersByTime(10_001);
      expect(r.views.at(-1)).toMatchObject({ state: "said", line: "Not placed: no tap within 10 seconds. Say it again, then tap Confirm" });
      expect(await r.flow.confirm()).toBe(false);
      expect(r.did).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("a thing and a place in one line: the map goes to the place and the thing is put beside it, after the one tap", async () => {
    const r = rig(FOUNTAIN, null, { status: "place", place: monument, by: "local", how: "nearest", confidence: 0.7 });
    expect((await r.flow.heard("Add a bike rack to the tennis courts on the north end")).did).toBe("asked");
    expect(r.decided).toEqual(["Add a bike rack"]);
    expect(r.asked[0]).toBe("the tennis courts on the north end");
    expect(r.did).toEqual(["spot 690,1230"]);
    expect(r.views.at(-1)?.line).toBe("Put a new Drinking fountain beside Tennis courts near W 120th St?");
    await r.flow.confirm();
    expect(r.did.at(-1)).toBe("add drinking-fountain at 723,1234"); // the facility's own centre, 30 m on: beside it
  });

  it("\"at\" a place is on its tile, as before", async () => {
    const r = rig(FOUNTAIN, null, { status: "place", place: monument, by: "local", how: "named", confidence: 0.9 });
    await spied(r, "add a water fountain at the north end of the ramp");
    expect(r.did.at(-1)).toBe("add drinking-fountain at 690,1230");
  });

  it("a place said that cannot be found says so and offers the middle of the view, one tap", async () => {
    const r = rig(FOUNTAIN, null, { status: "none" });
    expect((await r.flow.heard("add a water fountain by the moon")).did).toBe("asked");
    expect(r.views.at(-1)).toMatchObject({ state: "confirm", line: "Could not find “the moon”. Put a new Drinking fountain in the middle of the view?" });
    expect(r.did).toEqual([]); // nothing placed, nothing flown to, until the tap
    await r.flow.confirm();
    expect(r.did).toEqual(["add drinking-fountain at the middle of the view"]);
  });

  it("with no clear ground beside a place, it is put on the place and the line says so", async () => {
    const r = rig(FOUNTAIN, null, { status: "place", place: monument, by: "local", how: "nearest", confidence: 0.7 });
    r.flow["deps"].actions.besideThe = async () => null;
    await r.flow.heard("add a bike rack next to the tennis courts");
    expect(r.views.at(-1)?.line).toBe("No clear ground beside Tennis courts near W 120th St. Put a new Drinking fountain on it?");
  });

  // The review of 2026-11-16: "want", "need" and "more" sit in questions too, and the position was read as soon as a line
  // held one of them and "here": "show me what people want here" raised the browser's question about his position.
  it("asks where he stands only once the line has turned out to add something there, never for a question that holds \"here\"", async () => {
    for (const line of ["show me what people want here", "do people want more benches here", "what do people need here", "is there a new bench near me"]) {
      const r = rig({ action: null }, { kind: "figure", at: [1, 2] });
      let asked = 0;
      r.flow["deps"].actions.whereTheFigureStands = async () => { asked++; return { kind: "figure", at: [1, 2] }; };
      await r.flow.heard(line);
      expect(asked, line).toBe(0);
      expect(r.did, line).toEqual([]);
    }
    const add = rig(FOUNTAIN, { kind: "figure", at: [1, 2] });
    let asked = 0;
    add.flow["deps"].actions.whereTheFigureStands = async () => { asked++; return { kind: "figure", at: [1, 2] }; };
    await add.flow.heard("add a water fountain here");
    expect(asked).toBe(1);
    expect(add.views.at(-1)?.state).toBe("confirm");
  });

  it("a position that fails to read is \"could not find where you are\", never an unhandled rejection", async () => {
    const r = rig(FOUNTAIN, null);
    r.flow["deps"].actions.whereTheFigureStands = async () => { throw new Error("no sensor"); };
    await r.flow.heard("add a water fountain here");
    expect(r.views.at(-1)?.line).toBe("Could not find where you are: tap the map instead");
  });

  it("what was said beyond the type becomes the note; the type alone leaves none", async () => {
    const a = rig(FOUNTAIN, { kind: "figure", at: [1, 2] });
    await spied(a, "Place a drinking fountain with a bottle filler here");
    expect(a.notes).toEqual(["A drinking fountain with a bottle filler"]);
    const b = rig(FOUNTAIN, { kind: "figure", at: [1, 2] });
    await spied(b, "add a water fountain where I'm at");
    expect(b.notes).toEqual([null]);
  });

  it("no narration for what shows: a layer, a flight and a placement say nothing; a failure still does", async () => {
    const r = rig({ action: "hide-trees" }, null);
    await r.flow.heard("hide the trees");
    expect(r.views.at(-1)).toEqual({ state: "idle", heard: "", line: "" });
    const fail = rig(FOUNTAIN, { kind: "figure", at: [1, 2] });
    fail.flow["deps"].actions.startAdding = async () => { throw new Error("outside"); };
    await fail.flow.heard("add a water fountain here");
    expect(await fail.flow.confirm()).toBe(false);
    expect(fail.views.at(-1)?.line).toBe("It could not be placed here");
  });
});

describe("VoiceFlow with two path ends", () => {
  function pathFlow(status: "route" | "ambiguous" | "none" = "route") {
    const points: unknown[] = [], lines: unknown[] = [];
    const from = { id: "south", label: "Bottom of Cedar Ramp", kind: "ramp", x: 1, y: 2 };
    const to = { id: "north", label: "Top of Cedar Ramp", kind: "ramp", x: 80, y: 140 };
    const findRoute = vi.fn(async () => ({ status, from: status === "route" ? from : null, to: status === "route" ? to : null, by: "local" as const, confidence: status === "route" ? 1 : 0, message: "Which tennis courts?" }));
    const flow = new VoiceFlow({
      actions: { submissions: () => [], openProposal: () => null, goToProposal() {}, goToPlace() {}, openTop() {}, firstView() {}, vote: async () => {}, setLayer() {},
        startAdding: async (...a) => { points.push(a); }, startPath: async (...a) => { lines.push(a); }, focus: () => [10, 20] },
      decide: async () => ({ action: "add:add-bike-lane", confidence: 1, by: "local", cached: false }), findRoute, show() {},
    });
    return { flow, findRoute, points, lines };
  }
  it("asks with both named ends, then makes one path through the existing drawing action", async () => {
    const { flow, findRoute, points, lines } = pathFlow();
    expect((await flow.heard("add a bike path from the bottom of Cedar Ramp to the top")).did).toBe("asked");
    expect(findRoute).toHaveBeenCalledWith("the bottom of Cedar Ramp", "the top", [10, 20]);
    expect(flow.view.line).toContain("Bottom of Cedar Ramp"); expect(flow.view.line).toContain("Top of Cedar Ramp");
    expect(lines).toEqual([]); expect(points).toEqual([]);
    expect(await flow.confirm()).toBe(true);
    expect(lines).toEqual([["add-bike-lane", [1, 2], [80, 140], null]]);
    expect(await flow.confirm()).toBe(false); expect(points).toEqual([]);
  });
  it("never falls back to a point or the view's middle on failed or ambiguous ends", async () => {
    for (const status of ["none", "ambiguous"] as const) {
      const { flow, points, lines } = pathFlow(status);
      expect((await flow.heard("add a bike path from the tennis courts to 120th street")).did).toBe("refused");
      expect(flow.view.line).toContain("Which tennis courts?"); expect(await flow.confirm()).toBe(false);
      expect(points).toEqual([]); expect(lines).toEqual([]);
    }
  });
  it("asks for missing ends, and cancels an unconfirmed path", async () => {
    const { flow, points, lines, findRoute } = pathFlow();
    await flow.heard("add a bike path"); expect(flow.view.line).toMatch(/where.*run/i); expect(await flow.confirm()).toBe(false);
    await flow.heard("add a bike path from the courts"); expect(flow.view.line).toMatch(/end/i); expect(findRoute).not.toHaveBeenCalled();
    await flow.heard("add a bike path from bottom of Cedar Ramp to the top"); flow.cancel(); expect(await flow.confirm()).toBe(false);
    expect(points).toEqual([]); expect(lines).toEqual([]);
  });
  it("expires paths and ignores an older endpoint answer", async () => {
    const { flow, points, lines, findRoute } = pathFlow();
    vi.useFakeTimers();
    try { await flow.heard("add a bike path from the courts to 120th street"); vi.advanceTimersByTime(10001); expect(await flow.confirm()).toBe(false); } finally { vi.useRealTimers(); }
    let finish!: (v: Awaited<ReturnType<typeof findRoute>>) => void;
    findRoute.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const old = flow.heard("add a bike path from the courts to 120th street");
    await flow.heard("add a bike path");
    finish({ status: "route", from: {id:"a",label:"a",kind:"ramp",x:1,y:2},to:{id:"b",label:"b",kind:"ramp",x:4,y:5},by:"local",confidence:1,message:"" });
    await old; expect(flow.view.line).toMatch(/where.*run/i); expect(await flow.confirm()).toBe(false);
    expect(points).toEqual([]); expect(lines).toEqual([]);
  });
});

describe("cancelling a route lookup in flight", () => {
  it("does not restore the old confirmation after idle or a new listening session", async () => {
    for (const stop of ["idle", "listening", "cancel"] as const) {
      let finish!: (v: unknown) => void;
      const { flow, did } = setUp({ action: "add:add-bike-lane" });
      const deps = (flow as unknown as { deps: { actions: VoiceActions; findRoute?: () => Promise<unknown> } }).deps;
      deps.actions.startPath = async () => { did.push("path"); };
      deps.findRoute = () => new Promise(r => { finish = r; });
      const old = flow.heard("add a bike path from A to B");
      flow[stop]();
      finish({ status: "route", from: { id:"a", label:"A", kind:"path", x:0,y:0 }, to: { id:"b", label:"B", kind:"path", x:30,y:20 }, confidence:1,by:"local" });
      await old; expect(flow.view.state).not.toBe("confirm"); expect(await flow.confirm()).toBe(false); expect(did).toEqual([]);
    }
  });
});

describe("point descriptions containing from", () => {
  it("keeps material descriptions on the ordinary point flow", async () => {
    const { flow, did } = setUp({ action: "add:add-bench" });
    expect((await flow.heard("add a bench built from recycled wood")).did).toBe("asked");
    expect(await flow.confirm()).toBe(true); expect(did).toEqual(["add add-bench"]);
  });
});

describe("a confirmed route that cannot fit", () => {
  it("asks for different ends instead of silently substituting a point", async () => {
    const { flow, did } = setUp({ action: "add:add-bike-lane" });
    // Supply real route dependencies while keeping the ordinary point write observable.
    const deps = (flow as unknown as { deps: { actions: VoiceActions; findRoute?: (a: string, b: string) => Promise<unknown> } }).deps;
    deps.actions.startPath = async () => { throw new Error("width does not fit the roadbed"); };
    deps.findRoute = async () => ({ status: "route", from: { id: "a", label: "A", kind: "path", x: 0, y: 0 }, to: { id: "b", label: "B", kind: "path", x: 30, y: 20 }, confidence: 1, by: "local" });
    await flow.heard("add a bike path from A to B");
    expect(await flow.confirm()).toBe(false);
    expect(flow.view.line).toMatch(/different ends|narrower/i); expect(did).toEqual([]);
  });
});

describe("an explicit path that the action model mistypes as a point", () => {
  it("never turns the path request into a point confirmation", async () => {
    const { flow, did } = setUp({ action: "add:street-redesign" });
    expect((await flow.heard("add a bike path from A to B")).did).toBe("refused");
    expect(await flow.confirm()).toBe(false); expect(did).toEqual([]);
  });
  it("refuses explicit paths on Riverside before asking for a point type", async () => {
    vi.resetModules(); vi.stubEnv("VITE_AREA", "riverside-85-120");
    try {
      const { VoiceFlow: RiversideFlow } = await import("./30-follow-the-voice");
      const decide = vi.fn(async () => ({ action: "add:add-bike-parking", confidence: 1, by: "model" as const, cached: false }));
      const flow = new RiversideFlow({ actions: { submissions:()=>[],openProposal:()=>null,goToProposal(){},goToPlace(){},openTop(){},firstView(){},vote:async()=>{},setLayer(){},startAdding:async()=>{} }, decide, show(){} });
      expect((await flow.heard("add a bike path from the bottom of exit 12n to the top")).did).toBe("refused");
      expect(flow.view.line).toContain("not available"); expect(await flow.confirm()).toBe(false); expect(decide).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); vi.resetModules(); }
  });
});

// Eric's six tries of 11/22 (paraphrases of their shapes; "a bike path running the whole length" is his own): each must
// end in a path waiting for its one tap, or in a question, never in a flat refusal.
describe("his six tries: paths said in the ways he said them", () => {
  const RAMP = { start: { id: "ramp", label: "start of Exit 12N off-ramp", kind: "ramp", x: -521, y: -789 }, end: { id: "ramp", label: "end of Exit 12N off-ramp", kind: "ramp", x: -24, y: -16 } };
  function tries(answer: Partial<Decided> = { action: "add:add-bike-lane", confidence: 0.633, by: "local" }, now = { t: 0 }) {
    const lines: unknown[] = [], points: unknown[] = [];
    const decide = vi.fn(async (_q: string, _c: unknown, _context?: string) => ({ action: null, confidence: 0, by: "local" as const, cached: false, ...answer }));
    const findRoute = vi.fn(async (_a: string, _b: string) => ({ status: "route" as const, from: RAMP.start, to: RAMP.end, confidence: 0.9, by: "local" as const }));
    const flow = new VoiceFlow({
      actions: { submissions: () => [], openProposal: () => null, goToProposal() {}, goToPlace() {}, openTop() {}, firstView() {}, vote: async () => {}, setLayer() {},
        startAdding: async (...a) => { points.push(a); }, startPath: async (...a) => { lines.push(a); }, focus: () => [-283, -417], goToSpot() {} },
      decide, findRoute, findPlace: async () => ({ status: "none", place: null, node: null, by: "local", confidence: 0 }), show() {}, now: () => now.t,
    });
    return { flow, lines, points, decide, findRoute, now };
  }

  it("tries 1 and 2: the whole length is the road in view, end to end", async () => {
    for (const said of ["a bike path running the whole length", "add a bike path running the whole length", "put a bike path down the full length",
      "add a bike lane the entire length of the ramp", "I want a bike path end to end"]) {
      const { flow, lines, findRoute } = tries();
      expect((await flow.heard(said)).did, said).toBe("asked");
      const [a, b] = findRoute.mock.calls[0]!;
      expect([a, b].every((e) => /whole length|end to end/.test(e)), said).toBe(true);
      expect(flow.view.line).toBe("Draw a new bike lane from start of Exit 12N off-ramp to end of Exit 12N off-ramp?");
      expect(await flow.confirm()).toBe(true);
      expect(lines).toEqual([["add-bike-lane", [-521, -789], [-24, -16], null]]);
    }
    const named = tries();
    await named.flow.heard("add a bike lane the entire length of the ramp");
    expect(named.findRoute.mock.calls[0]![0]).toBe("the whole length of the ramp");
  });

  it("tries 3 and 5: one end to the other goes to the ends lookup as said", async () => {
    const { flow, findRoute } = tries();
    expect((await flow.heard("add a bike path from one end to the other")).did).toBe("asked");
    expect(findRoute).toHaveBeenCalledWith("one end", "the other", [-283, -417]);
  });

  it("tries 5 and 6: the kind of path said outright stands when the model is unsure", async () => {
    for (const said of ["I want a bike path from the bottom of exit 12n to the top", "build a bike path from the bottom of exit 12n to the top",
      "a bike path from the bottom of exit 12n to the top", "make a cycle path from one end to the other"]) {
      const { flow, lines } = tries({ action: null, confidence: 0.124, by: "model" });
      expect((await flow.heard(said)).did, said).toBe("asked");
      expect(await flow.confirm()).toBe(true);
      expect((lines[0] as unknown[])[0]).toBe("add-bike-lane");
    }
    // a protected bike lane said outright is that kind, not the painted one
    const p = tries({ action: null, confidence: 0.05, by: "model" });
    await p.flow.heard("I want a protected bike lane from one end to the other"); await p.flow.confirm();
    expect((p.lines[0] as unknown[])[0]).toBe("add-protected-bike-lane");
  });

  it("try 4: one end said asks for the other, and the next line finishes the path", async () => {
    const { flow, lines, findRoute } = tries({ action: null, confidence: 0.051, by: "model" });
    expect((await flow.heard("I want a bike path from the bottom of exit 12n")).did).toBe("refused");
    expect(flow.view.line).toMatch(/where/i); expect(flow.view.line).toMatch(/whole length/i);
    expect(findRoute).not.toHaveBeenCalled();
    expect((await flow.heard("to the top")).did).toBe("asked");
    expect(findRoute).toHaveBeenCalledWith("the bottom of exit 12n", "the top", [-283, -417]);
    expect(await flow.confirm()).toBe(true); expect(lines).toHaveLength(1);
  });

  it("a path said outright with no ends asks where, even when the endpoint was unsure of it", async () => {
    const { flow } = tries({ action: null, confidence: 0.124, by: "model" });
    expect((await flow.heard("build a bike path")).did).toBe("refused");
    expect(flow.view.line).toBe("Where should the bike lane run? Say from one place to another, or the whole length.");
  });

  it("a path asked with no ends asks where, and the whole length said next draws it", async () => {
    const { flow, lines, decide } = tries();
    expect((await flow.heard("add a bike path")).did).toBe("refused");
    expect(flow.view.line).toBe("Where should the bike lane run? Say from one place to another, or the whole length.");
    expect(decide.mock.calls[0]![2] ?? "").toBe("");
    expect((await flow.heard("the whole length")).did).toBe("asked");
    expect(await flow.confirm()).toBe(true); expect(lines).toHaveLength(1);
  });

  it("the model hears the recent conversation, oldest first, bounded", async () => {
    const { flow, decide, now } = tries({ action: null, confidence: 0.05, by: "model" });
    await flow.heard("something about bikes"); now.t += 1000;
    await flow.heard("maybe along the ramp");
    const context = decide.mock.calls.at(-1)![2]!;
    expect(context).toContain("something about bikes");
    expect(context).not.toContain("maybe along the ramp"); // the line itself is the question, not its own context
    for (let i = 0; i < 6; i++) { now.t += 1000; await flow.heard(`line ${i}`); }
    const last = decide.mock.calls.at(-1)![2]!;
    expect(last).not.toContain("something about bikes"); // only the last 4 turns
    expect(last).toContain("line 4"); expect(last).toContain("line 1"); expect(last).not.toContain("line 0");
    now.t += 181_000;
    await flow.heard("anything");
    expect(decide.mock.calls.at(-1)![2] ?? "").toBe(""); // and nothing older than 3 minutes
  });

  it("a finished request leaves nothing behind for the next one", async () => {
    const { flow, lines, findRoute } = tries();
    await flow.heard("add a bike path running the whole length"); expect(await flow.confirm()).toBe(true);
    const asked = (await flow.heard("the whole length")).did;
    expect(asked).not.toBe("asked"); expect(findRoute).toHaveBeenCalledTimes(1); expect(lines).toHaveLength(1);
    // and an unfinished one older than the bound is not joined either
    const old = tries();
    await old.flow.heard("add a bike path"); old.now.t += 181_000;
    expect((await old.flow.heard("the whole length")).did).not.toBe("asked");
  });

  it("an unrelated command after an unfinished path is not joined to it", async () => {
    const { flow, findRoute, decide } = tries({ action: "hide-trees", confidence: 0.9, by: "local" });
    await flow.heard("add a bike path");
    await flow.heard("hide the trees");
    expect(findRoute).not.toHaveBeenCalled();
    expect(decide.mock.calls.at(-1)![0]).toBe("hide the trees");
  });
});

// The production log of 2026-11-22 (13:44): a thing the Add menu has no kind for, asked for by a place with a reason
// with a reason holding "from", was refused with "Which kind of path should
// connect those places?". The workshop drew the same thing by hand as a create-your-own. Made-up lines of its shape.
describe("a thing the menu has no kind for (Exit 12N log, 11/22)", () => {
  const pier = { id: "old-pier", label: "Old pier", kind: "landmark", x: 40, y: -60 };
  function custom(found: Partial<FoundPlace> = {}, answer: Partial<Decided> = { action: null, confidence: 0.09, by: "model" }) {
    const did: string[] = [];
    const flow = new VoiceFlow({
      actions: {
        submissions: () => [], openProposal: () => null, goToProposal: (id) => { did.push(`go ${id}`); }, goToPlace: (v) => { did.push(`place ${v}`); },
        openTop: () => {}, firstView: () => {}, vote: async () => {}, setLayer: () => {},
        startAdding: async (t, at, note, label) => { did.push(`add ${t}${at ? ` at ${at.join(",")}` : ""} named ${label ?? "-"} note ${note ?? "-"}`); },
        startPath: async () => { did.push("path"); },
        goToSpot: (x, y) => { did.push(`spot ${x},${y}`); }, focus: () => [0, 0],
      },
      decide: async () => ({ action: null, confidence: 0.9, by: "local", cached: false, ...answer }),
      findPlace: async () => ({ status: "none", place: null, node: null, by: "local", confidence: 0, ...found }),
      findRoute: async () => ({ status: "none", from: null, to: null, by: "local", confidence: 0 }),
      show: () => {},
    });
    return { flow, did };
  }

  it("offers it under its own name at the place said, with the reason as its note, after the tap", async () => {
    const { flow, did } = custom({ status: "place", place: pier, confidence: 0.9, how: "named" });
    const o = await flow.heard("Add a gate by the old pier to keep kids from climbing onto the rocks");
    expect(o).toMatchObject({ did: "asked", action: { kind: "add", typeId: "create-your-own", name: "gate", label: "Gate" } });
    expect(flow.view.line).toBe("Put a new gate at Old pier?");
    expect(did).toEqual(["spot 40,-60"]);
    expect(await flow.confirm()).toBe(true);
    expect(did.at(-1)).toBe("add create-your-own at 40,-60 named Gate note A gate to keep kids from climbing onto the rocks");
  });

  it("never asks which kind of path when no path was named", async () => {
    const { flow } = custom();
    const o = await flow.heard("build a little free library between the lawn and the playground");
    expect(flow.view.line).not.toMatch(/kind of path/i);
    expect(o).toMatchObject({ did: "asked", action: { typeId: "create-your-own", label: "Little free library" } });
  });

  it("keeps a line without an adding verb, a request with no thing, or a known kind as before", async () => {
    for (const said of ["blorp the snargle", "what is the weather", "I want to go to the playground", "add it", "put the trees back"]) {
      const { flow, did } = custom();
      expect((await flow.heard(said)).did, said).toBe("not-understood");
      expect(did, said).toEqual([]);
    }
    const known = custom({}, { action: "add:add-bench", confidence: 0.8, by: "local" });
    expect(await known.flow.heard("add a bench")).toMatchObject({ did: "asked", action: { typeId: "add-bench" } });
  });

  // the second review (11/23)
  it("adds another of a thing named outright even when one by that name is already proposed (page check, 11/24)", async () => {
    const { flow } = custom({ status: "place", place: pier, confidence: 0.9, how: "named" }, { action: "go:g1", confidence: 0.9, by: "local" });
    const deps = (flow as unknown as { deps: { actions: VoiceActions } }).deps;
    deps.actions.submissions = () => [{ id: "g1", kind: "point", typeId: "create-your-own", label: "Gate", widthM: 1, coords: [[0, 0, 0]], authorId: "a", createdAt: 1, votes: [], note: null, color: "#888" } as Submission];
    expect(await flow.heard("add a gate by the old pier")).toMatchObject({ did: "asked", action: { typeId: "create-your-own", name: "gate" } });
  });

  it("lets a fallback's guess of another kind give way to the thing named (no model: a gate is no bike lane) (page check, 11/24)", async () => {
    const lane = custom({ status: "place", place: pier, confidence: 0.9, how: "named" }, { action: "add:add-protected-bike-lane", confidence: 0.5, by: "fallback" });
    expect(await lane.flow.heard("add a gate by the old pier to keep kids from climbing onto the tracks")).toMatchObject({ did: "asked", action: { typeId: "create-your-own", name: "gate" } });
    const play = custom({}, { action: "add:playground", confidence: 0.9, by: "local" }); // the local match on the place's word
    expect(await play.flow.heard("build a little free library between the lawn and the playground")).toMatchObject({ did: "asked", action: { typeId: "create-your-own", label: "Little free library" } });
    // a fallback that names the kind said stays ("add a bench"), and the model's answer is never overruled
    const bench = custom({}, { action: "add:add-bench", confidence: 0.5, by: "fallback" });
    expect(await bench.flow.heard("add a bench")).toMatchObject({ action: { typeId: "add-bench" } });
    const model = custom({}, { action: "add:add-protected-bike-lane", confidence: 0.8, by: "model" });
    expect((await model.flow.heard("add a gate")).action).toMatchObject({ typeId: "add-protected-bike-lane" });
  });

  it("never makes a create-your-own of a known kind the model was unsure of (a)", async () => {
    const { flow } = custom({}, { action: "add:add-bench", confidence: 0.2, by: "model" });
    const o = await flow.heard("add a bench made of old railway sleepers");
    expect(o.action?.kind === "add" && o.action.typeId === "create-your-own").toBe(false);
  });

  it("keeps the said casing of a create-your-own's name in the confirm line (g)", async () => {
    const { flow } = custom({ status: "place", place: pier, confidence: 0.9, how: "named" });
    const o = await flow.heard("add a Little Free Library by the old pier");
    expect(o).toMatchObject({ did: "asked", action: { typeId: "create-your-own", name: "Little Free Library", label: "Little Free Library" } });
    expect(flow.view.line).toBe("Put a new Little Free Library at Old pier?");
  });

  it("puts a path's reason into its note (f)", async () => {
    const notes: (string | null)[] = [];
    const { flow } = custom({}, { action: "add:add-bike-lane", confidence: 0.8, by: "local" });
    const deps = (flow as unknown as { deps: { actions: VoiceActions; findRoute: unknown } }).deps;
    deps.actions.startPath = async (_t, _a, _b, note) => { notes.push(note ?? null); };
    deps.findRoute = async () => ({ status: "route", from: { id: "a", label: "the tennis courts", kind: "court", x: 0, y: 0 }, to: { id: "b", label: "the river", kind: "river", x: 90, y: 0 }, confidence: 0.9, by: "local" });
    expect(await flow.heard("add a bike path so kids can ride safely from the tennis courts to the river")).toMatchObject({ did: "asked" });
    expect(await flow.confirm()).toBe(true);
    expect(notes).toEqual(["So kids can ride safely"]);
  });
});
