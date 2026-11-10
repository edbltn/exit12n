// What happens after a line is heard, without the DOM: the line is shown, decided, and either done at once (a move, a
// list, a layer) or said back with one tap to confirm (a vote, a new proposal). Nothing is ever written from speech
// alone, and a line the endpoint is not sure of is said to be not understood and does nothing.
import { listTheActions, sayBack, writes, type LayerSwitch, type VoiceAction } from "./10-list-the-actions";
import type { Decided } from "./20-ask-for-a-decision";
import type { DecideChoice } from "./10-list-the-actions";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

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
  /** Arm the type and put it down at the middle of the view, as the Add menu and a tap would. */
  startAdding(typeId: string): Promise<void>;
}

export type VoiceState = "idle" | "listening" | "thinking" | "said" | "confirm";
export interface VoiceView { state: VoiceState; heard: string; line: string }

/** Below this the endpoint's answer is treated as not understood (its local guesses without a model sit at 0.5 and under). */
export const MIN_ACT_CONFIDENCE = 0.3;
/** A confirmation not tapped in this long goes away and nothing is written. */
export const CONFIRM_MS = 10_000;

export type Outcome =
  | { did: "done" | "asked"; action: VoiceAction; by: Decided["by"] }
  | { did: "not-understood" | "needs-open"; action: VoiceAction | null; by: Decided["by"] };

export class VoiceFlow {
  private pending: VoiceAction | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  /** Each line heard takes the next number; an answer that comes back after a newer line was heard is dropped. */
  private latest = 0;
  view: VoiceView = { state: "idle", heard: "", line: "" };

  constructor(private readonly deps: {
    actions: VoiceActions;
    decide(question: string, choices: readonly DecideChoice[]): Promise<Decided>;
    show(v: VoiceView): void;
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

  async heard(text: string): Promise<Outcome> {
    const said = text.trim();
    const mine = ++this.latest;
    this.cancel(false);
    this.set({ state: "thinking", heard: said, line: `“${said}”` });
    const list = listTheActions(this.deps.actions.submissions());
    const d = await this.deps.decide(said, list.choices);
    if (mine !== this.latest) return { did: "not-understood", action: null, by: d.by }; // a newer line was heard meanwhile
    const action = d.action ? list.actionOf(d.action) ?? null : null;
    if (!action || d.confidence < MIN_ACT_CONFIDENCE) {
      this.set({ state: "said", line: `“${said}”: not sure what to do with that` });
      return { did: "not-understood", action: null, by: d.by };
    }
    const open = this.deps.actions.openProposal();
    if (action.kind === "vote" && !open) {
      this.set({ state: "said", line: sayBack(action, null) });
      return { did: "needs-open", action, by: d.by };
    }
    if (writes(action)) {
      this.pending = action.kind === "vote" ? { ...action, id: open!.id } : action; // the vote stays with the proposal it named
      this.pendingTimer = setTimeout(() => this.cancel(), CONFIRM_MS);
      this.set({ state: "confirm", line: sayBack(action, open?.name ?? null) });
      return { did: "asked", action, by: d.by };
    }
    await this.run(action);
    this.set({ state: "said", line: sayBack(action, null) });
    return { did: "done", action, by: d.by };
  }

  /** The one tap that lets a vote or a new proposal through. */
  async confirm(): Promise<boolean> {
    const a = this.pending;
    if (!a) return false;
    this.cancel(false);
    try {
      await this.run(a);
    } catch (e) {
      console.warn("Voice", e);
      this.set({ state: "said", line: a.kind === "vote" ? "The vote did not go through" : "It could not be placed here" });
      return false;
    }
    this.set({ state: "said", line: a.kind === "vote" ? "Voted" : "Placed: adjust it on the map" });
    return true;
  }

  cancel(show = true): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    const had = this.pending;
    this.pending = null;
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
