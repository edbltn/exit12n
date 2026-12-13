// This viewer's own actions, remembered so they can be undone and redone (Eric, 2026-11-03: "an undo/redo button on
// the bottom left that undoes your last action"). One stack for the shared writes (2026-11-19: votes, joint votes,
// placements, takes, edits to my own drawings, notes; a selection, the eye and the switches are not in it: the panel's
// back and forward cover views). Each entry is built by the tool at the moment its action is applied, its inverse
// captured from the state before; undo and redo run through the tool's own methods, so every write reaches the store
// as an ordinary one and the app's events fire. While an entry replays, the history is `replaying` and the tool
// records nothing. At most DEPTH entries; a new action clears what could be redone. The stacks outlive a reload
// (2026-11-21): an entry can say what it is made of (`recipe`), 46 writes that down, and the tool builds the entries
// again from it; the history itself only hands its stacks over (`stacks`) and takes them back (`load`).

/** What an entry's undo or redo found: done, or the drawing it acts on is gone (someone else removed it). */
export type Replayed = "done" | "gone";

/** What an entry is (the scope of undo: the shared writes). */
export type ActionKind = "vote" | "joint-vote" | "place" | "take" | "edit" | "note";
/** How an undo or a redo shows its drawing: it fades out (a placement undone) or in (a placement redone). */
export type FadeHow = "out" | "in";

export interface Action {
  /** What it did, in a few words: "place Bench", "vote for Bench", "edit the note on Bench". */
  label: string;
  kind?: ActionKind;
  /** The proposals it acted on: where the camera flies when it is undone or redone. */
  ids?: readonly string[];
  /** A drawing that appears or disappears with it, and how each replay shows that. */
  fade?: { id: string; undo: FadeHow; redo: FadeHow };
  undo(): Promise<Replayed> | Replayed;
  redo(): Promise<Replayed> | Replayed;
  /** What the entry is made of, as plain data (46's `Recipe`), so a reload can build it again; null while its write is
   *  still on its way or when it holds something that cannot be written down; absent: it is not kept. */
  recipe?(): object | null;
}

/** How many actions are remembered. */
export const DEPTH = 50;
/** Said when an entry's drawing has vanished since. */
export const GONE = "Nothing to undo: that proposal is gone";

/** What undo() or redo() did: replayed an entry, skipped one whose drawing is gone, or had nothing to do. */
export type Outcome = { did: "done" | "gone"; label: string; ids?: readonly string[]; fade?: { id: string; how: FadeHow } } | { did: "empty" };

export class History {
  private readonly done: Action[] = [];
  private readonly undone: Action[] = [];
  private readonly listeners = new Set<() => void>();
  /** Undo or redo under way (its tool calls record nothing). */
  replaying = false;
  /** The replays, one after another (a second press waits for the first). */
  private chain: Promise<unknown> = Promise.resolve();
  private queued = 0;

  /** Remember an action just applied (nothing while a replay runs): it tops the undo stack and clears the redo stack. */
  record(a: Action): void {
    if (this.replaying) return;
    this.done.push(a);
    if (this.done.length > DEPTH) this.done.splice(0, this.done.length - DEPTH);
    this.undone.length = 0;
    this.changed();
  }
  /** Forget an action that did not happen after all (its write was refused). */
  drop(a: Action): void {
    const i = this.done.lastIndexOf(a), j = this.undone.lastIndexOf(a);
    if (i >= 0) this.done.splice(i, 1);
    if (j >= 0) this.undone.splice(j, 1);
    if (i >= 0 || j >= 0) this.changed();
  }
  /** The action Undo would undo, and the one Redo would redo. */
  top(): Action | null { return this.done[this.done.length - 1] ?? null; }
  next(): Action | null { return this.undone[this.undone.length - 1] ?? null; }
  undoLabel(): string | null { return this.top()?.label ?? null; }
  redoLabel(): string | null { return this.next()?.label ?? null; }
  canUndo(): boolean { return this.done.length > 0; }
  canRedo(): boolean { return this.undone.length > 0; }
  /** A replay is under way or waiting. */
  busy(): boolean { return this.queued > 0; }
  /** The stacks as they stand, oldest first (a reload keeps them: 46). */
  stacks(): { done: readonly Action[]; undone: readonly Action[] } { return { done: [...this.done], undone: [...this.undone] }; }
  /** Put stacks back in place of both (a reload's), the newest DEPTH of each. */
  load(done: readonly Action[], undone: readonly Action[]): void {
    this.done.splice(0, this.done.length, ...done.slice(-DEPTH));
    this.undone.splice(0, this.undone.length, ...undone.slice(-DEPTH));
    this.changed();
  }
  /** Say that the stacks may have changed under their entries: an entry's write landed, so it can be written down now. */
  settled(): void { this.changed(); }
  /** Hear every change to the stacks (the buttons' titles and disabled state follow). */
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }

  /** Run `fn` with `replaying` on for its synchronous part only: the tool's record sites all sit at the start of its
   *  methods, before any await, so this keeps a replay from recording itself without blanking the page. */
  silently<T>(fn: () => T): T {
    this.replaying = true;
    try { return fn(); } finally { this.replaying = false; }
  }
  undo(): Promise<Outcome> { return this.replay(this.done, this.undone, "undo"); }
  redo(): Promise<Outcome> { return this.replay(this.undone, this.done, "redo"); }

  /** Take the top of `from`, run its undo or redo, and put it on `to`; an entry whose drawing is gone is dropped; one
   *  that throws goes back where it was (the error is passed on, so it can be tried again). */
  private replay(from: Action[], to: Action[], how: "undo" | "redo"): Promise<Outcome> {
    this.queued++;
    this.changed();
    const run = this.chain.then(async (): Promise<Outcome> => {
      const a = from.pop();
      if (!a) return { did: "empty" };
      // the flag covers only the synchronous start of the replay (the tool records at the start of each of its methods;
      // 40's rememberWrite covers the calls that come after a write with `silently`), so what this viewer does while a
      // replay's write is in flight is still recorded (reviewer, 11/3)
      let r: Replayed;
      try { r = await this.silently(() => a[how]()); } catch (e) { from.push(a); throw e; }
      if (r === "done") to.push(a);
      return { did: r, label: a.label, ...(a.ids ? { ids: a.ids } : {}), ...(r === "done" && a.fade ? { fade: { id: a.fade.id, how: a.fade[how] } } : {}) };
    });
    this.chain = run.catch(() => undefined);
    return run.finally(() => { this.queued--; this.changed(); });
  }
  private changed(): void { for (const cb of this.listeners) cb(); }
}
