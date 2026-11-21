// Show the suggestion (Eric, 2026-11-21: "tool tips suggesting actions ... dismissable which say 'move to XYZ' by default,
// or 'Vote on XYZ' with '+/-' as options if there's a proposal available in your phase", "directly below the menu always"):
// gather what the chooser (67) asks for from the map as it stands (which proposals can be seen, the areas and which of
// those are in view, the nearby proposal a placement found, what I closed), and draw the one it chooses in the strip under
// the bar (81): its words, its + and − (or its one button), and the X that closes it for the session. Pure but for
// `mountSuggestions`, the strip's listeners.
import { PANE_ICONS, voteHtml } from "@show-the-ground/78-build-a-pane";
import { LOCATE_GLYPH } from "@show-the-ground/39-find-where-you-stand";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { countWords } from "./84-list-the-top-proposals";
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

/** Each kind's control, the same wherever it stands (the checks' `#suggest-take`). A vote has two, + and −. */
const CONTROL: Record<Suggestion["kind"], string> = { "vote-top-visible": "suggest-plus", "go-elsewhere": "suggest-go", "vote-identical-instead": "suggest-take", "link-my-vote": "suggest-link" };
export const isNearby = (s: Suggestion) => s.kind === "vote-identical-instead" || s.kind === "link-my-vote";

/** The strip's one suggestion: the first of what the chooser gave (a nearby proposal's answers come one after another, as
 *  each is closed). A vote reads "Vote on Tree" with + and −; a move "Move to Pier 12" with one button, Go; a nearby
 *  proposal's answers keep their words and say what happens on a quiet second line (a placement's are announced to a screen
 *  reader as they come; the one that follows the camera is not, or every pan would speak). The X closes it. */
export function suggestionsHtml(list: readonly Suggestion[]): string {
  const [first] = list;
  if (!first) return "";
  const name = escapeHtml(first.name);
  const live = isNearby(first) ? ` role="status" aria-live="polite"` : "";
  const buttons = first.kind === "vote-top-visible"
    ? voteHtml({
      id: "suggest-vote", label: `Vote on ${first.name}`,
      down: { id: "suggest-minus", attrs: `data-suggest="0" data-dir="down"`, title: `Vote − on ${name}`, aria: `Vote − on ${name}` },
      up: { id: "suggest-plus", attrs: `data-suggest="0" data-dir="up"`, title: `Vote + on ${name}`, aria: `Vote + on ${name}` },
      ...(first.votes === undefined ? {} : { count: { id: "suggest-count", text: countWords(first.votes) } }),
    })
    : `<button type="button" class="btn primary" id="${CONTROL[first.kind]}" data-suggest="0">${escapeHtml(first.kind === "go-elsewhere" ? "Go" : first.actionLabel)}</button>`;
  const locate = first.kind === "vote-top-visible" && first.locate
    ? `<button type="button" class="btn locate" id="suggest-locate" data-suggest="0" title="Go to ${name}" aria-label="Go to ${name}">${LOCATE_GLYPH}</button>` : "";
  const closeTitle = isNearby(first) ? "Keep mine" : "Not now";
  return `<div class="strip-suggest" id="suggestions">`
    + `<div class="strip-head"><h3 class="pane-label strip-label" id="suggest-label">Suggestion</h3>`
    + `<button type="button" class="icon-btn pane-close" id="suggest-close" title="${closeTitle}" aria-label="${isNearby(first) ? "Keep mine: do not suggest the nearby proposal" : `Not now: do not suggest ${name} again`}">${PANE_ICONS.close}</button></div>`
    + `<span class="pane-lead strip-words" id="suggest-words"${live}>${escapeHtml(first.title)}</span>`
    + `<span class="strip-actions">${buttons}${locate}</span>`
    + (isNearby(first) ? `<p class="pane-hint strip-why">${escapeHtml(first.body)}</p>` : "")
    + `</div>`;
}

/** What the strip says: it is drawn again only when this changes (the camera moves many times a second). */
export function listKey(list: readonly Suggestion[]): string {
  return list.map((s) => `${s.id}\u0001${s.title}\u0001${s.body}\u0001${s.actionLabel}`).join("\u0002");
}

/** What a press on one of the strip's controls does, for the suggestion shown (the first): the + or the move, or the −
 *  (a vote's other option, the same vote path the other way). Null where there is nothing to do. */
export function actionOf(list: readonly Suggestion[], control: string): (() => void | Promise<void>) | null {
  const s = list[0];
  if (!s) return null;
  if (control === "suggest-minus") return s.against ?? null;
  if (control === "suggest-locate") return s.locate ?? null;
  return control === "suggest-close" ? null : s.run;
}

const CLOSED_KEY = "exit12n-closed-suggestions";
/** What I closed this session: it is not suggested again (the next one may be), also after a reload (a new build takes one
 *  by itself). Kept in the session's storage where there is one, and in memory where there is not. */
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
  /** The X: this one is not suggested again this session. The list is what the chooser gave, so a nearby proposal's offer
   *  goes with its last answer. */
  dismiss(s: Suggestion, list: readonly Suggestion[]): void;
  /** A suggestion's action failed. */
  failed(e: unknown, s: Suggestion): void;
  /** The proposals the suggestion shown is about, to outline on the map while it shows (none: nothing shown). */
  outline(ids: readonly string[]): void;
}
/** The strip's hands: draw the suggestion when what it says changed, run its action on its control, and tell the host of
 *  the X. */
export function mountSuggestions(slot: HTMLElement, host: SuggestionsHost): { show(list: readonly Suggestion[]): void } {
  let key = "", shown: readonly Suggestion[] = [];
  slot.addEventListener("click", (ev) => {
    const hit = (ev.target as Element | null)?.closest<HTMLElement>("#suggest-plus, #suggest-minus, #suggest-go, #suggest-take, #suggest-link, #suggest-locate, #suggest-close");
    if (!hit || !slot.contains(hit)) return;
    const s = shown[0];
    if (!s) return;
    if (hit.id === "suggest-close") { host.dismiss(s, shown); return; }
    const run = actionOf(shown, hit.id);
    if (run) void Promise.resolve().then(run).catch((e: unknown) => host.failed(e, s));
  });
  return {
    show(list) {
      shown = list;
      const next = listKey(list.slice(0, 1));
      if (next === key) return;
      key = next;
      renderKeepingFocus(slot, suggestionsHtml(list));   // a keyboard's place stays on the control of the same kind (+, then the next one's +)
      slot.hidden = !list.length;
      host.outline(list[0] && list[0].kind !== "go-elsewhere" ? [...new Set(list[0].proposalIds)] : []);
    },
  };
}
