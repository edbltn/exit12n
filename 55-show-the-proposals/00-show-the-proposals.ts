// Step 55: the views of the placed proposals. It holds the toolbar's Mine and Others' switches (30-filter-by-the-view's
// pair: which drawings show; a placement of mine that lands while Mine is off turns Mine back on, and says so), reads
// each drawing's strength for the drawing step (its look in this view, times its width fade: a wider drawing laid over a
// narrower one of its type paints fainter), and fills the panel's list of every proposal on the map (by net votes, each
// with an eye that hides it for this viewer through the drawing step's `viewerHidden`; ids no longer in the store are
// forgotten once its list is in) and the colour key (20-show-the-ground/74-key-the-colours). Its "Download every
// proposal" row is the GeoJSON export, and its "Export CSV" row the proposals on the map as a spreadsheet (40).
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { groupKey, groupsInUse } from "@show-the-ground/74-key-the-colours";
import { doRow, proposalRow, sectionHtml } from "@show-the-ground/78-build-a-pane";
import { rankSelectProposals } from "@draw-proposals/84-list-the-top-proposals";
import { rowPin } from "@draw-proposals/56-design-the-pins";
import { fadeTheWider } from "@find-areas/00-find-areas";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf, hasSupport, netVotes } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { FINAL } from "@vote-on-proposals/16-show-only-the-top";
import { serving } from "@vote-on-proposals/13-serve-by-persona";
import { linkParam, urlWith } from "@draw-proposals/82-link-to-a-proposal";
import { csvFileName, proposalsCsv } from "./40-export-the-csv";
import { BOTH_ON, filterThePair, keptPair, opacityOfLook, rememberPair, type Look, type Me, type ViewFilter, type ViewMode, type ViewPair } from "./30-filter-by-the-view";
import type { ViewerHidden } from "@draw-proposals/40-keep-the-drawing-state";
import type { Submission as Drawing } from "@vote-on-proposals/20-describe-a-submission";

export interface ProposalView {
  update(subs: Submission[]): Promise<void>;
  /** The toolbar's switches: Mine (my drawings and votes) and Others' (everyone else's). */
  pair(): ViewPair;
  setPair(pair: ViewPair): void;
  /** The old single choice, for the checks: "mine" is only Mine on, "others" both on. */
  mode(): ViewMode;
  setMode(mode: ViewMode): void;
  /** How the drawing step shows a drawing in the current view. */
  lookOf(s: Pick<Submission, "id" | "authorId" | "votes">): Look;
  /** How strongly the drawing step paints a drawing, in [0, 1]: its look in this view (0 hidden), times its width fade. */
  opacityOf(s: Pick<Submission, "id" | "authorId" | "votes">): number;
  /** Told whenever the looks may have changed (a new view, new drawings or votes). */
  onLooks(listener: () => void): void;
}

export interface ProposalViewOptions {
  /** The proposals this visitor's turn lets them see (R3), chosen for the top map or not; absent: every one. The list
   *  of every proposal holds these alone: a newcomer at turn 0 is shown nothing of anyone else's, there as on the map. */
  eligibleRows?: () => Submission[];
  /** Who I am, for the Mine view (without it nothing counts as mine). */
  me?: Me;
  /** Select a drawing the way a click on it does (opens its panel). */
  selectDrawing?: (id: string | null) => void;
  /** The drawings this viewer hid (the drawing step's set): greyed in the Proposals list. */
  hidden?: ViewerHidden;
  /** My drawings hidden for want of a + (the drawing step's), listed with the others so they can be shown again. */
  hiddenOfMine?: () => Submission[];
  showAgain?: (id: string) => Promise<unknown>;
  /** The page's area key, for the CSV's file name ("" for Exit 12N). */
  fileKey?: string;
  /** Put a press of the Mine or Others' switch in the drawing step's history (undo-redo, 2026-11-03): its words, undo and redo. */
  remember?: (label: string, undo: () => void, redo: () => void) => void;
}

/** A placement of mine that has just landed: the first drawing of mine in `next` with a + that `seen` did not hold (a
 *  removal, made by a vote on a thing that is there, is not a placement). */
export function landedOfMine(seen: ReadonlySet<string>, next: readonly Submission[], authorId: string): Submission | null {
  return next.find((s) => !seen.has(s.id) && s.authorId === authorId && hasSupport(s) && changeOf(s.typeId)?.action !== "remove") ?? null;
}

/** The Proposals list's order: net votes, most first; ties newest first. */
export function byVotes<T extends Pick<Drawing, "votes" | "createdAt">>(subs: readonly T[]): T[] {
  const net = (s: T) => s.votes.reduce((n, v) => n + v.dir, 0);
  return [...subs].sort((a, b) => net(b) - net(a) || b.createdAt - a.createdAt);
}

/** The eye: open (shown) or struck through (hidden for you), 16 px, in the text's colour. */
const EYE = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/></svg>`;
const EYE_SHUT = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".5"/><path d="M2 14 14 2" stroke="currentColor" stroke-width="1.3"/></svg>`;

/** A row of the Proposals list: its swatch, name, author and net votes (a button that selects it and flies there), and
 *  the eye that hides it for this viewer; a hidden one stays, greyed. Text is escaped here; both buttons have ids, so a
 *  re-render keeps the keyboard's focus on them. */
export function proposalRowHtml(o: { id: string; name: string; author: string; net: number; color: string; hidden: boolean; on: boolean }): string {
  const name = escapeHtml(o.name), net = `${o.net > 0 ? "+" : ""}${o.net}`;
  return `<div class="row proposal${o.hidden ? " hidden" : ""}${o.on ? " on" : ""}" id="proposal-row-${escapeHtml(o.id)}" data-id="${escapeHtml(o.id)}">`
    + `<button type="button" class="open" title="Select it and fly there" id="proposal-open-${escapeHtml(o.id)}"><span class="swatch" style="background:${escapeHtml(o.color)}"></span><span class="name">${name}</span><span class="by">${escapeHtml(o.author)}</span><span class="n net">${net}</span></button>`
    + `<button type="button" class="icon eye" aria-pressed="${o.hidden}" aria-label="${o.hidden ? "Show" : "Hide"} ${name} for you" title="${o.hidden ? "Hidden for you: show it again" : "Hide it for you"}" id="proposal-eye-${escapeHtml(o.id)}">${o.hidden ? EYE_SHUT : EYE}</button></div>`;
}
/** The list's head: how many, how many hidden, and Show all while any is. */
export function proposalsHeadHtml(count: number, hidden: number): string {
  return `<div class="proposals-head"><span class="muted">${count} on the map${hidden ? ` · ${hidden} hidden` : ""}</span>${hidden ? `<button type="button" class="textbtn" id="show-all-proposals">Show all</button>` : ""}</div>`;
}

/** The same list in the panes' one system (Eric, 2026-11-21: "the proposal list out of the menu and into the view that
 *  owns it"): one section of Top proposals, "All proposals" with their number, each a proposal row (its swatch, its
 *  name, by whom, its count) whose one small button is the eye that hides it for this viewer; a hidden one stays,
 *  dimmed; while any is hidden one more row brings them back. With nothing to list the section is not drawn. */
export function proposalsPaneHtml(rows: readonly { id: string; name: string; author: string; net: number; color: string; hidden: boolean; on: boolean; typeId?: string }[]): string {
  if (!rows.length) return "";
  const hidden = rows.filter((r) => r.hidden).length;
  return sectionHtml({ label: `${FINAL ? "On this map" : "All proposals"} · ${rows.length}`, id: "all-proposals", rows: [
    ...rows.map((o) => proposalRow({ id: `proposal-open-${o.id}`, cls: `proposal-open${o.hidden ? " hidden-for-me" : ""}`, attrs: `data-id="${escapeHtml(o.id)}" title="Select it and fly there"`,
      color: o.color, pinHtml: o.typeId ? rowPin(o.typeId) : undefined, name: o.name, by: o.author, count: `${o.net > 0 ? "+" : o.net < 0 ? "−" : ""}${Math.abs(o.net)}`, current: o.on,
      actionHtml: `<button type="button" class="icon-btn eye" id="proposal-eye-${escapeHtml(o.id)}" data-id="${escapeHtml(o.id)}" aria-pressed="${o.hidden}" aria-label="${o.hidden ? "Show" : "Hide"} ${escapeHtml(o.name)} for you" title="${o.hidden ? "Hidden for you: show it again" : "Hide it for you"}">${o.hidden ? EYE_SHUT : EYE}</button>` })),
    hidden ? doRow({ id: "show-all-proposals", label: `Show the ${hidden} hidden` }) : "",
  ] });
}

/** Said while both switches are off. */
const NOTHING_SHOWN = "Nothing shown: turn Mine or Others' on";

export function showTheProposals(app: App, ground: Ground, opts: ProposalViewOptions = {}): ProposalView {
  // "Download every proposal": the GeoJSON of them all, with their votes in lon/lat
  const exportRow = ground.controls.addMoreRow("more-export", ground.controls.panel ? "Download every proposal: GeoJSON, with its votes" : "Export every proposal (GeoJSON)", () => {
    const a = document.createElement("a");
    a.href = `${API_BASE}/export.geojson`; a.download = "exit12n-drawings.geojson"; a.click();
  }, 6);
  exportRow.title = "Every proposal with its votes, lon/lat, for QGIS";
  // "Export CSV": the proposals this viewer sees on the map now (their turn's, the eye's switches and the ones they hid
  // taken into account), one row each, made here and downloaded
  const csvRow = ground.controls.addMoreRow("more-csv", "Export CSV", () => {
    const may = opts.eligibleRows ? new Set(opts.eligibleRows().map((s) => s.id)) : null;
    const rows = rankSelectProposals(listed.filter((s) => (!may || may.has(s.id)) && !opts.hidden?.has(s.id) && filter.lookOf(s) === "full"));
    const csv = proposalsCsv(rows, {
      toLatLon: (x, y) => ground.grid.local.toLatLon(x, y),
      personaOf: (typeId) => serving.personaOf(typeId)?.name ?? null,
      typeLabel: (typeId) => TYPES_BY_ID.get(typeId)?.label ?? typeId,
      // the page's own address with only the proposal on it (not this visitor's menu or tip)
      linkOf: (s) => urlWith(location.origin + location.pathname, linkParam(s, nameOf(s), listed)),
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = csvFileName(opts.fileKey ?? "");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    app.status(`Exported ${rows.length} proposal${rows.length === 1 ? "" : "s"}`, "info");
  }, 7);
  csvRow.title = "The proposals you see on the map, one row each: type, persona, place, votes, author, link";

  /** Every drawing on the map, the hidden ones too (the Proposals list's rows). */
  let listed: Submission[] = [];
  /** The drawings on the map that this viewer did not hide: what the width fade is found over. */
  let shown: Submission[] = [];
  let fadeStale = true;
  /** The width fade over every drawing on the map, for the drawing step's paint. */
  let widthFade = new Map<string, number>();
  let pair: ViewPair = keptPair();
  let filter: ViewFilter = filterThePair(pair, opts.me ?? null);
  /** Whether the hidden ids were pruned against the store's list; the ids of the last list (null before the first). */
  let pruned = false, seenIds: Set<string> | null = null;
  const lookListeners: (() => void)[] = [];
  let pending: ReturnType<typeof setTimeout> | null = null;
  /** The status line's text now (to clear "Nothing shown" only while it is what shows). */
  let statusText = "";
  app.on("status", (st) => { statusText = st.text; });
  const changed = () => { for (const l of lookListeners) l(); };
  const view: ProposalView = { update,
    pair: () => ({ ...pair }),
    setPair(p) {
      if (p.mine === pair.mine && p.others === pair.others) return;
      const wasNone = !pair.mine && !pair.others;
      pair = { mine: p.mine, others: p.others }; rememberPair(pair); setSwitches(pair);
      filter = filterThePair(pair, opts.me ?? null);
      if (!pair.mine && !pair.others) app.status(NOTHING_SHOWN, "info");
      else if (wasNone && statusText === NOTHING_SHOWN) app.clearStatus();
      changed();
    },
    mode: () => (pair.mine && !pair.others ? "mine" : "others"),
    setMode(m) { view.setPair(m === "mine" ? { mine: true, others: false } : BOTH_ON); },
    lookOf: (s) => (s.id === app.state.selectedSubmissionId ? "full" : filter.lookOf(s)),
    opacityOf: (s) => (s.id === app.state.selectedSubmissionId ? 1 : opacityOfLook(filter.lookOf(s)) * (widthFade.get(s.id) ?? 1)),
    onLooks: (l) => { lookListeners.push(l); } };
  // The toolbar's switches (mirrored at the View window's head): my drawings and votes, everyone else's.
  // each press is one entry in this viewer's history (Undo puts the pair back)
  const setSwitches = ground.controls.addViewSwitches(pair, (p) => {
    const was = view.pair();
    view.setPair(p);
    const label = p.mine !== was.mine ? `turn Mine ${p.mine ? "on" : "off"}` : `turn Others' ${p.others ? "on" : "off"}`;
    if (p.mine !== was.mine || p.others !== was.others) opts.remember?.(label, () => view.setPair(was), () => view.setPair(p));
  });
  if (!pair.mine && !pair.others) app.status(NOTHING_SHOWN, "info");

  // every caller of a debounced update hears when the width fade that covers it is found
  let waiting: (() => void)[] = [];
  function update(next: Submission[]): Promise<void> {
    // the store's list is in (the API's, not the buffer kept while it did not answer): forget hidden ids it no longer holds
    if (!pruned && opts.hidden && app.state.storeKind === "api") { pruned = true; opts.hidden.keepOnly(next.map((s) => s.id)); }
    // a placement of mine lands while Mine is off: Mine comes back on, so it does not vanish when let go
    const mine = seenIds && opts.me && !pair.mine ? landedOfMine(seenIds, next, opts.me.authorId) : null;
    seenIds = new Set(next.map((s) => s.id));
    if (mine) { view.setPair({ ...pair, mine: true }); app.status(`Mine switched on to show your new ${nameOf(mine)}`, "info"); }
    listed = next.filter(hasSupport);
    // a drawing this viewer hid is out of the width fade's input
    shown = opts.hidden ? listed.filter((s) => !opts.hidden!.has(s.id)) : listed;
    renderProposals();
    renderKey(next);
    fadeStale = true;
    if (pending) clearTimeout(pending);
    return new Promise((resolve) => {
      waiting.push(resolve);
      pending = setTimeout(() => { const done = waiting; waiting = []; fadeTheDrawings(); done.forEach((r) => r()); }, 150);
    });
  }
  function fadeTheDrawings() {
    if (fadeStale) { widthFade = fadeTheWider(shown); fadeStale = false; }
    changed();
  }

  // ── the View window's Proposals list: every drawing on the map by net votes, each hideable for this viewer ──
  const listSlot = ground.controls.viewSlots.proposals, keySlot = ground.controls.viewSlots.key;
  /** A row was clicked: when the drawing's panel closes, the View window opens again where it was. */
  let fromView: { id: string; scroll: number } | null = null;
  const authorOf = (s: Submission) => (opts.me && s.authorId === opts.me.authorId ? "you" : s.authorName?.trim() || "someone");
  function renderProposals() {
    const hidden = opts.hidden;
    const mineHidden = new Set((opts.hiddenOfMine?.() ?? []).map((s) => s.id));
    const have = new Set(listed.map((s) => s.id));
    const may = opts.eligibleRows ? new Set(opts.eligibleRows().map((s) => s.id)) : null;
    const every = [...(may ? listed.filter((s) => may.has(s.id)) : listed), ...(opts.hiddenOfMine?.() ?? []).filter((s) => !have.has(s.id)) as typeof listed];
    // in the window, the list every proposal can be picked from is in Select's order (84: votes for minus votes against, then as placed)
    const rows = ground.controls.panel ? rankSelectProposals(every) : byVotes(every);
    const nHidden = rows.filter((s) => hidden?.has(s.id) || mineHidden.has(s.id)).length;
    const toggleEye = (id: string) => { if (mineHidden.has(id)) { void opts.showAgain?.(id); return; } if (!hidden) return; if (hidden.has(id)) hidden.show(id); else hidden.hide(id); };
    // where the chrome keeps the one panel, the list is a section of Top proposals (86 stands the slot there), in the panes' system
    if (ground.controls.panel) {
      renderKeepingFocus(listSlot, proposalsPaneHtml(rows.map((s) => ({ id: s.id, typeId: s.typeId, name: nameOf(s), author: authorOf(s), net: netVotes(s), color: typeColor(s.typeId), hidden: !!hidden?.has(s.id) || mineHidden.has(s.id), on: s.id === app.state.selectedSubmissionId }))));
      listSlot.querySelectorAll<HTMLElement>(".proposal-open[data-id]").forEach((r) => r.addEventListener("click", () => openProposal(r.dataset.id!)));
      listSlot.querySelectorAll<HTMLElement>(".eye[data-id]").forEach((b) => b.addEventListener("click", () => toggleEye(b.dataset.id!)));
      listSlot.querySelector("#show-all-proposals")?.addEventListener("click", () => hidden?.showAll());
      return;
    }
    renderKeepingFocus(listSlot, proposalsHeadHtml(rows.length, nHidden)
      + (rows.length ? `<div class="rows list">${rows.map((s) => proposalRowHtml({ id: s.id, name: nameOf(s), author: authorOf(s), net: netVotes(s), color: typeColor(s.typeId),
        hidden: !!hidden?.has(s.id) || mineHidden.has(s.id), on: s.id === app.state.selectedSubmissionId })).join("")}</div>` : `<p class="empty">Nothing on the map yet.</p>`));
    listSlot.querySelectorAll<HTMLElement>(".row.proposal[data-id]").forEach((r) => {
      const id = r.dataset.id!;
      r.querySelector(".open")!.addEventListener("click", () => openProposal(id));
      r.querySelector(".eye")!.addEventListener("click", () => { if (mineHidden.has(id)) { void opts.showAgain?.(id); return; } if (!hidden) return; if (hidden.has(id)) hidden.show(id); else hidden.hide(id); });
    });
    listSlot.querySelector("#show-all-proposals")?.addEventListener("click", () => hidden?.showAll());
  }
  /** A Proposals row: select the drawing (the View window closes, as for any selection) and fly to it. */
  function openProposal(id: string) {
    const s = listed.find((x) => x.id === id);
    if (!s) return;
    // (in the panel the list is in Top proposals and the way back is the history's: nothing is reopened)
    fromView = ground.controls.panel ? null : { id, scroll: listSlot.closest<HTMLElement>(".popover")?.scrollTop ?? 0 };
    opts.selectDrawing?.(id);
    let w = Infinity, so = Infinity, e = -Infinity, n = -Infinity;
    for (const [x, y] of s.coords) { w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y); }
    const extent = Math.max(e - w, n - so) + s.widthM;
    ground.rig.goTo({ x: (w + e) / 2, y: (so + n) / 2, headingDeg: ground.rig.target.headingDeg, distance: Math.min(600, Math.max(70, 2.4 * extent)) }, true);
  }
  // Closing the drawing's panel opens the View window again, its scroll kept; another selection lets it go.
  app.on("submission-selected", (id) => {
    if (!fromView) return;
    if (id) { if (id !== fromView.id) fromView = null; return; }
    const { scroll } = fromView;
    fromView = null;
    // a tick later: Escape deselects and then closes every menu in the same handler
    setTimeout(() => {
      if (app.state.selectedSubmissionId || app.state.menu) return;
      app.setMenu("layers");
      requestAnimationFrame(() => { const box = listSlot.closest<HTMLElement>(".popover"); if (box) box.scrollTop = scroll; });
    }, 0);
  });
  app.on("submission-selected", () => renderProposals());
  /** The colour key under Colours: the families on the map (74), rebuilt with the drawings. */
  function renderKey(next: readonly Submission[]) {
    keySlot.replaceChildren(groupKey(groupsInUse(next)));
  }
  renderProposals();
  app.on("submissions", (next) => { void update([...next]); });
  return view;
}
