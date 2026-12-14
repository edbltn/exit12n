// Vote mode (Eric, 2026-11-23: "Add 'Vote mode' to the hamburger menu, leading to the final view. The current final view
// is legacy code: redo it as the final turn, showing all proposals so people can vote on everything. In the View menu,
// add a 'Top proposals only' option alongside the existing 'others' / all option").
//
// The final view is no second app: it is the map at the final turn. A visitor's turn lets them see their own proposals
// and other people's placed in the turns before it; the final turn (45/25, the judge's own number) is past every
// placement and every vote, so there every proposal is seen and every vote counts, whoever looks. Vote mode is one
// boolean of the app's state: while it is on the map shows that turn instead of mine, and nothing new is made (the
// drawing tool refuses it: 40's `votesOnly`), because a turn exists so that a placement is made without seeing the
// later ones. Voting, voting together, taking a + back and shaping one's own proposal stay as they are.
//
// "Top proposals only" is What shows' fifth switch, the app's `showAll` turned round: on, the map is the top map (the
// default at my own turn, as before); off, every proposal the turn lets me see. Entering Vote mode turns it off (every
// proposal shows), leaving turns it back on. At the final turn with it on the map is exactly step 45's set (what the
// static page at /final/ showed); at my own turn my own proposals stay, as before.
//
// Entered and left by the hamburger's "Vote mode" row, left too by the line under the bar, and opened by the page's
// address with `?mode=vote`, which the address carries while the mode is on. Pure and tested: the turn shown, the
// filter the drawing tool takes, the address, the words. Every area has it (Eric, 11/24: Riverside has the same menus and
// behaviour as Exit 12N). An area without turns (none today: Riverside has them since 11/24) has every proposal at its final turn already; there Top
// proposals only starts off, so its map shows every proposal as before, and on it shows the judge's set at the final turn.
// The area's features come from the page's start (05), so this interface file does not read the area (00-set-up/35).
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import { switchRow } from "@show-the-ground/78-build-a-pane";
import type { TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import { hasSupport, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { FINAL } from "@vote-on-proposals/16-show-only-the-top";
import { VOTES_ONLY, type Mode, type TopFilter } from "./40-keep-the-drawing-state";

// ── the turn and the filter (30/00's recomputeTopMap asks both) ─────────────────────────────────────
/** The turn the map shows: the final turn in Vote mode; else the one an admin browses; else my own. */
export function turnShown(o: { voteMode: boolean; turnBased?: boolean; admin: boolean; mapPhase: number | null; myPhase: number; finalTurn: number }): number {
  if (o.voteMode || o.turnBased === false) return o.finalTurn;
  return o.admin ? o.mapPhase ?? o.myPhase : o.myPhase;
}

/** What decides the filter: the mode, whether an admin looks and browses a turn, and "Top proposals only" off (`showAll`). */
export interface Showing { voteMode: boolean; admin: boolean; browsing: boolean; showAll: boolean }

/** The filter the drawing tool takes for the top map chosen at the turn shown.
 *  Top proposals only: the chosen (and, at my own turn, my own); in Vote mode and for an admin browsing a turn the
 *  chosen and nothing else, so the map is one set with no two colliding.
 *  Every proposal: all that the turn lets me see, chosen or not (at the final turn, all there are); for an admin no
 *  filter at all, whatever the turn, as before. */
export function filterShown<S extends { id: string; phase?: number | null }>(top: Pick<TopResult, "selected" | "phase">, o: Showing, subs: readonly S[], mine: (s: S) => boolean): TopFilter | null {
  if (!o.showAll) return { selected: new Set(top.selected), phase: top.phase, onlyChosen: o.browsing || o.voteMode };
  if (o.admin) return null;
  return { selected: new Set(subs.filter((s) => mine(s) || (s.phase ?? 0) < top.phase).map((s) => s.id)), phase: top.phase, onlyChosen: false };
}

// ── the address ─────────────────────────────────────────────────────────────────────────────────
export const MODE_PARAM = "mode";
export const VOTE = "vote";
/** Whether an address asks for Vote mode. */
export function voteModeIn(search: string): boolean { return new URLSearchParams(search).get(MODE_PARAM) === VOTE; }
/** Whether this page opens in it: asked for, on any area. */
export function voteModeOf(search: string, _features: { topMap: boolean }): boolean { return voteModeIn(search); }
/** Whether Top proposals only is on at first (and after leaving Vote mode): where the area has turns; off where it has none. */
export function topOnlyAtFirst(features: { topMap: boolean }): boolean { return features.topMap; }
/** The address with Vote mode on or off, everything else kept (a proposal's `?p=`, the camera's `?view=`), on whatever
 *  path the app is served. */
export function addressIn(href: string, on: boolean): string {
  const u = new URL(href);
  if (on) u.searchParams.set(MODE_PARAM, VOTE); else u.searchParams.delete(MODE_PARAM);
  return u.toString();
}

// ── the words ───────────────────────────────────────────────────────────────────────────────────
/** What the drawing tool says when something new is asked for in Vote mode (40's words). */
export { VOTES_ONLY };
/** The line under the bar: how many proposals show (`all`: those someone is for; `top`: the top map's). */
export function voteLineWords(o: { all: number; top: number; topOnly: boolean }): string {
  if (!o.all) return "Vote mode: nothing is proposed yet";
  if (o.topOnly) return `Vote mode: the top ${o.top} of ${o.all} proposals`;
  return o.all === 1 ? "Vote mode: the 1 proposal" : `Vote mode: all ${o.all} proposals`;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function voteLineHtml(words: string): string {
  return `<span id="vote-mode-words">${esc(words)}</span> <button type="button" class="textbtn" id="vote-mode-leave" aria-label="Leave vote mode">Leave</button>`;
}
/** What shows' fifth row, after Others' proposals and Mine. On the final map (40/16) it stands on and cannot be pressed. */
export function topOnlyRowHtml(on: boolean, held: boolean = FINAL): string {
  if (held) return switchRow({ id: "view-top-only", cls: "switch", label: "Top proposals only", hint: "Always on here: the most voted that fit together", on: true, attrs: `disabled title="The final map shows only the top proposals"` });
  return switchRow({ id: "view-top-only", cls: "switch", label: "Top proposals only", hint: "The most voted that fit together", on, attrs: `title="Show only the top proposals: the most voted that fit together"` });
}

// ── the glue ────────────────────────────────────────────────────────────────────────────────────
export interface VoteMode {
  on(): boolean;
  enter(): void;
  leave(): void;
  /** This page's address in Vote mode (what /final/ can point at). */
  link(): string;
}

/** The hamburger's row, What shows' switch, the line under the bar and the address, on every area; `features` is the area's
 *  (05 passes them). */
export function voteOnEverything(app: App, ground: Pick<Ground, "controls">, tools: { mode(): Mode; setMode(m: Mode): void; submissions(): readonly Submission[] }, features: { topMap: boolean }): VoteMode {
  app.setShowAll(!topOnlyAtFirst(features));
  const chrome = ground.controls;
  const on = () => app.state.voteMode;
  const enter = () => {
    if (on()) return;
    if (tools.mode() !== "select") tools.setMode("select");   // an armed Add is dropped: nothing new is made here
    app.setShowAll(true);                                     // every proposal shows; What shows' switch narrows it to the top
    app.setVoteMode(true);
  };
  const leave = () => {
    if (!on()) return;
    app.setVoteMode(false);
    app.setShowAll(!topOnlyAtFirst(features));
  };

  // the hamburger's row: a switch, under Add a proposal and Top proposals (68); pressed, the menu closes onto the map
  const row = chrome.addMoreRow("menu-vote", FINAL ? "Vote mode: The top proposals, to vote on" : "Vote mode: Every proposal, to vote on", () => {
    if (on()) leave(); else enter();
    if (chrome.panel?.panel.current()?.kind === "menu") chrome.panel.panel.dismiss();
  }, 0, "switch");

  // What shows' switch, in the group of Others' proposals and Mine (67's plate; 55 has drawn those two)
  const group = document.querySelector<HTMLElement>("#eye-plate .view-switches") ?? document.querySelector<HTMLElement>(".view-switches");
  group?.insertAdjacentHTML("beforeend", topOnlyRowHtml(!app.state.showAll));
  const topOnly = group?.querySelector<HTMLElement>("#view-top-only") ?? null;
  topOnly?.addEventListener("click", () => app.setShowAll(!app.state.showAll));

  // the line under the bar while the mode is on (20/81's strip), with the way out
  const line = Object.assign(document.createElement("div"), { className: "plate status notice", id: "vote-mode-line", hidden: true });
  line.setAttribute("role", "status");
  line.innerHTML = voteLineHtml("");
  line.querySelector("#vote-mode-leave")!.addEventListener("click", leave);
  if (chrome.bar) chrome.bar.strip.adopt("vote-mode", line); else (document.getElementById("chrome") ?? document.body).appendChild(line);

  const paint = () => {
    const is = on();
    row.setAttribute("aria-pressed", String(is));
    if (is) document.body.dataset.voteMode = "on"; else delete document.body.dataset.voteMode;
    topOnly?.setAttribute("aria-pressed", String(!app.state.showAll));
    const words = is ? voteLineWords({ all: tools.submissions().filter(hasSupport).length, top: app.state.topMap?.selected.length ?? 0, topOnly: !app.state.showAll }) : "";
    const span = line.querySelector<HTMLElement>("#vote-mode-words")!;
    if (span.textContent !== words) span.textContent = words;
    if (line.hidden === is) line.hidden = !is;
  };
  /** The address follows the mode, in place: the panel's history entries (61) stay as they are. */
  const address = () => {
    const want = addressIn(location.href, on());
    if (want !== location.href) history.replaceState(history.state, "", want);
  };
  app.on("vote-mode", () => { paint(); address(); });
  for (const ev of ["show-all", "top-map", "submissions"] as const) app.on(ev, paint);
  window.addEventListener("popstate", () => queueMicrotask(address));   // an entry from before the mode changed: the mode holds
  // nothing new is made: the Add menu does not open, whoever asks (its button, the menu's row, a tap on the ground), and says why
  app.on("menu", (m) => {
    if (m !== "presets" || !on()) return;
    queueMicrotask(() => { if (app.state.menu === "presets" && on()) { app.setMenu(null); app.status(VOTES_ONLY, "info", { label: "Leave", run: leave }); } });
  });
  // an admin who steps to another turn has left the final one
  app.on("map-phase", (n) => { if (n !== null) leave(); });

  if (voteModeOf(location.search, features)) enter();
  paint();
  return { on, enter, leave, link: () => addressIn(location.href, true) };
}
