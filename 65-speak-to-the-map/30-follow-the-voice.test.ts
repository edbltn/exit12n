import { describe, expect, it, vi } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Decided } from "./20-ask-for-a-decision";
import { VoiceFlow, type VoiceActions, type VoiceView } from "./30-follow-the-voice";

function setUp(answer: Partial<Decided>, open: { id: string; name: string } | null = null) {
  const did: string[] = [];
  const actions: VoiceActions = {
    submissions: () => [{ id: "p3", kind: "point", typeId: "basketball-court", widthM: 4, coords: [[0, 0, 0]], authorId: "a", createdAt: 1, votes: [], note: null, color: "#888" } as Submission],
    openProposal: () => open,
    goToProposal: (id) => { did.push(`go ${id}`); },
    goToPlace: (v) => { did.push(`place ${v}`); },
    openTop: () => { did.push("top"); },
    firstView: () => { did.push("first"); },
    vote: async (d) => { did.push(`vote ${d}`); },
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
    expect(views.at(-1)?.line).toBe("Going to Basketball court");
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
    expect(did).toEqual(["vote 1"]);
    expect(await flow.confirm()).toBe(false); // one tap, one write

    const add = setUp({ action: "add:add-bench" });
    await add.flow.heard("put a bench here");
    add.flow.cancel();
    expect(await add.flow.confirm()).toBe(false);
    expect(add.did).toEqual([]);
  });

  it("lets an unconfirmed write lapse", async () => {
    vi.useFakeTimers();
    try {
      const { flow, did } = setUp({ action: "add:add-bench" });
      await flow.heard("put a bench here");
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
