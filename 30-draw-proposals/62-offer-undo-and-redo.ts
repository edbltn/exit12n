// Undo and Redo (Eric, 2026-11-03): two 32 px icon buttons, ↶ and ↷, in the toolbar right after Select and before Mine
// (since 2026-11-04, "Put undo and redo in the top menu"; 20/70 makes the slot, `#tool-history`; under 480 px they go
// with the switches on the toolbar's second row). Each says in its title what it will undo or redo ("Undo: vote for Bench",
// "Redo: move Bench") and is disabled while there is nothing to. They run this viewer's history (45, kept by the
// tool), as Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z (or Y) do on the map (00's keyboard, by 60's undoKeyOf); the status line
// says what was undone, or that the drawing it acted on is gone. The change is applied at the press; then the camera
// flies to where it happened and a placement fades out (or in, on a redo): the tool's `playOutcome` does both, and
// under reduced motion neither (the status line is then the whole answer). A touch on the map stops the flight; the
// change stays applied.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { DrawingTool } from "./40-keep-the-drawing-state";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";
import { GONE, type Outcome } from "./45-remember-the-actions";
import { PANE_ICONS } from "@show-the-ground/78-build-a-pane";

/** A button's title: what it will undo or redo, or that there is nothing to. */
export function undoTitle(how: "Undo" | "Redo", label: string | null): string {
  return label ? `${how}: ${label}` : `Nothing to ${how.toLowerCase()}`;
}
/** What the status line says after an undo or a redo. */
export function undoneWords(how: "undo" | "redo", out: Outcome): string {
  if (out.did === "empty") return `Nothing to ${how}`;
  if (out.did === "gone") return GONE;
  return `${how === "undo" ? "Undone" : "Redone"}: ${out.label}`;
}
/** What the status line says when the API refused an undo or a redo: in words about what the visitor did, not the request
 *  and its status. It is left on the stack, so the same press can be tried again where trying again can help. */
export function refusedWords(how: "undo" | "redo", e: HttpError): string {
  if (e.status === 404) return how === "undo" ? GONE : "Nothing to redo: that proposal is gone";
  if (e.status === 409 || e.status === 403) return `That ${how} is no longer possible: the proposal was changed somewhere else.`;
  return `The ${how} did not go through. Please try again.`;
}
/** The two buttons' markup: toolbar icon buttons named by their labels (their titles say more once rendered); the ids
 *  are the checks' and the CSS's. `words` (the one bar): each carries its word too, shown when the bar has handed the
 *  pair to the hamburger, where a row is read, not guessed from an arrow. */
export function undoButtonsHtml(words = false): string {
  const word = (w: string) => (words ? `<span class="word">${w}</span>` : "");
  return `<button type="button" class="tool icon" id="undo-action" aria-keyshortcuts="Control+Z Meta+Z" aria-label="Undo"><span class="glyph" aria-hidden="true">${PANE_ICONS.undo}</span>${word("Undo")}</button>`
    + `<button type="button" class="tool icon" id="redo-action" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" aria-label="Redo"><span class="glyph" aria-hidden="true">${PANE_ICONS.redo}</span>${word("Redo")}</button>`;
}

export class UndoButtons {
  private readonly plate: HTMLElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;

  /** `slot`: the toolbar's (20/70's `history`, found by its id when not given). `words`: with the one bar, each button
   *  carries its word for when it is a row of the hamburger. */
  constructor(private readonly app: App, private readonly tool: DrawingTool, private readonly act: (p: Promise<unknown>, what: string) => void,
    slot: HTMLElement | null = document.getElementById("tool-history"), words = false) {
    this.plate = slot ?? document.getElementById("toolbar")?.appendChild(document.createElement("span")) ?? document.body.appendChild(document.createElement("span"));
    this.plate.setAttribute("role", "group");
    this.plate.setAttribute("aria-label", "Undo and redo");
    this.plate.innerHTML = undoButtonsHtml(words);
    this.undoButton = this.plate.querySelector<HTMLButtonElement>("#undo-action")!;
    this.redoButton = this.plate.querySelector<HTMLButtonElement>("#redo-action")!;
    // a click leaves the focus on the map, so the keys (Cmd/Ctrl+Z, Escape) go on working there
    for (const b of [this.undoButton, this.redoButton]) b.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") e.preventDefault(); });
    this.undoButton.addEventListener("click", () => this.run("undo"));
    this.redoButton.addEventListener("click", () => this.run("redo"));
    tool.history.onChange(() => this.render());
    this.render();
  }

  /** Undo or redo the next action, saying what happened in the status line. */
  run(how: "undo" | "redo"): void {
    const h = this.tool.history;
    if (how === "undo" ? !h.canUndo() : !h.canRedo()) { this.app.status(`Nothing to ${how}`, "info"); return; }
    this.act((how === "undo" ? h.undo() : h.redo()).then((out) => { this.app.status(undoneWords(how, out), "info"); return this.tool.playOutcome(out); },
      (e: unknown) => { if (e instanceof HttpError) { this.app.status(refusedWords(how, e), "error"); return undefined; } throw e; }), how === "undo" ? "Undoing" : "Redoing");
  }

  private render(): void {
    const h = this.tool.history;
    this.undoButton.disabled = !h.canUndo();
    this.redoButton.disabled = !h.canRedo();
    this.undoButton.title = undoTitle("Undo", h.undoLabel());
    this.redoButton.title = undoTitle("Redo", h.redoLabel());
    this.undoButton.setAttribute("aria-label", this.undoButton.title);
    this.redoButton.setAttribute("aria-label", this.redoButton.title);
  }
}
