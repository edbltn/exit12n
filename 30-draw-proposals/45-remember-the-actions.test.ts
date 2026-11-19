import { describe, expect, it } from "vitest";
import { DEPTH, History, type Action, type Replayed } from "./45-remember-the-actions";

/** An action on a counter: + n, undone by − n. */
function counter() {
  const state = { n: 0, log: [] as string[] };
  const add = (h: History, k: number, label = `add ${k}`): Action => {
    state.n += k;
    const a: Action = { label, undo: () => { state.n -= k; state.log.push(`undo ${label}`); return "done"; }, redo: () => { state.n += k; state.log.push(`redo ${label}`); return "done"; } };
    h.record(a);
    return a;
  };
  return { state, add };
}

describe("the history of this viewer's actions", () => {
  it("undoes the last action, then the one before, and redoes them in turn", async () => {
    const h = new History(), { state, add } = counter();
    expect(h.canUndo()).toBe(false);
    add(h, 1); add(h, 10);
    expect(h.undoLabel()).toBe("add 10");
    expect(h.redoLabel()).toBeNull();
    await h.undo();
    expect(state.n).toBe(1);
    expect(h.undoLabel()).toBe("add 1");
    expect(h.redoLabel()).toBe("add 10");
    await h.undo();
    expect(state.n).toBe(0);
    expect(h.canUndo()).toBe(false);
    expect(await h.undo()).toEqual({ did: "empty" });
    await h.redo(); await h.redo();
    expect(state.n).toBe(11);
    expect(h.canRedo()).toBe(false);
  });

  it("clears what could be redone when a new action comes", async () => {
    const h = new History(), { state, add } = counter();
    add(h, 1); add(h, 2);
    await h.undo();
    expect(h.canRedo()).toBe(true);
    add(h, 5);
    expect(h.canRedo()).toBe(false);
    expect(state.n).toBe(6);
    expect(h.undoLabel()).toBe("add 5");
  });

  it("records nothing while an entry replays", async () => {
    const h = new History();
    let inner = 0;
    const a: Action = { label: "outer", undo: () => { h.record({ label: "inner", undo: () => "done", redo: () => "done" }); inner++; return "done"; }, redo: () => "done" };
    h.record(a);
    await h.undo();
    expect(inner).toBe(1);
    expect(h.canUndo()).toBe(false);
    expect(h.redoLabel()).toBe("outer");
    expect(h.replaying).toBe(false);
  });

  it(`keeps the last ${DEPTH} actions`, async () => {
    const h = new History(), { add } = counter();
    for (let i = 1; i <= DEPTH + 7; i++) add(h, i, `#${i}`);
    let undone = 0;
    while ((await h.undo()).did !== "empty") undone++;
    expect(undone).toBe(DEPTH);
    expect(h.redoLabel()).toBe("#8");
  });

  it("skips and forgets an entry whose drawing is gone", async () => {
    const h = new History(), { state, add } = counter();
    add(h, 1);
    h.record({ label: "move Bench", undo: () => "gone", redo: () => "gone" });
    expect(await h.undo()).toEqual({ did: "gone", label: "move Bench" });
    expect(h.canRedo()).toBe(false);
    expect(h.undoLabel()).toBe("add 1");
    await h.undo();
    expect(state.n).toBe(0);
  });

  it("puts back an entry whose replay failed, and passes the error on", async () => {
    const h = new History();
    let fail = true;
    h.record({ label: "vote for Bench", undo: () => { if (fail) throw new Error("Failed to fetch"); return "done"; }, redo: () => "done" });
    await expect(h.undo()).rejects.toThrow("Failed to fetch");
    expect(h.undoLabel()).toBe("vote for Bench");
    expect(h.replaying).toBe(false);
    fail = false;
    expect(await h.undo()).toEqual({ did: "done", label: "vote for Bench" });
  });

  it("runs the replays one after another (a second press waits for the first)", async () => {
    const h = new History();
    const order: string[] = [];
    const slow = (label: string): Action => ({ label, undo: async (): Promise<Replayed> => { order.push(`start ${label}`); await new Promise((r) => setTimeout(r, 5)); order.push(`end ${label}`); return "done"; }, redo: () => "done" });
    h.record(slow("a")); h.record(slow("b"));
    const both = Promise.all([h.undo(), h.undo()]);
    expect(h.busy()).toBe(true);
    await both;
    expect(order).toEqual(["start b", "end b", "start a", "end a"]);
    expect(h.busy()).toBe(false);
  });

  it("forgets an action dropped because its write was refused", () => {
    const h = new History(), { add } = counter();
    add(h, 1);
    const b = add(h, 2);
    h.drop(b);
    expect(h.undoLabel()).toBe("add 1");
  });

  it("tells its listeners of every change", async () => {
    const h = new History(), { add } = counter();
    let heard = 0;
    const off = h.onChange(() => heard++);
    add(h, 1);
    await h.undo();
    expect(heard).toBeGreaterThanOrEqual(2);
    off();
    const was = heard;
    add(h, 1);
    expect(heard).toBe(was);
  });

  it("says where an entry acted and what to show, for the flight: ids always, a fade only where the entry gives one", async () => {
    const h = new History();
    h.record({ label: "place Bench", ids: ["b1"], fade: { id: "b1", undo: "out", redo: "in" }, undo: () => "done", redo: () => "done" });
    h.record({ label: "vote for Bench", ids: ["b2"], undo: () => "done", redo: () => "done" });
    expect(await h.undo()).toEqual({ did: "done", label: "vote for Bench", ids: ["b2"] });
    expect(await h.undo()).toEqual({ did: "done", label: "place Bench", ids: ["b1"], fade: { id: "b1", how: "out" } });
    expect(await h.redo()).toEqual({ did: "done", label: "place Bench", ids: ["b1"], fade: { id: "b1", how: "in" } });
  });

  it("names what each entry is, so the scope can be read from the stack", () => {
    const h = new History();
    h.record({ label: "vote for Bench", kind: "vote", undo: () => "done", redo: () => "done" });
    expect(h.top()?.kind).toBe("vote");
  });
});

