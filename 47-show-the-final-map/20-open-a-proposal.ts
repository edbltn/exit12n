// The card of a proposal on the final map: what it is, its votes for and against, and two buttons, For and Against.
// Pressing the one already pressed takes the vote back. Nothing else: no edit, no copy, no note field, no share.
import { nameOf, TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf, type Submission } from "@vote-on-proposals/20-describe-a-submission";

export interface CardDeps {
  /** My vote on it now (the counting id's), -1, 0 or 1. */
  myVote(s: Submission): -1 | 0 | 1;
  /** Whether it is on the final map now (a vote can take it off). */
  shown(id: string): boolean;
  /** Whether this browser's counting id is known (GET /me answered): without it a vote could not be shown or taken back. */
  canVote(): boolean;
  vote(id: string, dir: -1 | 0 | 1): Promise<void>;
  /** The card closed (the selection goes). */
  onClose(): void;
}

/** The words for what a drawing is, under its name: "Path · Bike lane", "Removal · Road". */
export function kindLine(s: Pick<Submission, "kind" | "typeId" | "label">): string {
  const ch = changeOf(s.typeId);
  if (ch) return `${ch.action === "remove" ? "Removal" : "Move"} · ${ch.kind}`;
  const type = TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId.replace(/-/g, " ");
  const what = s.kind === "line" ? "Path" : "Place";
  return s.label?.trim() && s.label.trim() !== type ? `${what} · ${type}` : what;
}

/** "3 for · 1 against". */
export function voteLine(s: Pick<Submission, "votes">): string {
  const yes = s.votes.filter((v) => v.dir === 1).length, no = s.votes.filter((v) => v.dir === -1).length;
  return `${yes} for · ${no} against`;
}

/** What a press on For (1) or Against (-1) sends: that vote, or 0 (taken back) when it is the vote already cast. */
export function nextVote(mine: -1 | 0 | 1, pressed: -1 | 1): -1 | 0 | 1 {
  return mine === pressed ? 0 : pressed;
}

export class FinalCard {
  readonly el: HTMLElement;
  private sub: Submission | null = null;
  private busy = false;
  private error = "";

  constructor(host: HTMLElement, private readonly deps: CardDeps) {
    this.el = document.createElement("section");
    this.el.id = "final-card";
    this.el.className = "plate final-card";
    this.el.hidden = true;
    this.el.setAttribute("aria-live", "polite");
    host.appendChild(this.el);
    this.el.addEventListener("click", (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
      if (!b || !this.sub) return;
      if (b.dataset.act === "close") { this.close(); return; }
      const pressed = b.dataset.act === "for" ? 1 : -1;
      void this.cast(nextVote(this.deps.myVote(this.sub), pressed));
    });
    // the map's own gestures never start on the card
    this.el.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    this.el.addEventListener("wheel", (ev) => ev.stopPropagation(), { passive: true });
  }

  /** The proposal open now, or null. */
  openId(): string | null { return this.sub?.id ?? null; }

  open(s: Submission): void { this.sub = s; this.error = ""; this.el.hidden = false; this.render(); }

  /** The drawing changed (a vote, a poll): show it as it is now; gone from the store, the card closes. */
  update(s: Submission | null): void {
    if (!this.sub) return;
    if (!s) { this.close(); return; }
    this.sub = s;
    this.render();
  }

  close(): void {
    if (!this.sub) return;
    this.sub = null;
    this.el.hidden = true;
    this.deps.onClose();
  }

  private async cast(dir: -1 | 0 | 1): Promise<void> {
    if (!this.sub || this.busy) return;
    this.busy = true; this.error = ""; this.render();
    try { await this.deps.vote(this.sub.id, dir); }
    catch (e) { this.error = `The vote did not go through (${e instanceof Error ? e.message : String(e)}). Try again.`; }
    finally { this.busy = false; this.render(); }
  }

  private render(): void {
    const s = this.sub;
    if (!s) return;
    const mine = this.deps.myVote(s);
    const note = s.note?.trim();
    const on = this.deps.shown(s.id);
    this.el.innerHTML = "";
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      this.el.appendChild(e);
      return e;
    };
    const close = add("button", "final-close", "×");
    close.type = "button"; close.dataset.act = "close"; close.setAttribute("aria-label", "Close");
    add("h2", "final-title", nameOf(s));
    add("p", "final-kind", kindLine(s));
    if (note) add("p", "final-note", note);
    add("p", "final-votes", voteLine(s));
    const row = add("div", "final-buttons");
    for (const [act, label, dir] of [["for", "For", 1], ["against", "Against", -1]] as const) {
      const b = document.createElement("button");
      b.type = "button"; b.dataset.act = act; b.className = `final-vote final-${act}`;
      b.textContent = label;
      b.setAttribute("aria-pressed", String(mine === dir));
      b.disabled = this.busy || !this.deps.canVote();
      row.appendChild(b);
    }
    add("p", "final-state", this.error || (!this.deps.canVote() ? "Voting is off: the votes API did not say who this browser is. Reload the page to try again." : this.busy ? "Sending your vote…" : on ? (mine ? "Your vote counts on the final map. Press it again to take it back." : "On the final map.") : "Not on the final map now: another proposal for this ground has more votes."));
  }
}
