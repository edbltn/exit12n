// Undo and Redo (Eric, 2026-11-03): two small buttons in the lower-left corner, stacked over the scale in the same
// gutter, on the zoom cluster's plate. Each says in its title what it will undo or redo ("Undo: vote for Bench",
// "Redo: move Bench") and is disabled while there is nothing to. They run this viewer's history (45, kept by the
// tool), as Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z (or Y) do on the map (00's keyboard, by 60's undoKeyOf); the status line
// says what was undone, or that the drawing it acted on is gone.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { DrawingTool } from "./40-keep-the-drawing-state";
import { GONE, type Outcome } from "./45-remember-the-actions";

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
/** The two buttons' markup (the ids are the checks' and the CSS's). */
export function undoButtonsHtml(): string {
  return `<button type="button" id="undo-action" aria-keyshortcuts="Control+Z Meta+Z"><span aria-hidden="true">↶</span> Undo</button>`
    + `<button type="button" id="redo-action" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"><span aria-hidden="true">↷</span> Redo</button>`;
}

export class UndoButtons {
  private readonly plate = Object.assign(document.createElement("div"), { className: "undo-redo", id: "undo-redo" });
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;

  constructor(private readonly app: App, private readonly tool: DrawingTool, private readonly act: (p: Promise<unknown>, what: string) => void) {
    this.plate.setAttribute("role", "group");
    this.plate.setAttribute("aria-label", "Undo and redo");
    this.plate.innerHTML = undoButtonsHtml();
    this.undoButton = this.plate.querySelector<HTMLButtonElement>("#undo-action")!;
    this.redoButton = this.plate.querySelector<HTMLButtonElement>("#redo-action")!;
    // a click leaves the focus on the map, so the keys (Cmd/Ctrl+Z, R, Escape) go on working there
    for (const b of [this.undoButton, this.redoButton]) b.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") e.preventDefault(); });
    this.undoButton.addEventListener("click", () => this.run("undo"));
    this.redoButton.addEventListener("click", () => this.run("redo"));
    (document.getElementById("zoom")?.parentElement ?? document.body).appendChild(this.plate);
    this.followTheScale();
    tool.history.onChange(() => this.render());
    this.render();
  }

  /** Undo or redo the next action, saying what happened in the status line. */
  run(how: "undo" | "redo"): void {
    const h = this.tool.history;
    if (how === "undo" ? !h.canUndo() : !h.canRedo()) { this.app.status(`Nothing to ${how}`, "info"); return; }
    this.act((how === "undo" ? h.undo() : h.redo()).then((out) => this.app.status(undoneWords(how, out), "info")), how === "undo" ? "Undoing" : "Redoing");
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

  /** Stand on the scale (72), however tall its figure grows up close: its height is kept in `--scale-height`. */
  private followTheScale(): void {
    const observer = new ResizeObserver((entries) => {
      for (const e of entries) this.plate.style.setProperty("--scale-height", `${Math.ceil((e.target as HTMLElement).offsetHeight)}px`);
    });
    let tries = 0;
    const watch = () => {
      const scale = document.getElementById("scale");
      if (scale) observer.observe(scale);
      else if (tries++ < 40) setTimeout(watch, 250);
    };
    watch();
  }
}
