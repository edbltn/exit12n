// Show the suggestions (Eric, 2026-11-21: "room for suggested actions up top ... default to vote on most voted visible
// proposal. if there is no visible proposal, default to moving to a different ... indexed area than the current
// viewport"): gather what the chooser (67) asks for from the map as it stands (which proposals can be seen, the
// areas and which of those are in view, the nearby proposal a placement found, what I closed), and draw what it chooses
// in the window's slot in the panes' one system (78): the first whole (what to do, what happens, its one plain button),
// the rest a row each, and Keep mine after a nearby proposal's. Pure but for `mountSuggestions`, the slot's listeners.
import { PANE_ICONS, doRow } from "@show-the-ground/78-build-a-pane";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import type { Suggestion } from "./66-word-a-suggestion";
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
 *  its answers stand alone: the most voted proposal in view is then that same one, and a third way to back it says
 *  nothing new. */
export function inputFrom(f: MapFacts): Pick<SuggestionInput, "visible" | "areas" | "currentAreaIds" | "nearby" | "dismissedIds"> {
  const dismissedIds = [...f.dismissed, ...f.openIds.map((id) => `vote:${id}`)];
  if (f.nearby) return { visible: [], areas: [], currentAreaIds: [], nearby: f.nearby, dismissedIds };
  const areas = f.areas.filter((a) => a.proposalIds.length);
  return {
    visible: f.proposals.filter((p) => seenAt(p.at, f.frame)).map((p) => ({ id: p.id, name: p.name, votes: p.votes, alreadyVoted: p.voted })),
    areas: areas.map((a) => ({ id: a.id, name: areaName(a.distanceM), proposalIds: a.proposalIds, distanceM: a.distanceM })),
    currentAreaIds: areas.filter((a) => seenAt(a.at, f.frame) || a.outline.some((p) => seenAt(p, f.frame))).map((a) => a.id),
    nearby: null,
    dismissedIds,
  };
}

/** Each kind's control, the same wherever the suggestion stands in the list (the checks' `#suggest-take`). */
const CONTROL: Record<Suggestion["kind"], string> = { "vote-top-visible": "suggest-vote", "go-elsewhere": "suggest-go", "vote-identical-instead": "suggest-take", "link-my-vote": "suggest-link" };
const isNearby = (s: Suggestion) => s.kind === "vote-identical-instead" || s.kind === "link-my-vote";

/** The slot's markup (a placement's nearby proposal is announced to a screen reader as it comes; the suggestion that
 *  follows the camera is not, or every pan would speak): the quiet label with the close at its end; the first suggestion whole (what to do, what happens,
 *  its button: plain, the accent stays with the view's own action); the rest a row each, what happens under its name;
 *  and Keep mine where a nearby proposal is among them (the placement's other answer). Nothing to suggest: nothing. */
export function suggestionsHtml(list: readonly Suggestion[]): string {
  const [first, ...rest] = list;
  if (!first) return "";
  return `<div class="pane-suggest" id="suggestions">`
    + `<h3 class="pane-label"><span>Suggested</span><button type="button" class="icon-btn" id="suggest-close" title="Not now" aria-label="Close the suggestions">${PANE_ICONS.close}</button></h3>`
    + `<p class="what" id="suggest-words"${isNearby(first) ? ` role="status" aria-live="polite"` : ""}>${escapeHtml(first.title)}</p><p class="why">${escapeHtml(first.body)}</p>`
    + `<div class="pane-actions"><button type="button" class="btn" id="${CONTROL[first.kind]}" data-suggest="0">${escapeHtml(first.actionLabel)}</button></div>`
    + rest.map((s, i) => doRow({ id: CONTROL[s.kind], attrs: `data-suggest="${i + 1}"`, label: s.title, hint: s.body })).join("")
    + (list.some(isNearby) ? `<div class="pane-actions"><button type="button" class="btn" id="suggest-keep">Keep mine</button></div>` : "")
    + `</div>`;
}

/** What the slot says: it is drawn again only when this changes (the camera moves many times a second). */
export function listKey(list: readonly Suggestion[]): string {
  return list.map((s) => `${s.id}\u0001${s.title}\u0001${s.body}\u0001${s.actionLabel}`).join("\u0002");
}

export interface SuggestionsHost {
  /** The close: these are not suggested again this visit. */
  dismiss(list: readonly Suggestion[]): void;
  /** Keep mine: the nearby proposal's suggestion goes, and what I placed stays. */
  keep(): void;
  /** A suggestion's action failed. */
  failed(e: unknown, s: Suggestion): void;
  /** The proposals the suggestions shown are about, to outline on the map while they show (none: nothing shown). */
  outline(ids: readonly string[]): void;
}
/** The slot's hands: draw the list when what it says changed, run a suggestion's action on its control, and tell the
 *  host of the close and of Keep mine. */
export function mountSuggestions(slot: HTMLElement, host: SuggestionsHost): { show(list: readonly Suggestion[]): void } {
  let key = "", shown: readonly Suggestion[] = [];
  slot.addEventListener("click", (ev) => {
    const hit = (ev.target as Element | null)?.closest<HTMLElement>("[data-suggest], #suggest-close, #suggest-keep");
    if (!hit || !slot.contains(hit)) return;
    if (hit.id === "suggest-close") { host.dismiss(shown); return; }
    if (hit.id === "suggest-keep") { host.keep(); return; }
    const s = shown[Number(hit.dataset.suggest)];
    if (s) void Promise.resolve().then(() => s.run()).catch((e: unknown) => host.failed(e, s));
  });
  return {
    show(list) {
      shown = list;
      const next = listKey(list);
      if (next === key) return;
      key = next;
      renderKeepingFocus(slot, suggestionsHtml(list));   // a keyboard's place stays on the control of the same kind ("Add my vote", then the next one's)
      host.outline([...new Set(list.flatMap((s) => (s.kind === "go-elsewhere" ? [] : s.proposalIds)))]);
    },
  };
}
