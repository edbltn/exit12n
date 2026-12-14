// The final map is the map held to its top proposals (Eric, 2026-12-14); every other page is as it was.
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINAL_PAGE, pageOf } from "../00-set-up/30-name-the-page";

const stored = new Map<string, string>();
const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); stored.clear(); });

async function built(view: string) {
  vi.resetModules();
  vi.stubEnv("VITE_VIEW", view);
  vi.stubGlobal("localStorage", storage);
  return {
    view: await import("./16-show-only-the-top"),
    app: await import("../20-show-the-ground/05-keep-the-app-state"),
    vote: await import("../30-draw-proposals/87-vote-on-everything"),
    admin: await import("../30-draw-proposals/85-clear-up-as-admin"),
    pair: await import("../55-show-the-proposals/30-filter-by-the-view"),
  };
}
const ADMIN = { on: false, lines: [], phases: false, phase: 0, maxPhase: 0, showAll: false };

describe("the page built with VITE_VIEW=final", () => {
  it("never shows every proposal, whoever asks: the switch, Vote mode, the admin", async () => {
    const { view, app, vote, admin } = await built("final");
    expect(view.FINAL).toBe(true);
    const a = new app.App();
    a.setShowAll(true);
    expect(a.state.showAll).toBe(false);
    expect(vote.topOnlyRowHtml(false)).toContain('aria-pressed="true"');
    expect(vote.topOnlyRowHtml(false)).toContain("disabled");
    expect(admin.adminViewHtml(ADMIN)).not.toContain("top-show-all");
  });
  it("shows what this browser hid on /map/, and leaves /map/'s choice as it was", async () => {
    const { pair } = await built("final");
    const kept = JSON.stringify({ mine: true, others: false });
    stored.set(pair.VIEW_KEY, kept);
    expect(pair.keptPair()).toEqual({ mine: true, others: true });
    pair.rememberPair({ mine: false, others: false });
    expect(stored.get(pair.VIEW_KEY)).toBe(kept);
  });
  it("lists only the proposals the top map chose, and says how many", async () => {
    const { view } = await built("final"), all = [{ id: "a" }, { id: "b" }];
    expect(view.chosenOnly(all, new Set(["b"]))).toEqual([{ id: "b" }]);
    expect(view.chosenOnly(all, null)).toBe(all);
    expect(view.finalLine(91, 115)).toBe("The final map: the top 91 of 115 proposals, the most voted that fit together");
  });
  it("keeps what this browser added here for the person who added it, after a reload too, and nothing else of theirs", async () => {
    const subs = [{ id: "top", me: false }, { id: "new", me: true }, { id: "old-loser", me: true }], mine = (s: { me: boolean }) => s.me, chosen = new Set(["top"]);
    const first = (await built("final")).view;
    expect(first.withMadeHere(chosen, subs, mine)).toBe(chosen);
    first.madeHere("new");
    expect([...first.withMadeHere(chosen, subs, mine)]).toEqual(["top", "new"]);
    const again = (await built("final")).view;   // a reload
    expect([...again.withMadeHere(chosen, subs, mine)]).toEqual(["top", "new"]);
    expect([...again.withMadeHere(chosen, subs, () => false)]).toEqual(["top"]);   // signed out: no longer theirs
    stored.set(again.MADE_KEY, "nonsense");
    expect((await built("final")).view.withMadeHere(chosen, subs, mine)).toBe(chosen);
  });
  it("has its own name", () => {
    expect(pageOf("", "final")).toBe(FINAL_PAGE);
    expect(pageOf("", "")).toBeNull();
  });
});

describe("every other page", () => {
  it("is as it was", async () => {
    const { view, app, vote, admin, pair } = await built("");
    expect(view.FINAL).toBe(false);
    const a = new app.App();
    a.setShowAll(true);
    expect(a.state.showAll).toBe(true);
    expect(vote.topOnlyRowHtml(true)).not.toContain("disabled");
    expect(admin.adminViewHtml(ADMIN)).toContain("top-show-all");
    stored.set(pair.VIEW_KEY, JSON.stringify({ mine: true, others: false }));
    expect(pair.keptPair()).toEqual({ mine: true, others: false });
    const all = [{ id: "a" }];
    expect(view.chosenOnly(all, new Set())).toBe(all);
    view.madeHere("a");
    expect(stored.has(view.MADE_KEY)).toBe(false);
    const none = new Set<string>();
    expect(view.withMadeHere(none, all, () => true)).toBe(none);
  });
});
