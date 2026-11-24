// Visiting the proposals (mobile-minimal, 2026-11-10): the selection lives in the address bar (82's `?p=`), so a
// proposal's card can be shared and Back and Forward move between proposals; an address that names one flies there
// and opens its card, and one that names a proposal no longer on the map opens the first view with one quiet line
// saying so. The dock's "Top proposals" opens the ranked list (84); a row flies there (37's flight, to 80's angle:
// along a path, facing a court's long side, from the downhill side, never from inside a building or under a deck) and
// then opens the card; the card's Previous and Next (and a swipe across it) step through the same list, and its Share
// hands the link to the phone's share sheet, or copies it.
import { Raycaster, Vector3, type Object3D } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { Structures } from "@show-the-ground/55-raise-the-structures";
import { AREA } from "@show-the-ground/12-know-the-area";
import { flightMs, motionReduced } from "@show-the-ground/37-fly-the-camera";
import { deskWindowPx, onAPhone, pointerNow } from "@show-the-ground/63-choose-the-layout";
import { FEATURES } from "@show-the-ground/12-know-the-area";
import { escapeHtml, nameThePanelWith, renderKeepingFocus, type Chrome } from "@show-the-ground/70-lay-out-the-chrome";
import { identifyTheVoter } from "@vote-on-proposals/30-identify-the-voter";
import { netVotes as netOf, type Joint, type Me } from "@vote-on-proposals/20-describe-a-submission";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { DrawTools } from "./00-draw-proposals";
import { framePose, framePoseAll, framePathNearest, shiftForInset } from "./80-frame-a-proposal";
import { PanelStack as _PanelStack, sameView, viewOfAddress, type PanelShell, type PanelView } from "./61-keep-the-panel";
import { dressRow } from "@show-the-ground/78-build-a-pane";
import { chooseSuggestions } from "./67-choose-the-suggestions";
import { holdThePick } from "./67-hold-the-pick";
import { dismissedThisSession, inputFrom, mountSuggestions } from "./68-show-the-suggestions";
import { clearUpAsAdmin } from "./85-clear-up-as-admin";
import { groupModeHtml, jointViewHtml, mineViewHtml, myVotesIn, noteWords, placedOf, togglePlan, toggleState, type MemberRow, type MyMark } from "./64-word-my-votes";
import { LINK_PARAM, findLinked, linkParam, urlWith } from "./82-link-to-a-proposal";
import { rankTopMapProposals, seatTheListSlot, stepThrough, topListHtml, topProposals, topViewHtml } from "./84-list-the-top-proposals";
import { AreasOf } from "./69-find-the-areas";

/** Said when a link names a proposal that is no longer on the map (cleared after a while). */
/** Where the link points: the area's name, else Exit 12N. */
const PLACE_NAME = AREA?.name ?? "Exit 12N";

export const GONE_WORDS = "That proposal is no longer on the map";
const GONE_MS = 10_000;

export interface Visits {
  /** Fly to a proposal (or go straight there under reduced motion) and open its card; resolves once it is open. */
  visit(id: string): Promise<void>;
  /** The top proposals' ids, in order (the list and the card's steps). */
  top(): string[];
  /** Frame one or several proposals inside the map the panel leaves (no selection, nothing opened). */
  flyTo(ids: readonly string[]): Promise<{ landed: boolean }>;
  /** The address a proposal's Share gives. */
  linkTo(id: string): string | null;
  /** How the last flight went: whether it landed or a hand stopped it, and how long it took (ms). */
  readonly lastFlight: { landed: boolean; ms: number; plannedMs: number } | null;
}

/** What Track D adds to the drawing tools (contract section 7): used when it is there, so the panel works before and after. */
interface PanelTools {
  selectIds?(ids: readonly string[]): void;
  voteJoint?(ids: readonly string[], members: readonly string[], dir: 1 | 0): Promise<void>;
  joints?(): readonly Joint[];
  takeInstead?(mineId: string, targetId: string): Promise<void>;
  downvoteNearby?(targetId: string): Promise<void>;
  dismissSuggestion?(): void;
  /** The offer on screen goes when it no longer holds (the other proposal is gone or already voted for). */
  checkSuggestion?(): void;
  outlineSuggested?(ties: readonly { id: string; tie: number }[]): void;
  linkVote?(mineId: string, targetId: string): Promise<void>;
  topMap?(): TopMapLike | null;
  me?(): Me | null;
}

/** The parts of an area (50's `Area`) the suggestions read: a part of the map with proposals in it. */
export interface AreaLike { id: string; center: readonly [number, number, number]; footprint: readonly (readonly [number, number])[]; allocatedIds: readonly string[] }

/** How often, at most, the suggestions look at the map again while the camera moves (ms). */
const SUGGEST_EVERY_MS = 350;

/** The parts of Track A's result (`TopResult`) the Top view reads. */
interface TopMapLike { selected: readonly string[]; scores: Record<string, number>; inherited: Record<string, number>; approximate: boolean; phase: number; maxPhase: number }

/** The dock's Select several: a dashed box with a plus (a box drawn round proposals, one added). */
const SELECT_SEVERAL_GLYPH = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3.2 3"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;

/** A phone's peek: the panel's height before it has been measured (px); and what a desk's window covers at the map's
 *  left, its width (63: the bar's, wider under a finger) and the 8 px beside it. */
const PEEK_PX = 150, deskPx = () => deskWindowPx(pointerNow()) + 8;

export function visitTheProposals(app: App, ground: Ground, tools: DrawTools, opts: { structures: () => Structures | null; voterId?: string }): Visits {
  const byId = (id: string) => tools.submissions().find((s) => s.id === id) ?? null;
  const onMap = (): Submission[] => { const shown = new Set(tools.visible().map((s) => s.id)); return tools.submissions().filter((s) => shown.has(s.id)); };
  const top = () => topProposals(onMap());
  const linkTo = (id: string) => { const s = byId(id); return s ? urlWith(location.href, linkParam(s, nameOf(s), tools.submissions())) : null; };
  let lastFlight: Visits["lastFlight"] = null;

  // ── what stands over the ground, for the framing: the visible buildings' roofs and the decks ──
  const ray = new Raycaster(), down = new Vector3(0, -1, 0), from = new Vector3();
  function topAt(x: number, y: number): number | null {
    const s = opts.structures();
    if (!s) return null;
    const over = (["buildings", "bridges"] as const).map((n) => s.group.getObjectByName(n)).filter((o): o is Object3D => !!o && o.visible);
    if (!over.length) return null;
    ray.set(from.set(x, 3000, -y), down);
    ray.far = 6000;
    const hit = ray.intersectObjects(over, true)[0];
    return hit ? hit.point.y : null;
  }

  /** Frame these proposals (one or several) in the map the panel leaves, by the same flight a visit takes. */
  async function flyTo(ids: readonly string[]): Promise<{ landed: boolean }> {
    const subs = ids.map(byId).filter((s): s is Submission => !!s);
    const ctx = { heightAt: (x: number, y: number) => ground.surfaceHeightAt(x, y), topAt, fromHeadingDeg: ground.rig.pose.headingDeg };
    const only = subs.length === 1 ? subs[0]! : null;
    const framed = only && only.kind === "line" ? null : only ? framePose(only, ctx) : framePoseAll(subs, ctx);
    if (!framed && !(only && only.kind === "line")) return { landed: false };
    const panel = ground.controls.panel?.panel, phone = onAPhone();
    // the window a visit opens stands at the panel's side of a desk's map (the left under Exit 12N's bar), or is a phone's sheet
    const desk = phone ? 0 : deskPx();
    const covered = panel ? { left: panel.side === "left" ? desk : 0, right: panel.side === "left" ? 0 : desk, bottom: phone ? panel.inset().bottom || PEEK_PX : 0 } : { left: 0, right: 0, bottom: 0 };
    const inset = { ...covered, viewW: window.innerWidth, viewH: window.innerHeight };
    // a path (Eric, 11/21): not framed whole; the camera keeps its zoom and heading and brings the path's point nearest the present view to the centre
    const pose = framed ? shiftForInset(framed, inset) : framePathNearest(only!, ground.rig.pose, inset);
    if (!pose) { lastFlight = { landed: true, ms: 0, plannedMs: 0 }; return { landed: true }; }
    const ms = flightMs(ground.rig.pose, pose, motionReduced());
    const t0 = performance.now();
    const landed = await ground.rig.fly(pose, ms);
    lastFlight = { landed, ms: Math.round(performance.now() - t0), plannedMs: ms };
    return { landed };
  }
  const shell = ground.controls.panel;
  // the parts of the map that hold proposals, for the suggestion to go to another part of the map when none is in view (69)
  const [west, south, east, north] = ground.region.bounds(), areasOf = new AreasOf({ minX: west, minY: south, maxX: east, maxY: north });
  if (shell && ground.controls.card) return wireThePanel({ app, ground, tools, shell, chrome: ground.controls, byId, onMap, top, linkTo, flyTo, voterId: opts.voterId, areas: () => areasOf.of(onMap()), lastFlight: () => lastFlight });

  // ── the address bar follows the selection; Back and Forward follow the address ──
  /** True while the selection changes because of the address (it is not pushed back onto it). */
  let fromAddress = false;
  const current = () => new URLSearchParams(location.search).get(LINK_PARAM);
  /** The selection the address last carried: a save's id swap (provisional to saved), a fork, or a rename of the same
   *  proposal replaces the entry rather than adding one, so Back never lands on an id that no longer exists. */
  let carried: string | null = null;
  app.on("submission-selected", (id) => {
    if (fromAddress) { carried = id; return; }
    const s = id ? byId(id) : null; // a thing that is there (`existing:…`) has no link of its own
    const value = s ? linkParam(s, nameOf(s), tools.submissions()) : null;
    const same = !!id && (id === carried || (carried !== null && !byId(carried)));
    carried = id;
    if (value === current()) return;
    if (same) history.replaceState({ p: value }, "", urlWith(location.href, value));
    else history.pushState({ p: value }, "", urlWith(location.href, value));
  });
  // a rename of the selection changes its slug: the address follows in place
  app.on("submissions", () => {
    const id = app.state.selectedSubmissionId, s = id ? byId(id) : null;
    if (!s || fromAddress) return;
    const value = linkParam(s, nameOf(s), tools.submissions());
    if (current() && value !== current()) history.replaceState({ p: value }, "", urlWith(location.href, value));
  });
  function selectQuietly(id: string | null): void {
    fromAddress = true;
    try { tools.select(id); } finally { fromAddress = false; }
  }

  /** The latest visit: an earlier one whose flight a newer one stopped selects nothing. */
  let latest = 0;
  async function visit(id: string, o: { pushed: boolean } = { pushed: true }): Promise<void> {
    const s = byId(id);
    if (!s) return;
    const mine = ++latest;
    app.setMenu(null);
    const rig = ground.rig;
    const pose = framePose(s, { heightAt: (x, y) => ground.surfaceHeightAt(x, y), topAt, fromHeadingDeg: rig.pose.headingDeg });
    const ms = flightMs(rig.pose, pose, motionReduced());
    const t0 = performance.now();
    const landed = await rig.fly(pose, ms);
    if (mine !== latest) return; // superseded (a hand stopping it still opens the card it was flying to)
    lastFlight = { landed, ms: Math.round(performance.now() - t0), plannedMs: ms };
    if (o.pushed) tools.select(id); else selectQuietly(id);
  }

  let goneTimer: ReturnType<typeof setTimeout> | null = null;
  function sayGone(): void {
    const say = () => {
      app.status(GONE_WORDS, "info");
      if (goneTimer) clearTimeout(goneTimer);
      goneTimer = setTimeout(() => { goneTimer = null; if (shownStatus === GONE_WORDS) app.clearStatus(); }, GONE_MS);
    };
    if (app.state.phase === "ready") say(); else { const off = app.on("phase", (p) => { if (p === "ready") { off(); say(); } }); }
  }
  let shownStatus = "";
  app.on("status", (st) => { shownStatus = st.text; });

  /** Do what the address says: open the proposal it names (flying there), or none. */
  async function followTheAddress(retryWhenLoaded: boolean): Promise<void> {
    const value = current();
    if (!value) { selectQuietly(null); return; }
    const s = findLinked(value, tools.submissions());
    if (!s) {
      // the API may not have answered yet (the drawings are in a memory buffer): try once more when its list arrives
      if (retryWhenLoaded && app.state.storeKind === "memory") {
        const off = app.on("submissions", () => { if (app.state.storeKind !== "api") return; off(); void followTheAddress(false); });
        return;
      }
      history.replaceState(null, "", urlWith(location.href, null));
      selectQuietly(null);
      sayGone();
      return;
    }
    // the canonical form of the link (its slug as the proposal is named now), in place
    const canonical = urlWith(location.href, linkParam(s, nameOf(s), tools.submissions()));
    if (canonical !== location.href) history.replaceState({ p: current() }, "", canonical);
    await visit(s.id, { pushed: false });
  }
  window.addEventListener("popstate", () => { void followTheAddress(false).catch((e: unknown) => app.report(e, "Opening the proposal")); });
  void followTheAddress(true).catch((e: unknown) => app.report(e, "Opening the linked proposal"));

  // ── the top proposals: the dock's button and its list ──
  const button = document.createElement("button");
  button.type = "button"; button.className = ground.controls.bar ? "tool" : "dock-button"; button.id = "top-button";
  button.textContent = "Top proposals";
  button.setAttribute("aria-haspopup", "true"); button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", "top-list");
  if (ground.controls.bar) ground.controls.bar.row("top", button); else ground.controls.dock?.start.appendChild(button);
  const box = document.getElementById("top-list") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "top-list", className: "plate popover" }));
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "top-list-title");
  box.hidden = true;
  function render(): void {
    const rows = top().map((s) => ({ id: s.id, name: nameOf(s), net: netVotes(s), color: typeColor(s.typeId) }));
    renderKeepingFocus(box, `<div class="plate-head"><h2 id="top-list-title">Top proposals</h2><button type="button" class="close" id="top-list-close" title="Close" aria-label="Close the list">×</button></div>${topListHtml(rows, app.state.selectedSubmissionId)}`);
    box.querySelector("#top-list-close")!.addEventListener("click", () => app.setMenu(null));
    box.querySelectorAll<HTMLButtonElement>(".top-row[data-id]").forEach((b) => b.addEventListener("click", () => {
      void visit(b.dataset.id!).catch((e: unknown) => app.report(e, "Opening the proposal"));
    }));
  }
  button.addEventListener("click", () => app.setMenu(app.state.menu === "top" ? null : "top"));
  app.on("menu", (menu) => {
    const open = menu === "top";
    box.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open);
    if (open) { render(); box.querySelector<HTMLElement>(".top-row")?.focus({ preventScroll: true }); }
  });
  app.on("submissions", () => { if (!box.hidden) render(); });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); app.setMenu(null); button.focus(); } });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (app.state.menu === "top" && !box.contains(t) && !button.contains(t)) app.setMenu(null);
  });

  // ── the card's Share, Previous and Next ──
  tools.setCardActions({
    share: (s) => {
      const url = linkTo(s.id);
      if (!url) return;
      const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
      if (typeof nav.share === "function") {
        nav.share({ title: `${nameOf(s)} · ${PLACE_NAME}`, text: `Vote on “${nameOf(s)}” at ${PLACE_NAME}`, url }).catch((e: unknown) => {
          if ((e as { name?: string })?.name !== "AbortError") app.report(e, "Sharing");
        });
        return;
      }
      (navigator.clipboard?.writeText(url) ?? Promise.reject(new Error("no clipboard"))).then(
        () => app.status("Link copied", "info"),
        () => app.status(`The link: ${url}`, "info"),
      );
    },
    step: (dir) => {
      const next = stepThrough(top().map((s) => s.id), app.state.selectedSubmissionId, dir);
      if (next) void visit(next).catch((e: unknown) => app.report(e, "Opening the proposal"));
    },
  });

  return { visit: (id) => visit(id), flyTo, top: () => top().map((s) => s.id), linkTo, get lastFlight() { return lastFlight; } };
}


// ── with the panel: the selection, the address and the views are one thing ──────────────────────────────
interface PanelWiring {
  app: App; ground: Ground; tools: DrawTools; shell: PanelShell; chrome: Chrome;
  byId(id: string): Submission | null; onMap(): Submission[]; top(): Submission[]; linkTo(id: string): string | null;
  flyTo(ids: readonly string[]): Promise<{ landed: boolean }>;
  voterId: string | undefined;
  areas(): readonly AreaLike[];
  lastFlight(): Visits["lastFlight"];
}

/** The selection drives the panel and the panel drives the selection back (contract section 8): one id selected is the
 *  proposal view; two or more the joint; none the top proposals on a desk (a phone closes). Every change of view is an
 *  entry of the browser's history, so ‹ ›, Back and a phone's back gesture agree. The Top, Mine and joint views are
 *  drawn here from the proposals, the joints and the top map. */
function wireThePanel(w: PanelWiring): Visits {
  const { app, ground, shell, chrome, byId, onMap, top, flyTo } = w;
  const tools = w.tools as DrawTools & PanelTools;
  const panel = shell.panel, stack = shell.stack, card = chrome.card!;
  const phone = () => onAPhone();
  const subs = () => tools.submissions();
  const myId = () => tools.me?.()?.countingId ?? w.voterId ?? identifyTheVoter().id;
  const selectIds = (ids: readonly string[]) => { if (tools.selectIds) tools.selectIds(ids); else tools.select(ids[0] ?? null); };
  const selected = (): readonly string[] => app.state.selectedIds ?? (app.state.selectedSubmissionId ? [app.state.selectedSubmissionId] : []);
  let latest = 0;

  // the address's words: a proposal's link and back
  chrome.panelLinks.linkOf = (id) => { const s = byId(id); return s ? linkParam(s, nameOf(s), subs()) : null; };
  chrome.panelLinks.idOf = (link) => findLinked(link, subs())?.id ?? null;
  // a view still stands while its proposal does (a here-today thing has its own card; a joint while two of its proposals are there): Back and Forward skip the rest
  chrome.panelLinks.exists = (v) => v.kind === "proposal" ? v.id.startsWith("thing:") || !!byId(v.id) : v.kind === "joint" ? v.ids.filter((id) => !!byId(id)).length >= 2 : true;
  const labels = new Map<string, string>();
  nameThePanelWith((id) => { const s = byId(id); return s ? nameOf(s) : labels.get(id) ?? null; });

  // ── the selection to the panel, and the panel to the selection ──
  let quiet = false;
  const selectQuietly = (ids: readonly string[]) => { quiet = true; try { selectIds(ids); } finally { quiet = false; } };
  // nothing opens a view by itself (Eric, 2026-11-22: "nothing open by default", the top proposals included): a first load is
  // the bar and the map, on a desk and on a phone; an address that names a view (?panel=top, ?p=) still opens it
  const home = (): PanelView | null => null;
  // tapping the empty map deselects, and that closes the selection's view to the bare map, as the × does (Eric, 2026-11-21)
  const leaveSelection = () => { const v = panel.current(); if (v && (v.kind === "proposal" || v.kind === "joint")) panel.dismiss(); };
  app.on("selection", (ids) => {
    if (quiet) return;
    if (ids.length === 1) { panel.open({ kind: "proposal", id: ids[0]! }); return; }
    if (ids.length >= 2) { panel.open({ kind: "joint", ids: [...ids] }, { push: panel.current()?.kind !== "joint" }); return; }
    // nothing selected: the home view, unless the card is about to say it is showing a thing that is there
    queueMicrotask(() => { if (!selected().length && !card.present()) leaveSelection(); });
  });
  card.onChange((present, key, label) => {
    // while this step clears the selection for another view (More's Mine), the card is redrawn once before the tool lets go
    // (the suggestion's dismissal renders it): that is not a new selection, and opening the proposal over the chosen view
    // would have the empty selection close the panel after it
    if (present && key && quiet) return;
    if (present && key) {
      if (label) labels.set(key, label);
      const cur = panel.current();
      // a save's id swap (provisional to saved) replaces the entry; a new selection adds one
      const swap = cur?.kind === "proposal" && cur.id !== key && !byId(cur.id) && !cur.id.startsWith("thing:");
      panel.open({ kind: "proposal", id: key }, { push: !swap });
    } else if (!present) queueMicrotask(() => { if (!selected().length && !card.present()) leaveSelection(); });
  });

  /** Whether a proposal is in view (so going back to it does not fly). */
  const inView = (s: Submission): boolean => {
    const c = s.kind === "point" ? s.coords[0]! : s.coords[Math.floor(s.coords.length / 2)]!;
    const v = new Vector3(c[0], ground.surfaceHeightAt(c[0], c[1]), -c[1]).project(ground.camera);
    const under = phone() ? 0 : (2 * deskPx()) / window.innerWidth, left = panel.side === "left";
    return v.z < 1 && Math.abs(v.y) < 0.9 && v.x > -0.9 + (left ? under : 0) && v.x < 0.9 - (left ? 0 : under);
  };
  // Mine's address (?panel=mine) keeps working: with the one bar it lands on the view of who I am, in its place in the history
  // (which of the two it is, is 80's one rule, read off the page: Account also where there is no signing in at all; an
  // address that names the other of the two lands on the right one the same way, so neither is ever an empty window)
  const youKind = (): "account" | "sign-in" => { const k = document.body.dataset.you; return k === "account" || k === "sign-in" ? k : app.state.me?.signedIn ? "account" : "sign-in"; };
  const landMine = () => {
    const k = panel.current()?.kind;
    if (k === "mine" || ((k === "account" || k === "sign-in") && !!document.body.dataset.you && k !== youKind())) panel.open({ kind: youKind() }, { push: false });
  };
  window.addEventListener("exit12n-account-drawn", () => { if (chrome.bar) landMine(); });
  panel.on((view, cause) => {
    if (view?.kind === "mine" && chrome.bar) { if (app.state.me) landMine(); else { const off = app.on("me", () => { off(); landMine(); }); } }
    else if ((view?.kind === "account" || view?.kind === "sign-in") && chrome.bar) landMine();
    const mine = ++latest;
    if (view?.kind === "top" && app.state.me?.admin && view.phase !== null) app.setMapPhase?.(view.phase);
    if (view && (view.kind === "proposal" || view.kind === "joint")) {
      if (cause !== "pop") return;
      const ids = view.kind === "proposal" ? [view.id] : view.ids;
      if (!ids.some((id) => byId(id))) return; // a thing that is there: its card is its own
      selectQuietly(ids.filter((id) => byId(id)));
      const real = ids.map(byId).filter((s): s is Submission => !!s);
      if (real.some((s) => !inView(s))) void flyTo(ids).then(() => { if (mine !== latest) return; });
      return;
    }
    if (selected().length) selectQuietly([]);
  });

  // ── start-up: the address (or the entry a reload kept) says what to show ──
  let shownText = "";
  app.on("status", (st) => { shownText = st.text; });
  const sayGone = () => {
    const say = () => { app.status(GONE_WORDS, "info"); setTimeout(() => { if (shownText === GONE_WORDS) app.clearStatus(); }, GONE_MS); };
    if (app.state.phase === "ready") say(); else { const off = app.on("phase", (p) => { if (p === "ready") { off(); say(); } }); }
  };
  const land = (view: PanelView | null) => {
    shell.begin();
    if (view && (view.kind === "proposal" || view.kind === "joint")) {
      const ids = view.kind === "proposal" ? [view.id] : view.ids;
      selectQuietly(ids.filter((id) => byId(id)));
      void flyTo(ids);
    }
    if (view?.kind === "top" && app.state.me?.admin && view.phase !== null) app.setMapPhase?.(view.phase);
  };
  const first = stack.start();
  const wantsLink = /[?&](p|j)=/.test(location.search);
  if (first) land(first);
  else if (!wantsLink) { shell.begin(); const h = home(); if (h) { stack.open(h, { push: false }); land(h); } }
  else {
    // the API may not have answered yet (the drawings are in a memory buffer): the address is read when its list arrives
    const read = (): boolean => {
      const v = viewOfAddress(location.search, chrome.panelLinks.idOf);
      if (v) { stack.open(v, { push: false }); land(v); return true; }
      return false;
    };
    const missing = () => { history.replaceState({ x12: { idx: 0, view: null } }, "", location.href.replace(/[?&](p|j)=[^&#]*/g, "").replace(/\?&/, "?").replace(/[?&]$/, "")); shell.begin(); const h = home(); if (h) { stack.open(h, { push: false }); land(h); } sayGone(); };
    shell.begin();
    if (!read()) {
      if (app.state.storeKind === "memory") { const off = app.on("submissions", () => { if (app.state.storeKind !== "api") return; off(); if (!read()) missing(); }); }
      else missing();
    }
  }
  window.addEventListener("popstate", () => stack.pop());
  // Escape does what the × does, unless something took it first (a field, a menu or list that stopped it)
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !panel.current()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    panel.dismiss();
  });

  // a rename of a proposal changes its slug and its title; the address follows in place
  app.on("submissions", () => { stack.resync(); shell.refresh(); renderViews(); });

  // ── Top proposals: a row of the hamburger with the one bar, else the dock's ──
  const button = document.createElement("button");
  button.type = "button"; button.className = chrome.bar ? "" : "dock-button"; button.id = "top-button";
  button.innerHTML = `Top<span class="top-rest"> proposals</span>`;   // "Top" alone where there is no room (90); the words are the same for a reader
  if (chrome.bar) dressRow(button, "go", { label: "Top proposals" }); // in the window's menu it is one of the panes' rows: it opens a view
  button.setAttribute("aria-label", "Top proposals");
  button.setAttribute("aria-controls", "panel-top");
  if (chrome.bar) chrome.bar.row("top", button); else chrome.dock?.start.appendChild(button);
  const paintButton = () => { const on = panel.current()?.kind === "top"; button.setAttribute("aria-pressed", String(on)); button.classList.toggle("active", on); };
  button.addEventListener("click", () => { app.setMenu(null); if (panel.current()?.kind === "top") { if (phone()) panel.open(null); } else panel.open({ kind: "top", phase: AREA ? null : app.state.mapPhase }); });

  // any other route to the list (the voice's "show me the top proposals" sets the menu "top") lands in the panel's Top view
  app.on("menu", (m) => { if (m === "top") { app.setMenu(null); panel.open({ kind: "top", phase: null }); } });

  // ── the menu: with the one bar the hamburger's rows are a view of the panel (Eric, 2026-11-20: "More is itself a side
  // panel"), an entry of its history like any other; the hamburger opens it, and pressed again is the same as its × ──
  const menuButton = chrome.bar ? document.getElementById("layers-button") : null, menuBox = chrome.bar ? document.getElementById("layers") : null;
  const paintMenu = () => {
    if (!menuButton || !menuBox) return;
    const on = panel.current()?.kind === "menu";
    menuBox.hidden = !on;
    menuButton.setAttribute("aria-expanded", String(on));
    menuButton.classList.toggle("active", on);
  };
  if (menuButton) {
    menuButton.setAttribute("aria-controls", "panel-menu");
    menuButton.addEventListener("click", () => { if (panel.current()?.kind === "menu") panel.dismiss(); else panel.open({ kind: "menu" }); });
    app.on("menu", (m) => { if (m === "layers") { app.setMenu(null); panel.open({ kind: "menu" }); } });
  }

  // Mine: what I voted for and the phase I am in, one row of More away (the dock and the bar stay as they are)
  // (with the one bar my votes are a section of the account view, which the bar's person opens: no row of the menu)
  if (!chrome.bar) chrome.addMoreRow("more-mine", "Mine: what I voted for", () => panel.open({ kind: "mine" }), 0);

  // ── "Select several" in the panel's head ──
  if (FEATURES.multiSelect) {
    const group = Object.assign(document.createElement("button"), { type: "button", id: "select-several", className: "textbtn", title: "A tap adds or removes a proposal; a drag draws a box" });
    group.setAttribute("data-select-several", "");
    group.setAttribute("aria-label", "Select several");
    group.innerHTML = `<span class="ss-glyph">${SELECT_SEVERAL_GLYPH}</span><span class="ss-label">Select several</span>`; // a phone's head has no room for the words: the glyph alone (90)
    group.setAttribute("aria-pressed", String(!!app.state.groupMode));
    group.addEventListener("click", () => toggleGroup());
    // and in the dock on a phone, where the panel starts closed and the head's button is not there to find (a desk's dock leaves it out: 90)
    // (turned on, it is the Select tool's: with Add still armed a tap would place, and "Select several" would do nothing)
    function toggleGroup(): void { const on = !app.state.groupMode; if (on && tools.mode() !== "select") tools.setMode("select"); app.setGroupMode?.(on); }
    // (with the one bar it is the pointer of the bar's second row, drawn and pressed by the drawing chrome (60) beside grab:
    // 66 holds what a press does)
    const dockGroup = chrome.bar ? null : Object.assign(document.createElement("button"), { type: "button", id: "dock-select-several", className: "dock-button icon" });
    if (dockGroup) {
      dockGroup.title = "Select several: a tap adds or removes a proposal; a drag draws a box";
      dockGroup.setAttribute("data-select-several", "");
      dockGroup.setAttribute("aria-label", "Select several");
      dockGroup.setAttribute("aria-pressed", String(!!app.state.groupMode));
      dockGroup.innerHTML = SELECT_SEVERAL_GLYPH; dockGroup.addEventListener("click", toggleGroup); chrome.dock?.start.appendChild(dockGroup);
    }
    app.on("group-mode", (on) => { group.setAttribute("aria-pressed", String(on)); dockGroup?.setAttribute("aria-pressed", String(on)); });
    // with the one bar the dotted box is nowhere on screen (Eric, 2026-11-20: "doesn't know what it does"): Select several is
    // the pointer of the bar's second row, and while it is on a line under the bar says so, with Done to leave it
    if (!chrome.bar) shell.actions.appendChild(group);
    else {
      const line = Object.assign(document.createElement("div"), { className: "plate status notice", id: "group-mode-line", hidden: true });
      line.setAttribute("role", "status");
      line.innerHTML = groupModeHtml(window.matchMedia("(pointer: coarse)").matches);
      line.querySelector("#group-mode-done")!.addEventListener("click", () => app.setGroupMode?.(false));
      chrome.bar.strip.adopt("group-mode", line);   // a notice of the strip under the bar (20/81)
      const show = (on: boolean) => { line.hidden = !on; };
      app.on("group-mode", show);
      show(!!app.state.groupMode);
    }
  }

  // ── the views drawn here: Top, Mine, the joint ──
  const topHost = Object.assign(document.createElement("div"), { id: "top-view" }), mineHost = Object.assign(document.createElement("div"), { id: "mine-content" }), jointHost = Object.assign(document.createElement("div"), { id: "joint-view" });
  shell.hosts.top.appendChild(topHost); shell.hosts.mine.prepend(mineHost); shell.hosts.joint.appendChild(jointHost); // Mine's list stands before the sign-in row, which 80 appends
  // the list of every proposal leaves the menu for the view that owns it (Eric, 2026-11-21): a section of Top proposals (55 fills the slot)
  seatTheListSlot(shell.hosts.top, chrome.viewSlots.proposals); // the menu parks the slot hidden: seating it also shows it
  const colour = (s: Submission) => typeColor(s.typeId);
  const row = (s: Submission, mark: MyMark): MemberRow => ({ id: s.id, name: nameOf(s), color: colour(s), net: netOf(s), mark, typeId: s.typeId, linked: Math.max(1, tools.topMap?.()?.inherited[s.id] ?? 0) });
  const report = (e: unknown, what: string) => app.report(e, what);

  function renderTop(): void {
    const view = panel.current();
    if (view?.kind !== "top") return;
    const map = tools.topMap?.() ?? null;
    const rows = map
      ? rankTopMapProposals(subs(), map).map((s) => ({ id: s.id, name: nameOf(s), net: map.scores[s.id] ?? netOf(s), inherited: map.inherited[s.id] ?? 0, color: colour(s), typeId: s.typeId }))
      : top().map((s) => ({ id: s.id, name: nameOf(s), net: netOf(s), inherited: 0, color: colour(s), typeId: s.typeId }));
    renderKeepingFocus(topHost, topViewHtml({ rows, current: app.state.selectedSubmissionId, phase: map?.phase ?? 0, maxPhase: map?.maxPhase ?? 0, admin: !!app.state.me?.admin, phases: FEATURES.phases, approximate: !!map?.approximate }));
    topHost.querySelectorAll<HTMLButtonElement>(".top-row[data-id]").forEach((b) => b.addEventListener("click", () => { void visit(b.dataset.id!).catch((e: unknown) => report(e, "Opening the proposal")); }));
  }

  /** With the one bar my votes are a section of the view of who I am (80 draws it, Sign in or Account, with a place
   *  for them); without it they are the Mine view of before. */
  const showsMine = (kind: string | undefined) => kind === "mine" || (!!chrome.bar && (kind === "account" || kind === "sign-in"));
  function renderMine(): void {
    if (!showsMine(panel.current()?.kind)) return;
    const place = chrome.bar ? document.getElementById("account-votes") : null;
    if (place && mineHost.parentElement !== place) place.appendChild(mineHost);
    const me = myId(), joints = tools.joints?.() ?? [];
    const direct = subs().filter((s) => s.votes.some((v) => v.voterId === me && v.dir === 1));
    const conditional = new Set<string>();
    for (const j of joints) for (const v of j.votes) if (v.voterId === me && !direct.some((s) => s.id === v.submissionId)) conditional.add(v.submissionId);
    const rows = [...direct, ...subs().filter((s) => conditional.has(s.id))].sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => row(s, myVotesIn([s.id], [s], joints, me, tools.topMap?.() ?? null).marks[s.id]!.kind === "none" && conditional.has(s.id) ? ({ kind: "conditional", jointId: "", groupSize: 2, inherited: false } as MyMark) : myVotesIn([s.id], [s], joints, me, null).marks[s.id]!));
    renderKeepingFocus(mineHost, mineViewHtml({ ...placedOf(app.state.myPhase), phases: FEATURES.phases, rows, signIn: "" }));   // the live phase, not the start-up snapshot of tools.me()
    mineHost.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => b.addEventListener("click", () => { void visit(b.dataset.open!).catch((e: unknown) => report(e, "Opening the proposal")); }));
  }

  function renderJoint(): void {
    const view = panel.current();
    if (view?.kind !== "joint") return;
    const me = myId(), joints = tools.joints?.() ?? [];
    const members = view.ids.map(byId).filter((s): s is Submission => !!s);
    const got = myVotesIn(view.ids, subs(), joints, me, tools.topMap?.() ?? null);
    const rows = members.map((s) => row(s, got.marks[s.id] ?? { kind: "none" }));
    // the joints that hold the whole selection: a linked vote in any of them is my linked vote on a member here
    const holding = joints.filter((j) => view.ids.every((id) => j.members.includes(id)));
    const stateOf = (id: string) => toggleState(me, byId(id) ?? undefined, holding);
    const allVoted = members.length > 0 && members.every((s) => stateOf(s.id).on);   // a vote of either kind counts as toggled (Eric, 2026-11-21)
    renderKeepingFocus(jointHost, jointViewHtml({ rows, note: got.note, allVoted, circle: FEATURES.conditionalMarker }));
    /** Flip the switches of `ids`: on takes back what is there, direct or linked; off casts a linked vote (counts if a partner wins), the linked ones in one write. */
    const flip = async (ids: readonly string[]): Promise<void> => {
      const plans = ids.map((id) => ({ id, steps: togglePlan(stateOf(id)) }));
      for (const p of plans) if (p.steps.includes("unvote")) await tools.voteOn(p.id, 0);
      for (const p of plans) if (p.steps.includes("unlink")) for (const j of holding.filter((x) => x.votes.some((v) => v.voterId === me && v.submissionId === p.id))) await tools.voteJoint?.(j.members, [p.id], 0);
      const link = plans.filter((p) => p.steps.includes("link")).map((p) => p.id);
      if (link.length) await tools.voteJoint?.(view.ids, link, 1);
    };
    const run = (ids: readonly string[]) => { void flip(ids).then(renderJoint, (e: unknown) => report(e, "Voting together")); };
    jointHost.querySelector("#joint-all")?.addEventListener("click", () => run(members.filter((s) => stateOf(s.id).on === allVoted).map((s) => s.id)));
    jointHost.querySelectorAll<HTMLButtonElement>("[data-cond]").forEach((b) => b.addEventListener("click", () => run([b.dataset.cond!])));
    jointHost.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => b.addEventListener("click", () => { void visit(b.dataset.open!).catch((e: unknown) => report(e, "Opening the proposal")); }));
  }
  /** Under the card's vote row, a quiet line when my vote on this proposal is conditional ("Linked to Food truck: counts if it wins"; the vote row itself says not voted); tapping it selects that group. The card re-renders whole, so
   *  the line is put back after each render. */
  const cardEl = document.getElementById("draw-card");
  let painting = false;
  const noteObserver = cardEl ? new MutationObserver(() => paintNote()) : null;
  function paintNote(): void {
    if (!cardEl || painting) return;
    painting = true;
    try {
      cardEl.querySelector("#my-note")?.remove();
      const id = app.state.selectedSubmissionId, vote = cardEl.querySelector("#cast");
      if (!id || !vote) return;
      const joints = tools.joints?.() ?? [], got = myVotesIn([id], subs(), joints, myId(), tools.topMap?.() ?? null);
      const note = got.note;
      if (note?.kind !== "conditional-in" || got.marks[id]?.kind === "direct") return;
      const group = joints.find((j) => j.id === note.jointId);
      const line = Object.assign(document.createElement("button"), { type: "button", className: "pane-hint my-note", id: "my-note", textContent: noteWords(note, (i) => { const o = byId(i); return o ? nameOf(o) : undefined; }), title: "Select the linked proposals" });
      line.addEventListener("click", () => { if (group) selectIds(group.members); });
      vote.after(line); // the view's quiet line under the vote (`pane-hint` first, so the panes' check reads it as one), in the accent as a link
    } finally { painting = false; noteObserver?.takeRecords(); }
  }
  noteObserver?.observe(cardEl!, { childList: true });
  // admin mode (85): the Admin section of the account view, its trash beside each proposal the views draw
  const admin = chrome.bar ? clearUpAsAdmin({ app, bar: chrome.bar, tools, panel, actions: shell.actions, byId, nameOf, phases: FEATURES.phases }) : null;
  function renderViews(): void { renderTop(); renderMine(); renderJoint(); paintNote(); admin?.decorate(); }
  panel.on(() => { paintButton(); paintMenu(); renderViews(); });
  window.addEventListener("exit12n-account-drawn", () => renderMine()); // 80 drew the view again: the list goes back in its place
  for (const ev of ["top-map", "show-all", "map-phase", "my-phase", "selection", "me"] as const) (app as unknown as { on(e: string, f: () => void): void }).on(ev, () => renderViews());
  paintButton(); paintMenu(); renderViews();

  // ── the suggestion, in the strip under the bar: 67 chooses from the map as it stands, 68 draws it (always, on every view,
  // with a pane open or not; its X closes it for the session) ──
  if (FEATURES.suggestInstead) {
    const dismissed = dismissedThisSession((() => { try { return window.sessionStorage; } catch { return null; } })());
    const held = holdThePick((() => { try { return window.sessionStorage; } catch { return null; } })());   // the vote suggestion's draw holds still, also through a reload
    const slot = mountSuggestions(shell.suggestions, {
      dismiss: (s, list) => {
        dismissed.add(s.id);
        // a placement's nearby offer goes with the last of its answers (the X on the offer is "keep mine")
        if ((s.kind === "downvote-nearby" || s.kind === "link-my-vote") && !list.some((x) => x !== s && !dismissed.has(x.id) && (x.kind === "downvote-nearby" || x.kind === "link-my-vote"))) keepMine();
        suggest();
      },
      failed: (e) => report(e, "Voting on a nearby proposal"),
      outline: (ties) => tools.outlineSuggested?.(ties.flatMap((t) => t.ids.map((id) => ({ id, tie: t.tie })))),
    });
    /** Keep mine: the nearby proposal's offer goes, and I am not asked to vote for that same proposal straight after. No other
     *  proposal near mine is offered in its place (Eric, 11/23: no backlog to X out). */
    const keepMine = () => { const near = app.state.suggestion; if (!near) return; dismissed.add(`vote:${near.targetId}`); tools.dismissSuggestion?.(); };
    const at = new Vector3();
    /** Where a point of the ground is on the screen, or null behind the camera. */
    const screenAt = (x: number, y: number) => {
      at.set(x, ground.surfaceHeightAt(x, y), -y).project(ground.camera);
      if (at.z < -1 || at.z > 1) return null;
      const r = ground.canvas.getBoundingClientRect();
      return { x: r.left + ((at.x + 1) / 2) * r.width, y: r.top + ((1 - at.y) / 2) * r.height };
    };
    const middle = (s: Submission) => { let x = 0, y = 0; for (const c of s.coords) { x += c[0]; y += c[1]; } const n = Math.max(1, s.coords.length); return screenAt(x / n, y / n); };
    function suggest(): void {
      tools.checkSuggestion?.();   // an offer about a proposal that is gone, or one I have voted for since, goes before the strip is chosen
      const view = panel.current();   // (the strip is under the bar on every view, with the window open or closed)
      const me = myId(), who = tools.me?.() ?? null, mine = new Set(who?.placementIds ?? []);
      const map = tools.topMap?.() ?? null, joints = tools.joints?.() ?? [];
      const linked = new Set(joints.flatMap((j) => j.votes.filter((v) => v.voterId === me).map((v) => v.submissionId)));
      const shown = onMap(), ids = new Set(shown.map((s) => s.id));
      const canvas = ground.canvas.getBoundingClientRect(), rail = document.getElementById("rail")?.getBoundingClientRect();   // what the window covers of the map (none when it is closed)
      const near = app.state.suggestion, target = near ? byId(near.targetId) : null;
      const pose = ground.rig.pose;
      const list = chooseSuggestions({
        ...inputFrom({
          proposals: shown.map((s) => ({ id: s.id, name: nameOf(s), votes: map?.scores[s.id] ?? netOf(s), at: middle(s),
            voted: mine.has(s.id) || linked.has(s.id) || (!!who && s.authorId === who.authorId) || s.votes.some((v) => v.voterId === me) })),
          areas: w.areas().map((a) => ({ id: a.id, proposalIds: a.allocatedIds.filter((id) => ids.has(id)), at: screenAt(a.center[0], a.center[1]),
            outline: a.footprint.map(([x, y]) => screenAt(x, y)), distanceM: Math.hypot(a.center[0] - pose.x, a.center[1] - pose.y) })),
          frame: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom, covered: rail && rail.width > 0 ? rail : null },
          nearby: near && target ? { mineId: near.mineId, targetId: near.targetId, targetName: nameOf(target), distanceM: near.distanceM, targetVotes: near.targetVotes } : null,
          openIds: view?.kind === "proposal" ? [view.id] : view?.kind === "joint" ? view.ids : [],
          dismissed: dismissed.list(),
        }),
        random: Math.random, heldId: held.get(),
        vote: (id, dir) => tools.voteOn(id, dir),   // + and −: the proposal's own buttons' path, the same turn rules
        open: (id) => visit(id),   // the Top list row's own path: fly there, select it (which opens its view)
        visitArea: async (id) => { const a = w.areas().find((x) => x.id === id); if (a) await flyTo(a.allocatedIds.filter((x) => ids.has(x))); },
        downvote: (id) => tools.downvoteNearby?.(id),   // my − on the proposal I placed on or near, then it is selected and its view opens
        link: (m, t) => tools.linkVote?.(m, t),
      });
      if (!near) held.set(list[0]?.kind === "vote-in-view" ? list[0].proposalIds[0] ?? null : null);   // a nearby offer's twelve seconds keep the draw as it was
      slot.show(list);
    }
    // the map as it stands changes with the camera (looked at again a few times a second while it moves), the
    // proposals and my votes, the placement's nearby proposal, who I am, and the window's view
    // (frames stop when the camera rests, so a look that came too soon is taken again once its time is up: the last
    // position is always the one looked at)
    let looked = 0, last = "", later: ReturnType<typeof setTimeout> | null = null;
    const look = (): void => {
      const now = performance.now(), wait = SUGGEST_EVERY_MS - (now - looked);
      if (wait > 0) { later ??= setTimeout(() => { later = null; look(); }, wait); return; }
      const p = ground.rig.pose, key = `${p.x.toFixed(1)}/${p.y.toFixed(1)}/${p.distance.toFixed(1)}/${p.headingDeg.toFixed(1)}/${window.innerWidth}/${window.innerHeight}`;
      if (key === last) return;
      looked = now; last = key;
      suggest();
    };
    ground.onFrame(look);
    app.on("submissions", suggest); app.on("suggestion", suggest); app.on("me", suggest); app.on("selection", suggest);
    panel.on(suggest);
    suggest();
  }

  // ── a visit: fly there, then select it (which opens its view and adds its entry) ──
  async function visit(id: string): Promise<void> {
    if (!byId(id)) return;
    const mine = ++latest;
    app.setMenu(null);
    const { landed } = await flyTo([id]);
    void landed;
    if (mine !== latest) return; // a newer visit or a step of the history took over
    selectIds([id]);
  }

  // the card's Share, and a swipe across a proposal opened from Top still steps through the list
  tools.setCardActions({
    share: (s) => {
      const url = w.linkTo(s.id);
      if (!url) return;
      const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
      if (typeof nav.share === "function") {
        nav.share({ title: `${nameOf(s)} · ${PLACE_NAME}`, text: `Vote on “${nameOf(s)}” at ${PLACE_NAME}`, url }).catch((e: unknown) => { if ((e as { name?: string })?.name !== "AbortError") report(e, "Sharing"); });
        return;
      }
      (navigator.clipboard?.writeText(url) ?? Promise.reject(new Error("no clipboard"))).then(() => app.status("Link copied", "info"), () => app.status(`The link: ${url}`, "info"));
    },
    step: (dir) => { const next = stepThrough(top().map((s) => s.id), app.state.selectedSubmissionId, dir); if (next) void visit(next).catch((e: unknown) => report(e, "Opening the proposal")); },
  });
  void escapeHtml; void sameView; void _PanelStack; void onMap;
  // the view the page opened on may be the person's other one (an address kept from before signing in: ?panel=sign-in
  // once signed in): 80 drew before this step listened, so land it now
  if (chrome.bar) landMine();
  return { visit, flyTo, top: () => top().map((s) => s.id), linkTo: w.linkTo, get lastFlight() { return w.lastFlight(); } };
}
