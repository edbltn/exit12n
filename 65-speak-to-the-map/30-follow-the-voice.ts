// What happens after a line is heard, without the DOM: the line is shown, decided, and either done at once (a move, a
// list, a layer) or said back with one tap to confirm (a vote, a new proposal). Nothing is ever written from speech
// alone, and a line the endpoint is not sure of is said to be not understood and does nothing.
// Each line is also looked up in the area's voice index (POST /api/decide/place) at the same time: a place it names
// (the bench by the 96th Street steps) is where the camera goes, or where a new proposal said with it is put.
import { listTheActions, placesFor, sayBack, writes, type LayerSwitch, type VoiceAction } from "./10-list-the-actions";
import type { Decided, FoundPlace, Spot } from "./20-ask-for-a-decision";
import type { DecideChoice } from "./10-list-the-actions";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Input, Turn } from "./35-record-each-turn";

/** What the map does for voice; 05-start-the-app.ts fills it from the steps. */
export interface VoiceActions {
  submissions(): readonly Submission[];
  /** The proposal whose card is open, for a vote. */
  openProposal(): { id: string; name: string } | null;
  goToProposal(id: string): void;
  goToPlace(view: string): void;
  openTop(): void;
  firstView(): void;
  /** Vote on the proposal `id` (the one that was open when the vote was said back). */
  vote(dir: 1 | -1, id: string): Promise<void>;
  setLayer(layer: Exclude<LayerSwitch, "both">, on: boolean): void | Promise<void>;
  /** Arm the type and put it down at `at` (local metres), else the middle of the view, as the Add menu and a tap would. */
  startAdding(typeId: string, at?: [number, number]): Promise<void>;
  /** Fly the camera to a point (local metres) at a distance, keeping its heading. Without it, places are not looked up. */
  goToSpot?(x: number, y: number, distance: number): void;
  /** Where the camera looks now (local metres), to tell apart places that share a name. */
  focus?(): [number, number];
  /** The area's named views, or null for Exit 12N (whose views are the places of 10's PLACES). */
  areaViews?: readonly string[] | null;
}

/** Words that ask for something new; without one, a type's name that is also a place's ("the skate park") is the place. */
export const ADDING = /\b(add|put|new|build|place|plant|install|want|need|more|another|could use|should have|wish)\b/i;

/** How far the camera stands from what it flies to: a place's tile, a street, a band of five streets. */
export const SPOT_DISTANCE = { place: 140, street: 320, band: 700 } as const;
/** A place found below this confidence is not flown to. */
export const MIN_PLACE_CONFIDENCE = 0.3;

type Target = { spot: Spot; at: [number, number]; distance: number };

function targetOf(f: FoundPlace): Target | null {
  if (f.confidence < MIN_PLACE_CONFIDENCE) return null;
  if (f.status === "place" && f.place) return { spot: f.place, at: f.place.centre ?? [f.place.x, f.place.y], distance: SPOT_DISTANCE.place };
  if (f.status === "partial" && f.node) return { spot: f.node, at: [f.node.x, f.node.y], distance: f.node.kind === "band" ? SPOT_DISTANCE.band : SPOT_DISTANCE.street };
  return null;
}

export type VoiceState = "idle" | "listening" | "thinking" | "said" | "confirm";
export interface VoiceView { state: VoiceState; heard: string; line: string }

/** Below this the endpoint's answer is treated as not understood (its local guesses without a model sit at 0.5 and under). */
export const MIN_ACT_CONFIDENCE = 0.3;
/** A confirmation not tapped in this long goes away and nothing is written. */
export const CONFIRM_MS = 10_000;

export type Outcome =
  | { did: "done" | "asked"; action: VoiceAction; by: Decided["by"]; place?: string }
  | { did: "not-understood" | "needs-open"; action: VoiceAction | null; by: Decided["by"] };

export class VoiceFlow {
  private pending: VoiceAction | null = null;
  private pendingAt: [number, number] | undefined = undefined;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  /** The record of the turn that is waiting for its tap (35): the tap, the cancel or the lapse settles it. */
  private pendingTurn: Turn | null = null;
  /** Each line heard takes the next number; an answer that comes back after a newer line was heard is dropped. */
  private latest = 0;
  view: VoiceView = { state: "idle", heard: "", line: "" };

  constructor(private readonly deps: {
    actions: VoiceActions;
    decide(question: string, choices: readonly DecideChoice[]): Promise<Decided>;
    /** The place the words describe, in the area's voice index; `walk` false: the free local steps only. Absent, no
     *  place is looked up. */
    findPlace?(question: string, near: [number, number] | null, walk: boolean): Promise<FoundPlace>;
    show(v: VoiceView): void;
    /** The voice log (35): a record for each line heard. Absent, nothing is recorded. */
    turns?: { begin(input: Input): Turn };
  }) {}

  private set(v: Partial<VoiceView>): void {
    this.view = { ...this.view, ...v };
    this.deps.show(this.view);
  }

  listening(interim = ""): void {
    this.cancel(false);
    this.set({ state: "listening", heard: interim, line: interim ? `“${interim}”` : "Listening…" });
  }

  /** Recognition ended with nothing or with an error: one quiet line. */
  failed(line: string): void {
    this.set({ state: "said", heard: "", line });
  }

  idle(): void {
    this.cancel(false);
    this.set({ state: "idle", heard: "", line: "" });
  }

  /** Decide a line and act on it. `turn` is its record when the microphone began one (40); a line handed in without
   *  one (the check's, the debug handle's) gets its own. */
  async heard(text: string, turn: Turn | null = this.deps.turns?.begin("injected") ?? null): Promise<Outcome> {
    const said = text.trim();
    if (turn && !turn.record.heard) turn.final(said);
    const got = await this.decideAndAct(said, turn);
    const o = got.outcome;
    const asked = o.did === "asked";
    if (asked) this.pendingTurn = turn;
    // a line a newer one overtook did nothing and showed nothing of its own
    void turn?.end({ did: got.superseded ? "superseded" : o.did, action: got.recorded ?? o.action, line: got.superseded ? "" : this.view.line, at: got.at ?? null });
    return o;
  }

  private async decideAndAct(said: string, turn: Turn | null): Promise<{ outcome: Outcome; at?: [number, number]; superseded?: boolean; recorded?: VoiceAction }> {
    const mine = ++this.latest;
    this.cancel(false);
    this.set({ state: "thinking", heard: said, line: `“${said}”` });
    const acts = this.deps.actions;
    const list = listTheActions(acts.submissions(), placesFor(acts.areaViews ?? null));
    // the place's free local steps alongside the action; the model's walk only afterwards, and only when a place is wanted
    // (nothing else understood, a move, or a new proposal), so a vote or a layer never waits for it or spends on it
    const near = acts.focus?.() ?? null;
    const find = acts.goToSpot ? this.deps.findPlace : undefined;
    const timed = async <T>(p: Promise<T>): Promise<[T, number]> => { const t = performance.now(); const v = await p; return [v, performance.now() - t]; };
    const [[d, decideMs], looked] = await Promise.all([timed(this.deps.decide(said, list.choices)), find ? timed(find(said, near, false)) : Promise.resolve(null)]);
    const quick = looked ? looked[0] : null;
    turn?.decided(d, decideMs);
    if (looked) turn?.placed(looked[0], looked[1], false);
    if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true }; // a newer line was heard meanwhile
    let action = d.action ? list.actionOf(d.action) ?? null : null;
    if (action && d.confidence < MIN_ACT_CONFIDENCE) action = null;
    // "the skate park" names the one already there, not a new one: a new proposal needs a word for adding
    if (action?.kind === "add" && quick?.how === "named" && !ADDING.test(said)) action = null;
    let found = quick;
    const wantsPlace = !action || action.kind === "add" || ((action.kind === "go-place" || action.kind === "go-proposal") && d.by !== "local");
    if (find && found?.status === "none" && wantsPlace) {
      const [walked, walkMs] = await timed(find(said, near, true));
      found = walked;
      turn?.placed(walked, walkMs, true);
      if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true };
    }
    const target = found ? targetOf(found) : null;
    if (target && (!action || placeWins(action, d, found!))) {
      acts.goToSpot!(target.at[0], target.at[1], target.distance);
      this.set({ state: "said", line: `Going to ${target.spot.label}` });
      return { outcome: { did: "done", action: { kind: "go-place", view: target.spot.id, name: target.spot.label }, by: found!.by, place: target.spot.id }, at: target.at };
    }
    if (action?.kind === "add" && target && found?.status === "place") { // a new proposal goes on one place, never an area's middle
      // a new proposal at a named place: show the place first, then wait for the tap
      acts.goToSpot!(target.at[0], target.at[1], target.distance);
      this.pending = action;
      this.pendingAt = target.at;
      this.pendingTimer = setTimeout(() => this.cancel(true, "lapsed"), CONFIRM_MS);
      this.set({ state: "confirm", line: `Put a new ${action.name} at ${target.spot.label}?` });
      return { outcome: { did: "asked", action, by: d.by, place: target.spot.id }, at: target.at };
    }
    if (!action) {
      this.set({ state: "said", line: `“${said}”: not sure what to do with that` });
      return { outcome: { did: "not-understood", action: null, by: d.by } };
    }
    const open = this.deps.actions.openProposal();
    if (action.kind === "vote" && !open) {
      this.set({ state: "said", line: sayBack(action, null) });
      return { outcome: { did: "needs-open", action, by: d.by } };
    }
    if (writes(action)) {
      this.pending = action.kind === "vote" ? { ...action, id: open!.id } : action; // the vote stays with the proposal it named
      this.pendingTimer = setTimeout(() => this.cancel(true, "lapsed"), CONFIRM_MS);
      this.set({ state: "confirm", line: sayBack(action, open?.name ?? null) });
      // the record names the proposal the vote is on; a new proposal "here" has no place in it (the middle of the view
      // may be where the visitor stands, and the log keeps no position)
      return { outcome: { did: "asked", action, by: d.by }, recorded: this.pending };
    }
    await this.run(action);
    this.set({ state: "said", line: sayBack(action, null) });
    return { outcome: { did: "done", action, by: d.by } };
  }

  /** The one tap that lets a vote or a new proposal through. */
  async confirm(): Promise<boolean> {
    const a = this.pending;
    const at = this.pendingAt;
    const turn = this.pendingTurn;
    if (!a) return false;
    this.cancel(false, null);
    try {
      if (a.kind === "add" && at) await this.deps.actions.startAdding(a.typeId, at);
      else await this.run(a);
    } catch (e) {
      console.warn("Voice", e);
      this.set({ state: "said", line: a.kind === "vote" ? "The vote did not go through" : "It could not be placed here" });
      void turn?.confirm("failed", this.view.line);
      return false;
    }
    this.set({ state: "said", line: a.kind === "vote" ? "Voted" : "Placed: adjust it on the map" });
    void turn?.confirm("confirmed", this.view.line);
    return true;
  }

  /** Drop what waits for a tap. `how` is what its record says became of it (null: the caller says, as confirm does). */
  cancel(show = true, how: "cancelled" | "lapsed" | null = "cancelled"): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    const had = this.pending;
    const turn = this.pendingTurn;
    this.pending = null;
    this.pendingAt = undefined;
    this.pendingTurn = null;
    if (had && how) void turn?.confirm(how);
    if (show && had) this.set({ state: "idle", heard: "", line: "" });
  }

  private async run(a: VoiceAction): Promise<void> {
    const act = this.deps.actions;
    switch (a.kind) {
      case "go-proposal": act.goToProposal(a.id); return;
      case "go-place": act.goToPlace(a.view); return;
      case "top": act.openTop(); return;
      case "first-view": act.firstView(); return;
      case "vote": if (a.id) await act.vote(a.dir, a.id); return;
      case "add": await act.startAdding(a.typeId); return;
      case "layer":
        if (a.layer !== "buildings") await act.setLayer("trees", a.on);
        if (a.layer !== "trees") await act.setLayer("buildings", a.on);
        return;
    }
  }
}

/** Whether a found place goes before the action decided for the same words: a move to a named view or a proposal the
 *  words did not name outright (the model's pick) gives way to a whole place found;
 *  a vote, a list, a layer or a new proposal never does (a new proposal is put at the place instead). */
function placeWins(action: VoiceAction, d: Decided, found: FoundPlace): boolean {
  // a view the words named stands, unless they named a place outright ("north end of the ramp" is not "the ramp")
  if (action.kind === "go-place") return found.status === "place" && (d.by !== "local" || found.how === "named");
  // a proposal's name is a type ("bench"); a place named outright is one spot ("the bench by the 96th Street steps")
  if (action.kind === "go-proposal") return found.status === "place" && (found.how === "named" || (found.by === "local" && d.by !== "local"));
  return false;
}
