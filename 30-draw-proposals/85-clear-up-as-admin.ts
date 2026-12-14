// Admin mode (Eric, 2026-11-20; contract 2). For the one account the server takes for an admin (`me.admin`; the server
// refuses everyone else whatever the page shows), the account view carries an Admin section (Eric, 2026-11-21: "it's
// just my account panel if it's me"): the mode's switch (on by default, kept per browser), the turn stepper and Show
// every proposal, always there. While the mode is on: a debug panel under it (my phase, what I placed and voted for, who
// I am, the page's and the API's build, the map's phase of how many) and a trash beside every proposal (Top's rows,
// Mine's rows, the proposal's own view). The trash deletes the proposal with its votes (`store.adminDelete`), and the
// history takes an entry whose undo puts it back as it was (`store.adminRestore`) and whose redo deletes it again; the
// status line says "Deleted the bench." with Undo. Off, or not an admin: none of it is in the page.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import type { OneBar } from "@show-the-ground/71-keep-one-bar";
import { buildLine } from "@show-the-ground/13-know-the-build";
import { FINAL } from "@vote-on-proposals/16-show-only-the-top";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import type { Me, Submission, SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import type { Action, Replayed } from "./45-remember-the-actions";
import type { Panel } from "./61-keep-the-panel";
import { sectionHtml, switchRow, valueRow } from "@show-the-ground/78-build-a-pane";
import { phaseStepperRow } from "./84-list-the-top-proposals";

/** Where this browser keeps the toggle ("0" off; on when nothing is kept). */
export const ADMIN_KEY = "exit12n.admin.on";
type Kept = Pick<Storage, "getItem" | "setItem">;
export function adminKept(storage: Kept | null): boolean {
  try { return storage?.getItem(ADMIN_KEY) !== "0"; } catch { return true; }
}
export function keepAdmin(storage: Kept | null, on: boolean): void {
  try { storage?.setItem(ADMIN_KEY, on ? "1" : "0"); } catch { /* a private window: on again at the next load */ }
}
/** Whether admin mode shows: only to an admin, and only while it is on. */
export function adminShows(me: Pick<Me, "admin"> | null, on: boolean): boolean {
  return !!me?.admin && on;
}

/** The hamburger's Admin row: pressed while the mode is on. */
export function toggleHtml(on: boolean): string {
  return `<button type="button" class="tool" id="admin-toggle" aria-pressed="${on}" title="Admin mode: the debug panel, and a trash beside every proposal">Admin</button>`;
}

/** The debug panel's lines. The phase is the page's live one (it moves with each placement), the rest the API's last answer. */
export function debugLines(o: { me: Me; myPhase: number; mapPhase: number | null; maxPhase: number | null; pageBuild: string; apiBuild: string | null }): [string, string][] {
  return [
    ["Turn", String(o.myPhase)],
    ["Objects placed", String(o.me.placements)],
    ["Votes cast", String(o.me.votes)],
    ["User id", o.me.userId],
    ["Email", o.me.email ?? "none"],
    ["Page build", o.pageBuild],
    ["API build", o.apiBuild ?? "not known"],
    ["Map turn", o.mapPhase !== null && o.maxPhase !== null ? `${o.mapPhase} of ${o.maxPhase}` : "not chosen yet"],
  ];
}
export function debugHtml(lines: readonly [string, string][]): string {
  return `<dl id="admin-debug" class="admin-debug" aria-label="Debug">${lines.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>`;
}

/** What the Admin section draws: the mode, the turns and whether every proposal shows, with the debug lines. */
export interface AdminSection { on: boolean; lines: readonly [string, string][]; phases: boolean; phase: number; maxPhase: number; showAll: boolean }
/** Admin as a section of the account view (Eric, 2026-11-21: "it's just my account panel if it's me"), in the panes' one
 *  system (78): the mode's switch, the turn stepper (changes only the view) and Show every proposal, always there for
 *  the admin; while the mode is on, Debug under it, each line a value row. */
export function adminViewHtml(o: AdminSection, held: boolean = FINAL): string {
  return sectionHtml({ label: "Admin", id: "admin-mode", rows: [
    switchRow({ id: "admin-toggle", label: "Admin mode", hint: "A trash beside every proposal, and the debug lines", on: o.on, attrs: `title="Admin mode: the debug panel, and a trash beside every proposal"` }),
    o.phases ? phaseStepperRow(o) : "",
    held ? "" : switchRow({ id: "top-show-all", label: "Show every proposal", hint: "Not only the top ones", on: o.showAll, attrs: `title="Show every proposal on the map, not only the top map"` }),
  ] })
    + (o.on ? sectionHtml({ label: "Debug", id: "admin-debug", rows: o.lines.map(([k, v]) => valueRow({ key: k, valueHtml: escapeHtml(v) })) }) : "");
}

/** A bin: a lid, a body, two lines. */
const TRASH = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 5h12M7 5V3.5h4V5M4.5 5l.8 9.5h7.4l.8-9.5M7.5 7.5v5M10.5 7.5v5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
/** The trash beside a proposal (admin mode only). */
export function trashHtml(id: string, name: string): string {
  return `<button type="button" class="icon-btn admin-trash" data-id="${escapeHtml(id)}" title="Delete ${escapeHtml(name)} and its votes (admin)" aria-label="Delete ${escapeHtml(name)}">${TRASH}</button>`;
}

/** What the status line says after a delete: "Deleted the bench." (a name's leading "Add" goes; a change to what is
 *  there is named as the proposal it is). */
export function deletedWords(name: string): string {
  const n = name.trim();
  if (!n) return "Deleted the proposal.";
  if (/^(remove|move|close)\b/i.test(n)) return `Deleted the proposal to ${n.charAt(0).toLowerCase()}${n.slice(1)}.`;
  const thing = n.replace(/^add\s+((an?|the)\s+)?/i, "");
  // a capital that starts a plain word goes; an acronym stays ("BBQ pit")
  const plain = /^[A-Z][a-z]/.test(thing) ? thing.charAt(0).toLowerCase() + thing.slice(1) : thing;
  return `Deleted the ${plain}.`;
}

/** A refusal that says the drawing is not there to act on: no copy to restore (404), one with that id already (409). */
const isGone = (e: unknown): boolean => { const s = (e as { status?: number } | null)?.status; return s === 404 || s === 409; };
/** The history's entry for a delete just made: undo restores the proposal with everything the delete took, redo
 *  deletes it again; `reread` has the page read the store after each. Another refusal (not an admin any more) is passed on. */
export function deleteAction(store: Pick<SubmissionStore, "adminDelete" | "adminRestore">, sub: Pick<Submission, "id">, name: string, reread: () => Promise<void>): Action {
  const replay = async (write: () => Promise<unknown>): Promise<Replayed> => {
    try { await write(); } catch (e) { if (isGone(e)) { await reread().catch(() => {}); return "gone"; } throw e; }
    await reread();
    return "done";
  };
  return {
    label: `delete ${name}`, ids: [sub.id], fade: { id: sub.id, undo: "in", redo: "out" },
    undo: () => replay(() => store.adminRestore(sub.id)),
    redo: () => replay(() => store.adminDelete(sub.id)),
  };
}

/** What the drawing step gives admin mode (00-draw-proposals.ts): the delete, and my numbers read again. */
export interface AdminTools {
  /** Delete a proposal as an admin: the store's write, the page's re-read, and the history's entry (returned). */
  adminDelete(id: string, name: string): Promise<Action>;
  refreshMe(): Promise<Me | null>;
  history: { top(): Action | null };
}

/** How long "Deleted the bench. Undo" stays in the status line (ms). */
const UNDO_LINE_MS = 10_000;

/** Wire admin mode: the Admin section of the account view, and the trash beside every proposal.
 *  Returns `decorate`, which the panel's views call after each render (their rows are redrawn whole). */
export function clearUpAsAdmin(o: {
  app: App; bar: OneBar; tools: AdminTools; panel: Panel; actions: HTMLElement;
  byId(id: string): Submission | null; nameOf(s: Submission): string;
  /** Whether the area has turns (the caller reads the area: 35's guard lists the files that may). */
  phases: boolean;
}): { decorate(): void } {
  const { app, tools } = o;
  const storage = ((): Storage | null => { try { return window.localStorage; } catch { return null; } })();
  /** The Admin section's place in the account view (80 leaves it for the admin alone, and says when it has drawn). */
  const adminHost = () => document.getElementById("account-admin");
  let apiBuild: string | null = null, asked = false;
  const on = () => adminShows(app.state.me, app.state.adminOn);

  function renderRow(): void {
    const me = app.state.me, slot = adminHost();
    if (!slot) return;
    if (!me?.admin) { if (slot.innerHTML) slot.innerHTML = ""; return; }
    const map = app.state.topMap;
    const lines = debugLines({ me, myPhase: app.state.myPhase, mapPhase: map?.phase ?? null, maxPhase: map?.maxPhase ?? null, pageBuild: buildLine(), apiBuild });
    renderKeepingFocus(slot, adminViewHtml({ on: app.state.adminOn, lines, phases: o.phases, phase: map?.phase ?? 0, maxPhase: map?.maxPhase ?? 0, showAll: !!app.state.showAll }));
    slot.querySelector("#admin-toggle")!.addEventListener("click", () => { const next = !app.state.adminOn; keepAdmin(storage, next); app.setAdminOn(next); });
    // the turns change only the view; the server refuses an admin's data to anyone else whatever the page shows
    const step = (d: 1 | -1) => { if (!app.state.me?.admin) return; const m = app.state.topMap; app.setMapPhase(Math.max(0, Math.min(m?.maxPhase ?? 0, (m?.phase ?? 0) + d))); };
    slot.querySelector("#phase-prev")?.addEventListener("click", () => step(-1));
    slot.querySelector("#phase-next")?.addEventListener("click", () => step(1));
    slot.querySelector("#top-show-all")?.addEventListener("click", () => { if (app.state.me?.admin) app.setShowAll(!app.state.showAll); });
    // the API's build, asked once, the first time the panel shows
    if (on() && !asked) {
      asked = true;
      fetch(`${API_BASE}/health`).then((r) => r.json()).then((h: { build?: unknown }) => { apiBuild = typeof h.build === "string" && h.build ? h.build : null; renderRow(); }, () => { /* not known */ });
    }
  }

  let shownWords = "";
  app.on("status", (s) => { if (s.text !== shownWords) shownWords = ""; });
  async function trash(id: string): Promise<void> {
    const sub = o.byId(id);
    if (!sub || !on()) return;
    const name = o.nameOf(sub), words = deletedWords(name);
    const entry = await tools.adminDelete(id, name);
    // Undo is the history's own, for as long as this delete is its top
    const press = (which: string) => document.getElementById(which)?.click();
    app.status(words, "info", { label: "Undo", run: () => { if (tools.history.top() === entry) press("undo-action"); else app.status("Too late for this Undo: use Undo in the menu", "info"); } });
    shownWords = words;
    setTimeout(() => { if (shownWords === words) app.clearStatus(); }, UNDO_LINE_MS);
  }

  function decorate(): void {
    for (const b of document.querySelectorAll(".admin-trash")) b.remove();
    if (!on()) return;
    const make = (id: string): HTMLButtonElement | null => {
      const sub = o.byId(id);
      if (!sub) return null;
      const holder = document.createElement("span");
      holder.innerHTML = trashHtml(id, o.nameOf(sub));
      const b = holder.firstElementChild as HTMLButtonElement;
      b.addEventListener("click", (e) => { e.stopPropagation(); void trash(id).catch((err: unknown) => app.report(err, "Deleting the proposal")); });
      return b;
    };
    // Top's rows and Mine's rows: after the row's own button, in its line
    for (const row of document.querySelectorAll<HTMLElement>("#top-view .top-row[data-id], #mine-content .member-open[data-open]")) {
      const b = make(row.dataset.id ?? row.dataset.open ?? "");
      if (!b) continue;
      // the row's one small button (78's proposal row): beside it, in a line of the two
      let line = row.parentElement;
      if (!line?.classList.contains("pane-row-with-action")) { line = Object.assign(document.createElement("div"), { className: "pane-row-with-action" }); row.replaceWith(line); line.append(row); }
      line.append(b);
    }
    // the proposal's own view: in the panel's head
    const view = o.panel.current();
    const b = view?.kind === "proposal" ? make(view.id) : null;
    if (b) o.actions.append(b);
  }

  // my numbers follow what I do: read again shortly after the proposals change, while the panel shows
  let reading: ReturnType<typeof setTimeout> | null = null;
  const readSoon = () => {
    if (!on() || reading) return;
    reading = setTimeout(() => { reading = null; tools.refreshMe().then((me) => { if (me) app.setMe(me); }, () => { /* the next change asks again */ }); }, 600);
  };
  app.on("submissions", readSoon);
  app.on("me", (me) => {
    // admin mode starts as this browser kept it, for an admin; it is off for everyone else
    const want = !!me?.admin && adminKept(storage);
    if (want !== app.state.adminOn) { app.setAdminOn(want); return; }
    renderRow(); decorate();
  });
  app.on("admin", () => { renderRow(); decorate(); if (on()) readSoon(); });
  for (const ev of ["my-phase", "top-map", "map-phase", "show-all"] as const) app.on(ev, () => renderRow());
  // 80 draws the account view whole, now and then: the section's place is empty again each time
  window.addEventListener("exit12n-account-drawn", () => renderRow());
  if (app.state.me?.admin && adminKept(storage)) app.setAdminOn(true);
  renderRow(); decorate();
  return { decorate };
}
