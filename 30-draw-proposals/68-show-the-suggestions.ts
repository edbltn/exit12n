// Show the suggestion (Eric, 2026-11-21: "tool tips suggesting actions ... dismissable which say 'move to XYZ' by default,
// or 'Vote on XYZ' with '+/-' as options if there's a proposal available in your phase", "directly below the menu always"):
// gather what the chooser (67) asks for from the map as it stands (which proposals can be seen, the areas and which of
// those are in view, the nearby proposal a placement found, what I closed), and draw the one it chooses in the strip under
// the bar (81): its words, its + and − (or its one button), and the X that closes it for the session. Pure but for
// `mountSuggestions`, the strip's listeners.
import { PANE_ICONS, voteHtml } from "@show-the-ground/78-build-a-pane";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { countWords } from "./84-list-the-top-proposals";
import { TIE_COLOURS, type Suggestion } from "./66-word-a-suggestion";
import type { SuggestionInput } from "./67-choose-the-suggestions";

interface Point { x: number; y: number }
interface Box { left: number; top: number; right: number; bottom: number }
/** The map's frame on the screen (px), and the part of it the window stands over (none: closed). */
export interface Frame extends Box { covered?: Box | null }

const within = (p: Point, b: Box) => p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
/** Whether a point of the screen can be seen: inside the map's frame and not under the window. Null is a point behind
 *  the camera. */
export function seenAt(p: Point | null, f: Frame): boolean {
  return !!p && within(p, f) && !(f.covered && within(p, f.covered));
}

/** An area's name in a sentence ("See proposals in an area 240 m away"): how far it is, to the ten metres. */
export function areaName(distanceM: number): string {
  return distanceM >= 1000 ? `an area ${(distanceM / 1000).toFixed(1)} km away` : `an area ${Math.max(10, Math.round(distanceM / 10) * 10)} m away`;
}

/** The map as it stands, for the chooser. */
export interface MapFacts {
  /** Every proposal the map shows, with its displayed count, whether my vote is on it, and where its middle is on the
   *  screen (null: behind the camera). */
  proposals: readonly { id: string; name: string; votes: number; voted: boolean; at: Point | null }[];
  /** The areas of the map that hold proposals (69): the proposals each holds, where its middle and its outline are on the screen, and how far its
   *  middle is from the middle of the view (m). */
  areas: readonly { id: string; proposalIds: readonly string[]; at: Point | null; outline: readonly (Point | null)[]; distanceM: number }[];
  frame: Frame;
  nearby: SuggestionInput["nearby"];
  /** The proposal open in the window, or the several selected: their votes are the view's own, so none of them is
   *  the one suggested. */
  openIds: readonly string[];
  dismissed: readonly string[];
}
/** What the chooser asks for, without its callbacks: only the proposals that can be seen; the areas that hold a
 *  proposal, and which of them reach into view. While a placement's nearby proposal is offered (its twelve seconds),
 *  its answers stand alone: the proposal in view is then that same one, and a third way to back it says
 *  nothing new. */
export function inputFrom(f: MapFacts): Pick<SuggestionInput, "visible" | "areas" | "currentAreaIds" | "nearby" | "dismissedIds"> {
  const dismissedIds = [...f.dismissed, ...f.openIds.map((id) => `vote:${id}`)];
  if (f.nearby || f.dismissed.includes(QUIET)) return { visible: [], areas: [], currentAreaIds: [], nearby: f.nearby, dismissedIds };
  const areas = f.areas.filter((a) => a.proposalIds.length);
  return {
    visible: f.proposals.filter((p) => seenAt(p.at, f.frame)).map((p) => ({ id: p.id, name: p.name, votes: p.votes, alreadyVoted: p.voted })),
    areas: areas.map((a) => ({ id: a.id, name: areaName(a.distanceM), proposalIds: a.proposalIds, distanceM: a.distanceM })),
    currentAreaIds: areas.filter((a) => seenAt(a.at, f.frame) || a.outline.some((p) => seenAt(p, f.frame))).map((a) => a.id),
    nearby: null,
    dismissedIds,
  };
}

/** Each kind's control, the same wherever it stands (the checks' `#suggest-link`). A vote has two, + and −. */
const CONTROL: Record<Suggestion["kind"], string> = { "vote-in-view": "suggest-plus", "go-elsewhere": "suggest-go", "link-my-vote": "suggest-link" };
export const isNearby = (s: Suggestion) => s.kind === "link-my-vote";

/** What the strip shows of what the chooser gave: its first, and only that, a placement's nearby offer included (Eric, 12/2:
 *  "only one suggestion modal at a time; when a new suggestion appears, auto-dismiss the previous one"; this replaces the
 *  offer's two boxes of 11/21). */
export function shownOf(list: readonly Suggestion[]): Suggestion[] {
  const [first] = list;
  return first ? [first] : [];
}

/** One box of the strip. The first keeps the ids the checks know; a second box has `-2` on the ids that would repeat. */
function boxHtml(s: Suggestion, i: number, all: readonly Suggestion[]): string {
  const name = escapeHtml(s.name), at = i === 0 ? "" : `-${i + 1}`, near = isNearby(s);
  const live = near ? ` role="status" aria-live="polite"` : "";
  const buttons = s.kind === "vote-in-view"
    ? voteHtml({
      id: "suggest-vote", label: `Vote on ${s.name}`,
      down: { id: "suggest-minus", attrs: `data-suggest="${i}" data-dir="down"`, title: `Vote − on ${name}`, aria: `Vote − on ${name}` },
      up: { id: "suggest-plus", attrs: `data-suggest="${i}" data-dir="up"`, title: `Vote + on ${name}`, aria: `Vote + on ${name}` },
      ...(s.votes === undefined ? {} : { count: { id: "suggest-count", text: countWords(s.votes) } }),
    })
    : `<button type="button" class="btn primary" id="${CONTROL[s.kind]}" data-suggest="${i}">${escapeHtml(s.kind === "go-elsewhere" ? "Go" : s.actionLabel)}</button>`;
  const down = s.downvote ? `<button type="button" class="btn" id="suggest-downvote" data-suggest="${i}" title="Your − goes on that proposal and it opens; yours stays as it is">Downvote it</button>` : "";
  const open = s.kind === "vote-in-view" && s.open
    ? `<button type="button" class="btn open-proposal" id="suggest-open" data-suggest="${i}" title="Open ${name}" aria-label="Open ${name}">${PANE_ICONS.open}</button>` : "";
  const closeTitle = near ? "Keep mine" : "Not now";
  const closeWords = near ? "Keep mine: leave the nearby proposal as it is" : "Not now: no more suggestions this visit";
  return `<div class="strip-suggest${all.length > 1 ? " pair" : ""}" id="suggestions${at}" style="--tie:${TIE_COLOURS[Math.min(i, TIE_COLOURS.length - 1)]}">`
    + `<div class="strip-head"><h3 class="pane-label strip-label" id="suggest-label${at}">Suggestion</h3>`
    + `<button type="button" class="icon-btn pane-close" id="suggest-close${at}" data-suggest="${i}" title="${closeTitle}" aria-label="${closeWords}">${PANE_ICONS.close}</button></div>`
    + `<span class="pane-lead strip-words" id="suggest-words${at}"${live}>${escapeHtml(s.title)}</span>`
    + `<span class="strip-actions">${buttons}${down}${open}</span>`
    + (near ? `<p class="pane-hint strip-why">${escapeHtml(s.body)}</p>` : "")
    + `</div>`;
}

/** The strip's suggestion (or the two boxes of a nearby offer, see `shownOf`). A vote reads "Vote on Tree" with + and −; a move
 *  "Move to a hotspot 120 m away" with one button, Go; a nearby offer's boxes keep their words and say what happens on a quiet
 *  second line (a placement's are announced to a screen reader as they come; the one that follows the camera is not, or every
 *  pan would speak). Each has its X. */
export function suggestionsHtml(list: readonly Suggestion[]): string {
  const boxes = shownOf(list);
  return boxes.map((s, i) => boxHtml(s, i, boxes)).join("");
}

/** What the strip says: it is drawn again only when this changes (the camera moves many times a second). */
export function listKey(list: readonly Suggestion[]): string {
  return list.map((s) => `${s.id}\u0001${s.title}\u0001${s.body}\u0001${s.actionLabel}`).join("\u0002");
}

/** What a press on one of the strip's controls does, for the suggestion shown (the first, or the box `index` of a nearby offer): the + or the move, or the −
 *  (a vote's other option, the same vote path the other way). Null where there is nothing to do. */
export function actionOf(list: readonly Suggestion[], control: string, index = 0): (() => void | Promise<void>) | null {
  const s = shownOf(list)[index];
  if (!s) return null;
  if (control === "suggest-minus") return s.against ?? null;
  if (control === "suggest-downvote") return s.downvote ?? null;
  if (control === "suggest-open") return s.open ?? null;
  return control.startsWith("suggest-close") ? null : s.run;
}

/** The most proposals one suggestion rings on the map (a move to an area that holds dozens rings its first). */
const TIE_MAX_IDS = 30;
const CLOSED_KEY = "exit12n-closed-suggestions";
/** Kept with what I closed: once I close a suggestion, none comes by itself for the rest of the visit (Eric, 12/26: "the
 *  infinite suggestion glitch"; each X brought the next, through every proposal in view). A new placement near another
 *  proposal still brings its own offer. */
export const QUIET = "*";
/** What I closed this session, also after a reload (a new build takes one by itself). Kept in the session's storage where there is one, and in memory where there is not. */
export function dismissedThisSession(storage: Storage | null): { has(id: string): boolean; add(id: string): void; list(): string[] } {
  const ids = new Set<string>();
  try { for (const id of JSON.parse(storage?.getItem(CLOSED_KEY) ?? "[]") as unknown[]) if (typeof id === "string") ids.add(id); } catch { /* storage off or not ours */ }
  return {
    has: (id) => ids.has(id),
    add(id) { ids.add(id); try { storage?.setItem(CLOSED_KEY, JSON.stringify([...ids])); } catch { /* storage off: this page remembers */ } },
    list: () => [...ids],
  };
}

export interface SuggestionsHost {
  /** The X: the suggestion goes, and nothing comes in its place. */
  dismiss(): void;
  /** A suggestion's action failed. */
  failed(e: unknown, s: Suggestion): void;
  /** The proposals each suggestion shown is about, with the tie colour of its box (an index into TIE_COLOURS), to ring on the
   *  map while it shows (none: nothing shown). */
  outline(ties: readonly { ids: readonly string[]; tie: number }[]): void;
}
/** The strip's hands: draw the suggestion when what it says changed, run its action on its control, and tell the host of
 *  the X. */
export function mountSuggestions(slot: HTMLElement, host: SuggestionsHost): { show(list: readonly Suggestion[]): void } {
  let key = "", shown: readonly Suggestion[] = [];
  slot.addEventListener("click", (ev) => {
    const hit = (ev.target as Element | null)?.closest<HTMLElement>("#suggest-plus, #suggest-minus, #suggest-go, #suggest-downvote, #suggest-link, #suggest-open, [id^='suggest-close']");
    if (!hit || !slot.contains(hit)) return;
    const index = Number(hit.dataset.suggest ?? 0), s = shownOf(shown)[index];
    if (!s) return;
    if (hit.id.startsWith("suggest-close")) { host.dismiss(); return; }
    const run = actionOf(shown, hit.id, index);
    if (run) void Promise.resolve().then(run).catch((e: unknown) => host.failed(e, s));
  });
  return {
    show(list) {
      shown = list;
      const next = listKey(shownOf(list));
      if (next === key) return;
      key = next;
      renderKeepingFocus(slot, suggestionsHtml(list));   // a keyboard's place stays on the control of the same kind (+, then the next one's +)
      slot.hidden = !list.length;
      host.outline(shownOf(list).map((x, i) => ({ ids: x.proposalIds.slice(0, TIE_MAX_IDS), tie: i })));
    },
  };
}
