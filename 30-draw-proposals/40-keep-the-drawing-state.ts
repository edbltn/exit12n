// The drawing tool as a small state machine, with no DOM: a mode (select, place, path),
// the selection, the style new drawings get (and the turn new places get), and the
// gesture under way (a path being pressed out, a line being reshaped, a placed shape being
// moved). Every change it makes goes through the store and is announced through
// `onChange` with what needs redrawing; the painter, the objects, the chrome and the app listen.
//
//   select ──setMode(place)──▶ place ──click in region──▶ (saved with my +) ──▶ select, it selected
//   select ──setMode(path)───▶ path ──press──▶ drag (routed press → cursor) ──release──▶ (saved with my +) ──▶ select
//   select, a line of mine ──grab a node──▶ bend there │ grab a bend──▶ move it │ grab an end──▶ move it ──release──▶ (save)
//                          ──drag an end's + (beginExtend)──▶ a new leg off that end ──release──▶ (save)
//                                       grab a bend and let go without moving──▶ (it is removed, the path re-routed)
//   select, a point of mine ──drag──▶ move it ──release──▶ (save); turn and resize from the selection box only
//                                     (or the card's fields)
//   select, a thing that is there (a tree, a court, a walk path, a road) ──click──▶ it selected (selectExisting: nothing
//                            is made; its here-today card) ──+ / −──▶ (voteOnThing: my vote on its remove-<kind>, made on
//                            the first vote; + is a − on the removal, keep it). The move of a thing (beginMoveExisting: place,
//                            or path for a walk path, armed with the thing's size ──click (or drag)──▶ a move-<kind> saved
//                            with my +, from → to) stays in the tool and the data; the card has no button for it.
//   any ──Escape──▶ select (a gesture under way is dropped)
//
// Nothing stands on the map without a +: a new drawing is saved at once with its author's + (the store casts it in
// the same write; while that write is on its way the drawing is provisional). A first save that fails keeps the
// drawing on the map, marked not saved yet (`isUnsaved`), and is tried again with backoff, on `retrySaves` (the app
// calls it when the browser comes back online and after every poll that answers) and when the store is swapped
// (`setStore`: the memory store is a buffer, not a mode); it is dropped only on a 4xx or when its author withdraws it.
// A saved drawing whose last + is taken back is hidden from the map (hasSupport), but kept: nothing in the tool
// deletes from a tap (`withdrawSelected` takes the + back, or with −1 turns it into my − (Eric, 2026-11-04: − is a
// downvote, on mine too), `undoWithdraw` puts it back, as the history's Undo does, however long after; `showAgain` when something else came after); `removeSelected` stays for
// the admin path only.
//
// The selection is a set (2026-11-19): a click selects one, a modified click or box toggles (`toggleSelected`, `toggleIds`),
// at most MAX_SELECTED; `selectedId` is the one id when exactly one is selected. It is not in the history: Undo covers the
// shared writes only (votes, joint votes, placements, takes, edits of mine, notes), and each undo or redo is applied at
// the press, then flown to and faded by `playOutcome` (the camera is the panel's, set with `setFlight`; the fade is
// `strength`). A placement that lands near someone else's of the same kind offers "Vote for this instead"
// (`suggestionFor`, `takeInstead`), and the top map (step 45) filters what the map shows (`setTopFilter`, `topShows`).
//
// My drawings can be changed in place until someone else votes (`othersVoted`). Changes to a voted drawing
// or someone else's selected drawing use the same fork path: a new drawing of mine with my + (`forkedFrom` names
// the original), selected in its place. My own note comes along; someone else's note and deletion stay theirs.
//
// A line's grab points are its nodes: one every NODE_STEP_M along its path, and its waypoints
// wherever they fall (nodeAt); a grab between them takes the nearest. A moved end snaps to the NODE_STEP_M grid.
import { z } from "zod";
import { distanceToPolyline } from "@show-the-ground/25-mark-the-region";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { CUSTOM_TYPE_ID, TYPES_BY_ID, WIDTH_LIMITS, clampSide, clampWidth, defaultTypeFor, isFixedSize, isOneSize, nameOf, sizeLimitsOf, type Kind, type ProposalType, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { FINAL, chosenOnly, madeHere } from "@vote-on-proposals/16-show-only-the-top";
import { footprintGap } from "./41-measure-the-gap-between-footprints";
import { changeOf, hasSupport, isChange, lengthOf, netVotes, newId, othersVoted as votedByOthers, type InsteadPair, type Joint, type Submission, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { SUGGESTION_MS, type Suggestion } from "@show-the-ground/05-keep-the-app-state";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";
import type { LatLonZ, Leg } from "./30-request-a-route";
import { History, type Action, type ActionKind, type FadeHow, type Outcome, type Replayed } from "./45-remember-the-actions";
import { OFFER_GOOD_MS, readOffer, type Offer } from "@show-the-ground/06-keep-the-session";
import { EDIT_FIELDS, keepLiving, readActions, saveActions, type Fields, type Recipe, type SavedAction, type SavedActions, type SavedSel } from "./46-keep-the-actions-through-a-reload";
import { asMove, moveOf, removalOf, thingName, type Thing } from "./65-pick-what-is-there";

export type Mode = "select" | "place" | "path";
export interface LatLon { lat: number; lon: number }
/** `label`: the name a new drawing is saved with (a search's typed words, armed as create-your-own; 60's suggestions). */
export interface Style { typeId: string; widthM: number; shape: Shape; color: string; label?: string | null }
/** A path being pressed out: its press point and, once routed, its end and the leg between; and where the
 *  pointer is now (the live end's kite follows it before the route comes back). */
export interface Draft { waypoints: LatLon[]; legs: (Leg | null)[]; cursor: LatLon | null }
/** How a grab on a line reshapes it: a bend where its body was grabbed, an existing bend moved, an end moved, or (from
 *  an end's +) a new leg off an end. */
export type ReshapeKind = "bend" | "move" | "move-start" | "move-end" | "extend-start" | "extend-end";
/** What a change touched: the overlay painting, the handles, the chrome, the set of submissions, the selection. */
export type Change = Partial<Record<"paint" | "handles" | "chrome" | "submissions" | "selection" | "joints", true>>;

export interface ToolDeps {
  store: SubmissionStore;
  authorId: string;
  /** The id the store labels this browser's votes with (the counting identity). */
  voterId: string;
  /** `anyway`: where the permitted surface refuses the leg, lay it over the ground alone rather than refuse (every leg
   *  the tool routes asks for it: a hand never meets "does not fit the permitted surface"). */
  route(from: LatLon, to: LatLon, widthM?: number, anyway?: boolean): Promise<Leg>;
  /** Local metres of a lat/lon (z from the ground unless given) and back. */
  toXYZ(p: LatLon, z?: number): XYZ;
  toLatLon(p: XYZ): LatLon;
  /** Whether drawing is allowed at a local point (the easement and the neighbourhood). */
  inRegion(x: number, y: number): boolean;
  onChange(change: Change): void;
  onError(error: unknown, context: string): void;
  /** A change to someone else's drawing was saved as a new drawing of mine (with my +). */
  onForked?(fork: Submission): void;
  /** Offer "Vote for this instead" after a placement lands near someone else's (the feature `suggestInstead`). */
  suggest?: boolean;
  /** The suggestion came up (or went: null). */
  /** The suggestion on screen changed (`restored`: it came back after a reload, so nothing should fly to it again). */
  onSuggestion?(s: Suggestion | null, restored?: boolean): void;
  /** My phase changed (a placement landed in phase n - 1). */
  onPhase?(phase: number): void;
  /** Vote mode (87): nothing new is made. Place and Draw path are not armed, and a placement, a path, a move of a
   *  thing that is there and a fork of someone else's are refused; votes and my own proposals go on as they are. */
  votesOnly?(): boolean;
}
/** Why the tool refuses to make anything new in Vote mode (87 says the same in the bar's line). */
export const VOTES_ONLY = "Vote mode takes votes only. Leave it to add a proposal.";

/** At most this many proposals in a selection (the same guard as a joint). */
export const MAX_SELECTED = 50;
/** How long the fade of an undone placement takes, and the longest a proposal is kept on the map waiting for a flight. */
export const FADE_MS = 450, LINGER_MAX_MS = 6000;
/** How long a suggestion stays up (ms), from when it is set. */
export const SUGGEST_MS = SUGGESTION_MS;
/** How faint this phase's losing proposals are drawn on the top map. */
export const FAINT = 0.3;

/** A box on the screen (any corner first). */
export interface ScreenBox { x0: number; y0: number; x1: number; y1: number }
/** The proposals a box on the screen touches: a place whose centre is in it, a path with any node in it (a point every
 *  NODE_STEP_M along it), a move by where it would go; never a removal. `project` takes local metres to client pixels
 *  (null where the point is not on screen). */
export function boxHits(subs: Iterable<Submission>, box: ScreenBox, project: (x: number, y: number, z: number) => [number, number] | null): string[] {
  const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
  const inside = (c: XYZ) => { const q = project(c[0], c[1], c[2]); return !!q && q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1; };
  const out: string[] = [];
  for (const s of subs) {
    if (changeOf(s.typeId)?.action === "remove") continue;
    if (s.kind === "point") { const c = s.coords[0]; if (c && inside(c)) out.push(s.id); continue; }
    let hit = false;
    for (let i = 0; i < s.coords.length && !hit; i++) {
      const a = s.coords[i]!;
      if (inside(a)) { hit = true; break; }
      const b = s.coords[i + 1];
      if (!b) break;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.floor(len / NODE_STEP_M);
      for (let k = 1; k <= n && !hit; k++) hit = inside([a[0] + ((b[0] - a[0]) * k) / (n + 1), a[1] + ((b[1] - a[1]) * k) / (n + 1), a[2]]);
    }
    if (hit) out.push(s.id);
  }
  return out;
}

/** How near another object must be to be offered a link: the gap between the two footprints' edges, in metres. A new object's
 *  own larger side counts instead where it is longer (a 15 m bridge is near anything within 15 m), so a 1.8 m bench is not
 *  offered a link only to what it touches (Eric, 11/21: "I never get a suggestion to link a vote"). */
export const LINK_NEAR_M = 10;
/** "Link your vote" / "Vote for this instead": every other person's object that lies near my new object and that someone is
 *  for: its footprint overlaps mine or is within LINK_NEAR_M of it, or within one of my own larger sides (the gap between
 *  their edges, whatever their shapes and turns, 41), so a bridge placed 14 m from another is asked about it as well as one
 *  placed on it. Any kind of object is near enough to link to; the page offers only the same kind to be taken instead
 *  (`sameKind`). Nearest first (the gap, then the centres' distance), then the more votes, then the older; the page offers
 *  them one at a time. Objects only; one I am already for is left out. Empty when there is none. */
export function suggestionsFor(mineSub: Submission, all: Iterable<Submission>, myId: string | readonly string[], now: number): Suggestion[] {
  const me = new Set(typeof myId === "string" ? [myId] : myId);
  if (mineSub.kind !== "point" || isChange(mineSub) || !mineSub.coords[0]) return [];
  const reach = Math.max(LINK_NEAR_M, mineSub.widthM, lengthOf(mineSub));
  const found: { s: Submission; d: number; apart: number; votes: number }[] = [];
  for (const s of all) {
    if (s.id === mineSub.id || s.kind !== "point" || isChange(s) || me.has(s.authorId) || !hasSupport(s)) continue;
    if (s.votes.some((v) => me.has(v.voterId) && v.dir === 1)) continue;
    const d = footprintGap(mineSub, s);
    if (d > reach) continue;
    found.push({ s, d, apart: Math.hypot(s.coords[0]![0] - mineSub.coords[0]![0], s.coords[0]![1] - mineSub.coords[0]![1]), votes: s.votes.filter((v) => v.dir === 1).length });
  }
  found.sort((p, q) => p.d - q.d || p.apart - q.apart || q.votes - p.votes || p.s.createdAt - q.s.createdAt || (p.s.id < q.s.id ? -1 : p.s.id > q.s.id ? 1 : 0));
  return found.map((f) => ({ mineId: mineSub.id, targetId: f.s.id, distanceM: f.d, targetVotes: f.votes, expiresAt: now + SUGGEST_MS }));
}
/** The nearest of them (the first offer), or null when there is none. */
export function suggestionFor(mineSub: Submission, all: Iterable<Submission>, myId: string | readonly string[], now: number): Suggestion | null {
  return suggestionsFor(mineSub, all, myId, now)[0] ?? null;
}

type TopSub = Pick<Submission, "id" | "phase" | "authorId">;
/** What the top map lets a proposal show: the top map's choice at the phase, and the filter's phase. `onlyChosen`: the admin browsing a turn sees the map as chosen and nothing else, their own proposals included, so the
 *  map they show is one set with no two colliding (Eric, 11/21 18:38). A visitor at their own turn keeps their own. */
export interface TopFilter { selected: ReadonlySet<string>; phase: number; onlyChosen?: boolean }
/** How strongly the top map shows a proposal: 1 if it was chosen, mine or protected (the selection, a suggestion's
 *  target); this phase's losers faint; everything else (earlier losers, later phases) 0. An empty selected set is blank;
 *  no filter shows all. */
export function topShows(s: TopSub, filter: TopFilter | null, ctx: { mine(s: TopSub): boolean; protectedIds: ReadonlySet<string> }): number {
  if (!filter) return 1;
  if (filter.onlyChosen) return filter.selected.has(s.id) ? 1 : 0;
  if (ctx.mine(s)) return 1;
  if ((s.phase ?? 0) >= filter.phase) return 0;
  return filter.selected.has(s.id) ? 1 : 0;
}

/** 0..1: how much of a lingering proposal shows now: held (1 going out, 0 coming in) until the flight lands, then fading. */
function lingerStrength(l: { how: FadeHow; t0: number | null }): number {
  const p = l.t0 === null ? 0 : Math.min(1, (Date.now() - l.t0) / FADE_MS);
  return l.how === "out" ? 1 - p : p;
}
/** Moves the camera to frame these proposals; `landed` is false when a touch stopped it on the way. */
export type Flight = (ids: readonly string[]) => Promise<{ landed: boolean }>;
const prefersReducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** A proposal kept on the map (or kept off it) while the camera flies to it, then faded out or in. */
interface Lingering { sub: Submission; how: FadeHow; t0: number | null; timer: ReturnType<typeof setTimeout> }

export const styleOf = (t: ProposalType): Style => ({ typeId: t.id, widthM: t.defaultWidthM, shape: t.shape, color: t.color });
/** Whether a drawing's size is one its author set: its width, its length or its shape is not its type's own. A type the
 *  page does not know has no size of its own, so whatever it has was set. */
export function sizeSetByHand(s: Pick<Submission, "typeId" | "kind" | "widthM" | "lengthM" | "shape">): boolean {
  const t = TYPES_BY_ID.get(s.typeId);
  if (!t) return true;
  if (Math.abs(s.widthM - t.defaultWidthM) > 1e-6) return true;
  if (s.kind !== "point") return false;
  return (s.shape ?? t.shape) !== t.shape || (s.shape === "square" && s.lengthM !== undefined && Math.abs(s.lengthM - s.widthM) > 1e-6);
}
/** A drawing's name without the leading "Add" ("Bench", "Planter boxes"): the history's labels, the copy's status line
 *  and the pick list. */
export const plainName = (s: { typeId: string; label?: string | null }): string => { const n = nameOf(s).replace(/^add (an? )?/i, ""); return n.charAt(0).toUpperCase() + n.slice(1); };
/** The selection an action found or left: a drawing, a thing that is there, or nothing. */
interface Sel { id: string | null; thing: Thing | null }
/** What an edit of a drawing can change (the fields an undo puts back, where they differ): 46's list. */
const differs = (a: Submission, b: Submission, k: (typeof EDIT_FIELDS)[number]) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null);
/** The fields of `a` that differ from `b`'s, as plain data (what an edit's recipe keeps: a field `a` lacks is left out). */
export function changedFields(a: Submission, b: Submission): Fields {
  const out: Fields = {};
  for (const k of EDIT_FIELDS) if (differs(a, b, k) && a[k] !== undefined) out[k] = a[k];
  return out;
}
/** How the history names an edit, from the drawing before and after it: "move Bench", "resize Bench", "turn Bench". */
export function editLabel(was: Submission, now: Submission): string {
  const n = plainName(was), d = (k: (typeof EDIT_FIELDS)[number]) => differs(was, now, k);
  if (d("typeId")) return `change ${n} to ${plainName(now)}`;
  // an edge of a rectangle dragged moves its centre too: still a resize
  if (was.kind === "point" && d("coords") && !d("widthM") && !d("lengthM")) return `move ${n}`;
  if (d("waypoints") || (d("coords") && was.kind === "line")) return `reshape ${n}`;
  if (d("shape")) return `make ${n} ${now.shape === "square" ? "square" : "round"}`;
  if (d("widthM") || d("lengthM")) return was.kind === "line" ? `change the width of ${n}` : `resize ${n}`;
  if (d("rotationDeg")) return `turn ${n}`;
  if (d("label")) return `rename ${n}`;
  if (d("note")) return `edit the note on ${n}`;
  return `change ${n}`;
}
/** A vote's words in the history: "vote for Bench", "vote against Bench", "take your vote back from Bench". */
export const voteLabel = (dir: 1 | -1 | 0, name: string): string => (dir === 1 ? `vote for ${name}` : dir === -1 ? `vote against ${name}` : `take your vote back from ${name}`);
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export const OUTSIDE = "outside the editable area";

/** Where the drawings this viewer hid (the View window's eye) are kept between visits: a JSON list of ids. */
export const HIDDEN_KEY = "exit12n.hidden";
/** The drawings this viewer hid for themself: one more filter on what is shown (object, footprint, heat), nothing
 *  written to the store. Every change is announced as a change to the submissions, so the painter, the objects and the
 *  the views refresh as they do for a withdrawal. */
export interface ViewerHidden {
  has(id: string): boolean;
  hide(id: string): void;
  show(id: string): void;
  showAll(): void;
  ids(): string[];
  /** Forget the hidden ids not among these (the drawings deleted since): step 55 calls it once the store's list is in. */
  keepOnly(ids: Iterable<string>): void;
}
/** What is kept under HIDDEN_KEY; anything else (nonsense, the wrong shape) is read as nothing hidden. */
const HiddenIds = z.array(z.string()).catch([]);
function keptHidden(): Set<string> {
  if (FINAL) return new Set();   // what was hidden on /map/ shows on the final map (40/16)
  let raw: unknown = [];
  try { raw = JSON.parse(globalThis.localStorage?.getItem(HIDDEN_KEY) ?? "[]"); } catch { /* no storage, or nonsense kept */ }
  return new Set(HiddenIds.parse(raw));
}
function rememberHidden(ids: ReadonlySet<string>): void {
  if (FINAL) return;
  try { if (ids.size) globalThis.localStorage?.setItem(HIDDEN_KEY, JSON.stringify([...ids])); else globalThis.localStorage?.removeItem(HIDDEN_KEY); } catch { /* a private window */ }
}
/** The waits between tries of a save that failed: doubling from the first to the last. */
export const RETRY_FIRST_MS = 1000, RETRY_MAX_MS = 30000;
/** A failed save the store will never take (a 4xx but 429: refused, not lost); anything else is tried again. */
export const permanentFailure = (e: unknown): boolean => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429; // a 429 is a rate limit: later

/** How far apart a line's nodes (where a bend can be grabbed or made) sit along its path, in metres. */
export const NODE_STEP_M = 0.5;
/** A node on a line: where it is, how far along the path (m), the waypoint it is (or null), and the leg it lies on. */
export interface Node { x: number; y: number; z: number; alongM: number; waypoint: number | null; leg: number }

/** Runs a routing job for the latest target only: while one is on its way, newer targets replace
 *  each other, and the last one runs when it lands (a drag asks far more often than routes come back). */
class Follower<T> {
  private next: T | null = null;
  private running: Promise<void> | null = null;
  constructor(private readonly run: (target: T) => Promise<void>, private readonly onError: (e: unknown) => void) {}
  push(target: T): Promise<void> {
    this.next = target;
    return (this.running ??= this.loop());
  }
  settled(): Promise<void> { return this.running ?? Promise.resolve(); }
  private async loop(): Promise<void> {
    try {
      while (this.next !== null) {
        const t = this.next;
        this.next = null;
        try { await this.run(t); } catch (e) { this.onError(e); }
      }
    } finally { this.running = null; }
  }
}

interface Reshape {
  subId: string;
  kind: ReshapeKind;
  /** The line as it was before the grab (put back when the gesture comes to nothing). */
  base: Submission;
  waypoints: LatLon[];
  legs: (Leg | null)[];
  /** The waypoint that follows the cursor, and the legs either side of it that re-route. */
  index: number;
  changed: number[];
  moved: boolean;
  /** Where the moving waypoint was when the changed legs last routed (a failed route leaves them behind it). */
  routedAt: LatLon | null;
}

export class DrawingTool {
  mode: Mode = "select";
  /** The selection, in the order it was made. */
  private ids: string[] = [];
  /** The one proposal selected, or null when none or several are. Assigning selects it (or clears). */
  get selectedId(): string | null { return this.ids.length === 1 ? this.ids[0]! : null; }
  set selectedId(id: string | null) { this.ids = id ? [id] : []; }
  /** A thing already on the board, selected (65-pick-what-is-there): its here-today card (60) holds the Cast row. Never
   *  with a drawing selected. */
  selectedThing: Thing | null = null;
  /** The thing a placement under way moves: the drawing put down becomes its move-<kind>. */
  movingThing: Thing | null = null;
  showOthers = true;
  /** Proposals kept on or off the map while the camera flies to them (an undo or a redo), then faded. */
  private readonly lingering = new Map<string, Lingering>();
  private flight: Flight | null = null;
  private reducedMotion: () => boolean = prefersReducedMotion;
  /** The suggestion on screen, or none. */
  suggestion: Suggestion | null = null;
  private suggestionTimer: ReturnType<typeof setTimeout> | null = null;
  private jointList: Joint[] = [];
  private phaseNow = 0;
  private ownPlacedIds = new Set<string>();
  placementIds(): readonly string[] { return [...this.ownPlacedIds]; }
  setPlacements(ids: readonly string[]): void { this.ownPlacedIds = new Set(ids); }
  /** The drawings this viewer hid (kept under HIDDEN_KEY): not shown unless selected, and out of the width fade's input. */
  private readonly hiddenIds = keptHidden();
  readonly viewerHidden: ViewerHidden = {
    has: (id) => this.hiddenIds.has(id),
    // the eye is not in the history (2026-11-19): Undo covers the shared writes only
    hide: (id) => this.setHidden(() => this.hiddenIds.add(id)),
    show: (id) => this.setHidden(() => this.hiddenIds.delete(id)),
    showAll: () => this.setHidden(() => this.hiddenIds.clear()),
    ids: () => [...this.hiddenIds],
    keepOnly: (ids) => { const keep = new Set(ids); this.setHidden(() => { for (const id of [...this.hiddenIds]) if (!keep.has(id)) this.hiddenIds.delete(id); }); },
  };
  private setHidden(change: () => void): void {
    const before = this.hiddenIds.size, had = [...this.hiddenIds].join();
    change();
    if (this.hiddenIds.size === before && [...this.hiddenIds].join() === had) return;
    rememberHidden(this.hiddenIds);
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true });
  }
  /** How strongly each drawing shows, from step 55's view and width fade: 0 hidden, under 1 fainter. */
  opacityOf: (s: Submission) => number = () => 1;
  /** How strongly a drawing shows: the selection, a drawing being placed and a suggestion's target in full; one fading
   *  after an undo or a redo by its fade; otherwise step 55's view and width fade, and the top map's (this
   *  phase's losers faint, the rest hidden). */
  strength(s: Submission): number {
    const l = this.lingering.get(s.id);
    if (l) return lingerStrength(l);
    if (this.topFilter && s.authorId !== this.deps.authorId && !this.ownPlacedIds.has(s.id) && (s.phase ?? 0) >= this.topFilter.phase) return 0;
    if (this.ids.includes(s.id) || this.pending.has(s.id) || this.suggestion?.targetId === s.id) return 1;
    return this.opacityOf(s) * topShows(s, this.topFilter, { mine: (x) => x.authorId === this.deps.authorId || this.ownPlacedIds.has(x.id), protectedIds: this.protectedIds });
  }
  /** How strongly an object stands (a translucent copy while it fades in or out, or is a faint loser on the top map):
   *  1 unless it is fading, and not the width fade (their objects stay whole). */
  objectStrength(s: Submission): number {
    const l = this.lingering.get(s.id);
    if (l) return lingerStrength(l);
    if (this.topFilter && s.authorId !== this.deps.authorId && !this.ownPlacedIds.has(s.id) && (s.phase ?? 0) >= this.topFilter.phase) return 0;
    if (this.ids.includes(s.id) || this.pending.has(s.id) || this.suggestion?.targetId === s.id) return 1;
    return topShows(s, this.topFilter, { mine: (x) => x.authorId === this.deps.authorId || this.ownPlacedIds.has(x.id), protectedIds: this.protectedIds });
  }
  /** The top map's filter (null shows everything: "Show all", or the feature off). */
  topFilter: TopFilter | null = null;
  setTopFilter(f: TopFilter | null): void {
    const same = f === this.topFilter || (!!f && !!this.topFilter && f.phase === this.topFilter.phase && !!f.onlyChosen === !!this.topFilter.onlyChosen && f.selected.size === this.topFilter.selected.size && [...f.selected].every((id) => this.topFilter!.selected.has(id)));
    if (same) return;
    this.topFilter = f;
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true });
  }
  /** The phase-filtered source shared with the area finder, independent of its opacity. */
  phaseRows(): Submission[] {
    return this.submissions().filter((s) => this.objectStrength(s) > 0);
  }
  /** The proposals this visitor's turn lets them see (R3): their own, and other people's placed in the turns before the
   *  one viewed, every one of them whether the top map chose it or not (a loser can still be opened and voted for).
   *  No filter (Show all, or the top map off): all. The list a proposal is picked from (55) is made of these. */
  eligibleRows(): Submission[] {
    const f = this.topFilter;
    if (!f) return this.submissions();
    if (FINAL) return chosenOnly(this.submissions(), f.selected);   // the final map lists what it shows (40/16)
    return this.submissions().filter((s) => s.authorId === this.deps.authorId || this.ownPlacedIds.has(s.id) || (s.phase ?? 0) < f.phase);
  }
  private get protectedIds(): ReadonlySet<string> { return new Set(this.suggestion ? [this.suggestion.targetId] : []); }
  style: Style = styleOf(defaultTypeFor("point"));
  /** The turn a new place gets (degrees clockwise from north): the ghost shows it; a copy takes its original's. */
  placeTurnDeg = 0;
  /** Drawings put down whose first save (with their author's +) is still on its way, or has failed and waits for a retry. */
  private readonly pending = new Set<string>();
  /** The pending drawings whose last save failed, with why (the card says "not saved yet"; retrySaves tries them again). */
  private readonly unsaved = new Map<string, string>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryWait = RETRY_FIRST_MS;
  private retryingNow = false;
  /** The last + taken back (or the last unsaved drawing dropped), for Undo. */
  private lastWithdrawn: { sub: Submission; wasUnsaved: boolean; entry?: Action | null } | null = null;
  /** Store writes on their way (a poll that lands meanwhile may carry the old version: 00's refresh waits). */
  private inflight = 0;
  /** The writes, one after another, so a later change never lands before an earlier one. */
  private chain: Promise<unknown> = Promise.resolve();
  /** Votes on a thing still on their way, by the thing's id (a second press waits for the first, so one removal is made). */
  private readonly thingVotes = new Map<string, Promise<Submission | null>>();
  /** Forks of someone else's drawings still on their way, by the original's id (a second change waits for the first). */
  private readonly forking = new Map<string, Promise<Submission>>();
  draft: Draft | null = null;
  readonly subs = new Map<string, Submission>();
  /** Each drawing as the store last gave it (a fork puts the original back from here, whatever a preview did to it). */
  private readonly stored = new Map<string, Submission>();
  readonly routeStats = { legs: 0, totalMs: 0 };
  private readonly legCache = new Map<string, Leg[]>();
  private reshape: Reshape | null = null;
  /** When the tool last changed a drawing in the store (a poll asked before then may carry the old version). */
  lastChangeAt = 0;
  private move: { base: Submission; moved: boolean; offset: [number, number] } | null = null;
  private readonly pathRoutes: Follower<LatLon>;
  private readonly reshapeRoutes: Follower<LatLon>;

  constructor(private readonly deps: ToolDeps) {
    this.pathRoutes = new Follower((p) => this.routePath(p), (e) => deps.onError(e, "Routing the path"));
    this.reshapeRoutes = new Follower((p) => this.routeReshape(p), (e) => deps.onError(e, "Routing the line"));
  }

  // ── undo and redo: this viewer's own actions, in one stack (45) ───────────
  /** Every action of this viewer's that Undo can take back, each built here as it is applied, its inverse captured
   *  from the state before; undo and redo run through the same methods (the history's `replaying` keeps them from
   *  recording themselves). */
  readonly history = new History();
  private selNow(): Sel { return { id: this.selectedId, thing: this.selectedThing }; }
  /** Put a remembered selection back: the thing, the drawing (none when it is gone), or nothing. */
  private reselect(s: Sel): void { if (s.thing) this.selectExisting(s.thing); else this.setSelection(s.id && this.subs.has(s.id) ? s.id : null); }
  private nameOfId(id: string | null): string { const s = id ? this.subs.get(id) : undefined; return s ? plainName(s) : "the proposal"; }
  /** Remember an action whose write `done` is on its way: forgotten if the write is refused; its undo and redo wait for
   *  that write first, then replay the recipe `make` builds from what it answered (`perform`: the one code a live entry
   *  and an entry read back after a reload both run). Nothing while a replay runs. */
  private rememberWrite<T>(done: Promise<T>, label: string, make: (r: T) => Recipe, meta: Pick<Action, "kind" | "ids" | "fade"> = {}): Action | null {
    if (this.history.replaying) return null;
    let landed: { r: T } | null = null, recipe: Recipe | null = null;
    const recipeOf = (r: T): Recipe => (recipe ??= make(r));
    // the tool call after the write runs under `silently`, so the replay records nothing of its own
    const a: Action = { label, ...meta,
      undo: async () => { const rec = recipeOf(await done); return this.history.silently(() => this.perform(rec, "undo")); },
      redo: async () => { const rec = recipeOf(await done); return this.history.silently(() => this.perform(rec, "redo")); },
      recipe: () => (landed ? this.writable(recipeOf(landed.r)) : null) };
    this.history.record(a);
    done.then((r) => { landed = { r }; this.history.settled(); }, () => this.history.drop(a));
    return a;
  }
  /** What the recipes hold that cannot be written down (a drawing not saved yet, which no reload keeps). */
  private readonly heldUnsaved = new WeakMap<Recipe, Submission>();
  /** The selection an entry found, whole (a thing on the board too); a recipe read back has the drawing's id only. */
  private readonly liveSel = new WeakMap<Recipe, Sel>();
  /** A recipe, with the selection before it kept for the replay. */
  private withSel<R extends { before: SavedSel }>(rec: Omit<R, "before">, before: Sel): R {
    const r = { ...rec, before: { id: before.thing ? null : before.id } } as R;
    this.liveSel.set(r as unknown as Recipe, before);
    return r;
  }
  private selOf(rec: { before: SavedSel }): Sel { return this.liveSel.get(rec as unknown as Recipe) ?? { id: rec.before.id, thing: null }; }
  /** The recipe as it can be written down, or null while it holds a drawing that is not saved. */
  private writable(rec: Recipe): Recipe | null { return this.heldUnsaved.has(rec) ? null : rec; }

  /** Undo or redo what a recipe says: the one place where an action's replay is written. */
  private async perform(rec: Recipe, how: "undo" | "redo"): Promise<Replayed> {
    const undo = how === "undo";
    switch (rec.t) {
      case "place": {
        // Undo hides it the way − does (my + taken back, the row kept; one not saved yet is dropped), Redo shows it again
        if (undo) {
          const now = this.subs.get(rec.id);
          if (!now) return "gone";
          if (this.pending.has(rec.id)) this.heldUnsaved.set(rec, now); else this.heldUnsaved.delete(rec);
          this.linger(now, "out");
          if (!this.heldUnsaved.has(rec) && changeOf(now.typeId)?.action !== "remove" && this.deps.store.placement) await this.changePlacement(now.id, false);
          else await this.withdraw(now);
          this.reselect(this.selOf(rec));
          return "done";
        }
        const dropped = this.heldUnsaved.get(rec);
        if (dropped) { this.heldUnsaved.delete(rec); await this.putDown(dropped); return "done"; }
        if (!this.subs.has(rec.id)) return "gone";
        this.linger(this.subs.get(rec.id)!, "in");
        if (changeOf(rec.typeId)?.action !== "remove" && this.deps.store.placement) await this.changePlacement(rec.id, true);
        else await this.showAgain(rec.id);
        return "done";
      }
      case "withdraw": {
        if (undo) {
          const dropping = this.heldUnsaved.get(rec);
          if (dropping) { if (!this.subs.has(rec.id)) await this.putDown(dropping); }
          else if (!this.subs.has(rec.id)) return "gone";
          else await this.showAgain(rec.id);
          this.reselect(this.selOf(rec));
          return "done";
        }
        const now = this.subs.get(rec.id);
        if (!now) return "gone";
        await this.withdraw(now, rec.dir);
        return "done";
      }
      case "show": {
        if (undo) {
          const now = this.subs.get(rec.id);
          if (!now) return "gone";
          await this.withdraw(now);
          this.reselect(this.selOf(rec));
          return "done";
        }
        if (!this.subs.has(rec.id)) return "gone";
        await this.showAgain(rec.id);
        return "done";
      }
      case "edit": return undo ? this.repatch(rec.id, rec.saved as unknown as Submission, rec.was as unknown as Submission, this.selOf(rec)) : this.repatch(rec.id, rec.was as unknown as Submission, rec.saved as unknown as Submission, this.selOf(rec));
      case "vote": {
        if (!this.subs.has(rec.id)) return "gone";
        await this.castVote(rec.id, undo ? rec.was : rec.dir);
        this.setSelection(rec.id);
        return "done";
      }
      case "note": {
        const now = this.subs.get(rec.id);
        if (!now) return "gone";
        await this.noteOn(now, undo ? rec.was : rec.note);
        this.reselect(this.selOf(rec));
        this.deps.onChange({ chrome: true });
        return "done";
      }
      case "thing": {
        await this.voteOnThing(rec.thing as unknown as Thing, undo ? rec.was : rec.dir);
        this.reselect(this.selOf(rec));
        return "done";
      }
      case "link": {
        if (!undo) { await this.applyLink(rec.mineId, rec.targetId); return "done"; }
        // my + goes back on each first and the linked votes come off after, so the object I placed never stands on nothing for a moment
        const ids = [rec.mineId, rec.targetId], had = new Set(rec.had);
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i]!;
          this.subs.set(id, await this.writing(() => this.deps.store.vote(id, this.deps.voterId, rec.before[i]! as -1 | 0 | 1)));
        }
        this.keepJoint(await this.writing(() => this.deps.store.voteJoint(rec.jointId, ids.filter((id) => !had.has(id)), 0)));
        this.refreshLinkedSupport();
        this.deps.onChange({ submissions: true, chrome: true, paint: true, handles: true });
        return "done";
      }
      case "joint": {
        const d = undo ? (rec.dir === 1 ? 0 : 1) : rec.dir;
        this.keepJoint(await this.writing(() => this.deps.store.voteJoint(rec.jointId, rec.changed, d)));
        this.setSelectionTo(rec.ids);
        return "done";
      }
      case "take": {
        const now = this.subs.get(rec.mineId);
        if (now) this.linger(now, undo ? "in" : "out");
        await this.applyInstead(rec.mineId, rec.targetId, undo ? "untake" : "take");
        this.setSelection(undo ? rec.mineId : rec.targetId);
        return "done";
      }
    }
  }
  /** The stacks, as plain data for a reload to keep (46): only the entries that can be made again. */
  savedActions(): SavedActions { return saveActions(this.history); }
  /** Put back the stacks a reload kept: an entry whose row is no longer here is dropped, an entry that is not shaped as
   *  one of ours is left out, the rest keep their order. Nothing when this tab has already done something. Returns how
   *  many entries came back. */
  restoreActions(raw: unknown): number {
    if (this.history.canUndo() || this.history.canRedo()) return 0;
    const saved = keepLiving(readActions(raw), (id) => this.subs.has(id));
    const build = (a: SavedAction): Action => {
      const rec = a.recipe;
      return { label: a.label, ...(a.kind ? { kind: a.kind } : {}), ...(a.ids ? { ids: a.ids } : {}), ...(a.fade ? { fade: a.fade } : {}),
        undo: () => this.history.silently(() => this.perform(rec, "undo")), redo: () => this.history.silently(() => this.perform(rec, "redo")), recipe: () => this.writable(rec) };
    };
    if (!saved.done.length && !saved.undone.length) return 0;
    this.history.load(saved.done.map(build), saved.undone.map(build));
    return saved.done.length + saved.undone.length;
  }
  /** Kept for the steps that still call it (the Mine and Others' switches): the switches are not in the history any
   *  more (2026-11-19: Undo covers the shared writes, the panel's back and forward cover views), so nothing is recorded. */
  remember(_label: string, _undo: () => void, _redo: () => void): void { /* not in the history */ }

  selected(): Submission | null { return this.selectedId ? this.subs.get(this.selectedId) ?? null : null; }
  /** The selection, in the order it was made. */
  selectedIds(): readonly string[] { return this.ids; }
  /** The kind the type menus and the width limits follow: the selection's, else the armed tool's. */
  kind(): Kind { const sel = this.selected(); return sel ? sel.kind : this.mode === "path" ? "line" : "point"; }
  mine(s: Submission): boolean { return s.authorId === this.deps.authorId; }
  isMine(s: Submission): boolean { return this.mine(s); }
  /** Someone besides its author has voted on it, either way (a provisional drawing has no votes yet). */
  othersVoted(s: Submission): boolean { return !this.isProvisional(s) && votedByOthers(s, this.deps.voterId); }
  /** The drawing this one was forked from, if it is a fork. */
  forkedFrom(s: Submission): string | null { return s.forkedFrom ?? null; }
  /** Mine to rename, note or withdraw: voted content changes are saved as forks by `save`. */
  editable(s: Submission): boolean { return this.mine(s); }
  /** Whether someone else's drawing, selected, may be shaped (saved as a fork of mine): on a desk; a phone only votes
   *  on it (00 sets this; mobile-minimal, 2026-11-10). */
  forksOthers: () => boolean = () => true;
  /** Mine to shape by hand: mine, or someone else's once selected where forksOthers (the change is saved as a fork of
   *  mine). A removal is never shaped: it sits where the thing is (a move's new spot can still be dragged). */
  /** Whether the selection's size may be changed by hand (its box, its card's size fields): not a fixed-size object. */
  sizeable(s: Submission): boolean { return this.shapeable(s) && !isFixedSize(s.typeId) && !isOneSize(s.typeId); } // a type with one size (a signal pole) has nothing to drag
  shapeable(s: Submission): boolean { return (this.mine(s) || (s.id === this.selectedId && this.forksOthers())) && changeOf(s.typeId)?.action !== "remove"; }
  myVoteOn(s: Submission): -1 | 0 | 1 { return s.votes.find((v) => v.voterId === this.deps.voterId)?.dir ?? 0; }
  /** My vote on a drawing as its pin wears it (57): for or against when I voted on it alone; "conditional" when my only
   *  vote on it is a + cast with others (a joint's), which waits on them (the panel's conditional mark, inherited or
   *  not). A joint's votes are kept under the author's id (`voteJoint` reads them so); the voter's id and `alsoMe` (a
   *  signed-in account's counting id) are taken for me too. */
  myMarkOn(s: Submission, alsoMe: string | null = null): "for" | "against" | "conditional" | null {
    const v = this.myVoteOn(s);
    if (v) return v === 1 ? "for" : "against";
    const me = (id: string) => id === this.deps.authorId || id === this.deps.voterId || (!!alsoMe && id === alsoMe);
    return this.jointList.some((j) => j.votes.some((x) => me(x.voterId) && x.submissionId === s.id)) ? "conditional" : null;
  }
  /** The drawings shown: those someone is for (and the provisional one, and the selection), everyone's, or with
   *  "Others'" off only mine and the selection. */
  visible(): Submission[] { return this.shown().filter((s) => !isChange(s)); }
  /** The change proposals shown (remove-<kind>, move-<kind>): no object stands in for them (55 skips them); the painter
   *  hatches a removal's footprint and draws a move's, and 65's objects show a move's faint copy. A removal is drawn
   *  only while removing leads (its net over 0) or it is selected: a thing more people keep than remove stays "here
   *  today", whatever votes its removal carries. */
  visibleChanges(): Submission[] { return this.shown().filter((s) => isChange(s) && (changeOf(s.typeId)!.action !== "remove" || removalLeadsOn(s) || s.id === this.selectedId)); }
  private shown(): Submission[] {
    const sel = (id: string) => this.ids.includes(id);
    const out = [...this.subs.values()].filter((s) => (hasSupport(s) || this.pending.has(s.id) || sel(s.id) || this.lingering.has(s.id)) && (this.showOthers || this.mine(s) || sel(s.id))
      && (!this.hiddenIds.has(s.id) || sel(s.id) || this.lingering.has(s.id)) && this.strength(s) > 0);
    // a proposal dropped from the tool while it fades (an unsaved one withdrawn) still stands from its snapshot
    for (const [id, l] of this.lingering) if (!this.subs.has(id) && lingerStrength(l) > 0) out.push(l.sub);
    return out;
  }
  isProvisional(s: Submission | null | undefined): boolean { return !!s && this.pending.has(s.id); }
  /** Put down, but its save failed so far (it stays on the map and is tried again). */
  isUnsaved(s: Submission | null | undefined): boolean { return !!s && this.unsaved.has(s.id); }
  /** Why its last save failed ("Failed to fetch", "POST /submissions: no answer in 8 s"), or null when it is saved. */
  unsavedWhy(s: Submission | null | undefined): string | null { return (s && this.unsaved.get(s.id)) ?? null; }
  /** The drawings waiting to be saved (the "not saved yet" chip counts them). */
  unsavedDrawings(): Submission[] { return [...this.unsaved.keys()].map((id) => this.subs.get(id)).filter((s): s is Submission => !!s); }
  /** My saved drawings that stand nowhere (no + left on them): the rail lists them with "Show again". Never a removal:
   *  one I made by voting to keep a thing has no + by design, and its "Show again" would be a vote to remove it (the
   *  thing's here-today card is where a removal is voted on). */
  hiddenOfMine(): Submission[] { return [...this.subs.values()].filter((s) => this.mine(s) && !this.pending.has(s.id) && !hasSupport(s) && changeOf(s.typeId)?.action !== "remove"); }
  /** How many store writes are on their way. */
  writesInFlight(): number { return this.inflight; }
  /** A store write: counted while on its way, after every write before it, and marking the tool's last change. */
  private writing<T>(fn: () => Promise<T>): Promise<T> {
    // nothing on its way: the write starts now (not a tick later); else after the last one
    const run = this.inflight === 0 ? fn() : this.chain.then(fn, fn);
    this.inflight++;
    this.lastChangeAt = Date.now();
    this.chain = run.catch(() => undefined);
    return run.finally(() => { this.inflight--; this.lastChangeAt = Date.now(); });
  }
  /** A gesture is under way (the room's poll waits, so it does not put the stored drawing back under the hand). */
  busy(): boolean { return !!(this.draft || this.reshape || this.move); }

  // ── routing ───────────────────────────────────────────────────────────
  private async routeLegs(waypoints: LatLon[], legs: (Leg | null)[], only?: number[], widthM = this.style.widthM): Promise<Leg[]> {
    const idx = only ?? waypoints.slice(1).map((_, i) => i);
    await Promise.all(idx.map(async (i) => {
      const a = waypoints[i], b = waypoints[i + 1];
      if (!a || !b) return;
      const leg = await this.deps.route(a, b, widthM, true);
      legs[i] = leg; this.routeStats.legs++; this.routeStats.totalMs += leg.ms;
    }));
    const out = legs.slice(0, waypoints.length - 1);
    if (out.some((l) => !l)) throw new Error("a leg of the line has no route");
    return out as Leg[];
  }
  coordsOf(legs: Leg[]): XYZ[] {
    const out: XYZ[] = [];
    legs.forEach((leg, i) => leg.points.forEach((p, j) => { if (i === 0 || j > 0) out.push(this.deps.toXYZ(p, p.z)); }));
    return out;
  }
  private inRegion(p: LatLon): boolean { const [x, y] = this.deps.toXYZ(p); return this.deps.inRegion(x, y); }
  private assertInRegion(p: LatLon): void { if (!this.inRegion(p)) throw new Error(OUTSIDE); }
  private metresBetween(a: LatLon, b: LatLon): number { const [ax, ay] = this.deps.toXYZ(a), [bx, by] = this.deps.toXYZ(b); return Math.hypot(ax - bx, ay - by); }

  // ── a path, pressed out on the ground ──────────────────────────────────
  /** Press: the path starts here (refused in the fog of war). */
  beginPath(p: LatLon): void {
    this.assertInRegion(p);
    this.draft = { waypoints: [p], legs: [], cursor: p };
    this.deps.onChange({ handles: true, chrome: true });
  }
  /** Drag: the path follows the surface's shortest way from the press point to here. */
  pathTo(p: LatLon): Promise<void> {
    const d = this.draft;
    if (!d) return this.pathRoutes.settled();
    d.cursor = p;
    if (!this.inRegion(p)) return this.pathRoutes.settled();
    this.deps.onChange({ handles: true });
    if (this.metresBetween(d.waypoints[0]!, p) < 0.5) return this.pathRoutes.settled();
    return this.pathRoutes.push(p);
  }
  private async routePath(p: LatLon): Promise<void> {
    const d = this.draft;
    if (!d) return;
    const start = d.waypoints[0]!;
    const [leg] = await this.routeLegs([start, p], [null]);
    if (this.draft !== d || !leg) return; // dropped (Escape) or replaced while routing
    d.waypoints = [start, p];
    d.legs = [leg];
    this.deps.onChange({ paint: true, handles: true });
  }
  /** Release: the line exists (two points), saved with its author's +. Null when nothing was routed. `label` names it in
   *  the history ("place a copy of Bus lane"); by default "draw Bus lane". */
  async endPath(label?: string): Promise<Submission | null> {
    if (this.deps.votesOnly?.()) { this.cancelDraft(); throw new Error(VOTES_ONLY); }
    const d = this.draft;
    if (!d) return null;
    await this.pathRoutes.settled();
    this.draft = null;
    const leg = d.legs[0];
    if (!leg || d.waypoints.length < 2 || d.waypoints[1]?.lat !== d.cursor?.lat || d.waypoints[1]?.lon !== d.cursor?.lon) { this.deps.onChange({ paint: true, handles: true, chrome: true }); return null; }
    const s = this.style;
    let sub: Submission = {
      id: newId(), kind: "line", typeId: s.typeId, widthM: s.widthM, color: s.color, ...(s.label ? { label: s.label } : {}),
      coords: this.coordsOf([leg]), waypoints: d.waypoints.map((w) => this.deps.toXYZ(w)), authorId: this.deps.authorId, votes: [], createdAt: Date.now(), note: null,
    };
    // a walk path being moved: the drawn line is where it would go
    const moving = this.movingThing;
    if (moving) { this.movingThing = null; sub = asMove(sub, moving, this.zAt(moving.x, moving.y)); }
    this.legCache.set(sub.id, [leg]);
    return this.putDown(sub, label ?? (moving ? lowerFirst(nameOf(sub)) : `draw ${plainName(sub)}`));
  }
  cancelDraft(): void { if (!this.draft) return; this.draft = null; this.deps.onChange({ paint: true, handles: true, chrome: true }); }

  // ── reshaping a line: bend its body, move a bend, extend an end ─────────
  /** What a grab at a local point of a line I may shape takes, with the same `toleranceM` as beginReshape: a
   *  waypoint within it, else the nearest node. Null for anything else. */
  nodeAt(subId: string, x: number, y: number, toleranceM = 0): Node | null {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "line" || !sub.waypoints || sub.waypoints.length < 2 || !this.shapeable(sub)) return null;
    return this.grabOf(sub, x, y, toleranceM);
  }
  /** What a grab at a point of a line takes: a waypoint within `toleranceM` (an end, or a bend), else the nearest node. */
  private grabOf(sub: Submission, x: number, y: number, toleranceM: number): Node {
    const wps = sub.waypoints!, n = wps.length;
    const dist = (w: XYZ) => Math.hypot(w[0] - x, w[1] - y);
    const near = (i: number): Node => ({ x: wps[i]![0], y: wps[i]![1], z: wps[i]![2], alongM: NaN, waypoint: i, leg: Math.min(i, n - 2) });
    const d0 = dist(wps[0]!), dn = dist(wps[n - 1]!);
    if (Math.min(d0, dn) <= toleranceM) return near(dn <= d0 ? n - 1 : 0);
    const bend = wps.slice(1, -1).findIndex((w) => dist(w) <= toleranceM);
    if (bend >= 0) return near(bend + 1);
    return nodeOnPath(sub.coords, wps, this.cutsOf(sub), x, y);
  }
  /** Grab a line I may shape: an end or a bend within `toleranceM` moves, anywhere else on its body makes a bend on
   *  the nearest node. Null when it is not mine to shape. */
  beginReshape(subId: string, p: LatLon, toleranceM: number): ReshapeKind | null {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "line" || !sub.waypoints || sub.waypoints.length < 2 || !this.shapeable(sub)) return null;
    const [x, y] = this.deps.toXYZ(p);
    const n = sub.waypoints.length;
    const waypoints = sub.waypoints.map((w) => this.deps.toLatLon(w));
    const legs: (Leg | null)[] = (this.legCache.get(sub.id) ?? this.splitLegs(sub)).slice();
    const node = this.grabOf(sub, x, y, toleranceM);
    let kind: ReshapeKind, index: number, changed: number[];
    if (node.waypoint === n - 1) { kind = "move-end"; index = n - 1; changed = [n - 2]; }
    else if (node.waypoint === 0) { kind = "move-start"; index = 0; changed = [0]; }
    else if (node.waypoint !== null) { kind = "move"; index = node.waypoint; changed = [index - 1, index]; }
    else {
      const leg = node.leg;
      kind = "bend"; waypoints.splice(leg + 1, 0, this.deps.toLatLon([node.x, node.y, node.z])); legs.splice(leg, 1, null, null); index = leg + 1; changed = [leg, leg + 1];
    }
    this.reshape = { subId, kind, base: sub, waypoints, legs, index, changed, moved: false, routedAt: null };
    if (this.selectedId !== subId) this.setSelection(subId);
    return kind;
  }
  /** Press an end's +: a new leg off that end, its far point following the drag. False when it is not mine to shape. */
  beginExtend(subId: string, end: "start" | "end"): boolean {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "line" || !sub.waypoints || sub.waypoints.length < 2 || !this.shapeable(sub)) return false;
    const waypoints = sub.waypoints.map((w) => this.deps.toLatLon(w));
    const legs: (Leg | null)[] = (this.legCache.get(sub.id) ?? this.splitLegs(sub)).slice();
    const n = waypoints.length;
    // the new point starts on the end itself, so a press let go without a drag adds nothing
    if (end === "end") { waypoints.push(waypoints[n - 1]!); legs.push(null); this.reshape = { subId, kind: "extend-end", base: sub, waypoints, legs, index: n, changed: [n - 1], moved: false, routedAt: null }; }
    else { waypoints.unshift(waypoints[0]!); legs.unshift(null); this.reshape = { subId, kind: "extend-start", base: sub, waypoints, legs, index: 0, changed: [0], moved: false, routedAt: null }; }
    if (this.selectedId !== subId) this.setSelection(subId);
    return true;
  }
  /** Drag: the grabbed point follows the cursor (a moved end on the NODE_STEP_M grid), and the legs either side of it
   *  re-route (the latest cursor only). */
  reshapeTo(p: LatLon): Promise<void> {
    const r = this.reshape;
    if (!r) return this.reshapeRoutes.settled();
    const q = r.kind === "move-start" || r.kind === "move-end" ? this.onGrid(p) : p;
    if (!this.inRegion(q)) return this.reshapeRoutes.settled();
    r.waypoints[r.index] = q;
    r.moved = true;
    return this.reshapeRoutes.push(q);
  }
  /** A point snapped to the NODE_STEP_M grid of local metres. */
  private onGrid(p: LatLon): LatLon {
    const [x, y] = this.deps.toXYZ(p), snap = (v: number) => Math.round(v / NODE_STEP_M) * NODE_STEP_M;
    return this.deps.toLatLon([snap(x), snap(y), 0]);
  }
  private async routeReshape(p: LatLon): Promise<void> {
    const r = this.reshape;
    if (!r) return;
    const wps = r.waypoints.slice();
    r.routedAt = null;
    const legs = await this.routeLegs(wps, r.legs, r.changed, r.base.widthM);
    r.routedAt = p;
    if (this.reshape !== r) return;
    this.subs.set(r.subId, { ...r.base, waypoints: wps.map((w) => this.deps.toXYZ(w)), coords: this.coordsOf(legs) });
    this.deps.onChange({ paint: true, handles: true });
  }
  /** Release: save the reshaped line (someone else's as a fork of mine); null (and the line as it was) when nothing
   *  moved or a leg found no route. A bend grabbed and let go without moving is removed; an end, nothing. */
  async endReshape(): Promise<Submission | null> {
    const r = this.reshape;
    if (!r) return null;
    await this.reshapeRoutes.settled();
    this.reshape = null;
    const restore = () => { this.subs.set(r.subId, r.base); this.deps.onChange({ paint: true, handles: true, chrome: true }); return null; };
    if (!r.moved) { restore(); return r.kind === "move" ? this.removeBend(r.subId, r.index) : null; }
    // the changed legs again if their last route was for another cursor (it failed, or never ran), else any leg still missing
    const stale = r.routedAt !== r.waypoints[r.index];
    let legs: Leg[];
    try { legs = await this.routeLegs(r.waypoints, r.legs, stale ? r.changed : r.legs.map((l, i) => (l ? -1 : i)).filter((i) => i >= 0), r.base.widthM); } catch (e) { this.deps.onError(e, "Routing the line"); return restore(); }
    const next: Submission = { ...r.base, waypoints: r.waypoints.map((w) => this.deps.toXYZ(w)), coords: this.coordsOf(legs) };
    const n = plainName(r.base);
    const label = r.kind === "bend" ? `bend ${n}` : r.kind === "move" ? `move a bend of ${n}` : r.kind === "move-start" ? `move the start of ${n}` : r.kind === "move-end" ? `move the end of ${n}` : `extend ${n}`;
    let saved: Submission;
    try { saved = await this.save(next, label); } catch (e) { restore(); throw e; }
    this.legCache.set(saved.id, legs);
    return saved;
  }
  /** Remove a bend (not an end) of a line I may shape: the path re-routes through its neighbours, and is saved (a fork,
   *  on someone else's). Null when there is no such bend, the line is not mine to shape or the route fails. */
  async removeBend(subId: string, index: number): Promise<Submission | null> {
    const sub = this.subs.get(subId);
    const wps = sub?.waypoints;
    if (!sub || !wps || sub.kind !== "line" || !this.shapeable(sub) || index <= 0 || index >= wps.length - 1) return null;
    const kept = wps.filter((_, i) => i !== index);
    const legs: (Leg | null)[] = (this.legCache.get(sub.id) ?? this.splitLegs(sub)).slice();
    legs.splice(index - 1, 2, null);
    let routed: Leg[];
    try { routed = await this.routeLegs(kept.map((w) => this.deps.toLatLon(w)), legs, [index - 1], sub.widthM); } catch (e) { this.deps.onError(e, "Routing the line"); return null; }
    const saved = await this.save({ ...sub, waypoints: kept, coords: this.coordsOf(routed) }, `remove a bend from ${plainName(sub)}`);
    this.legCache.set(saved.id, routed);
    return saved;
  }
  /** The reshape under way, for its kites: the line, its waypoints as they stand, and the one that follows the cursor. */
  reshaping(): { subId: string; kind: ReshapeKind; waypoints: LatLon[]; index: number } | null {
    const r = this.reshape;
    return r ? { subId: r.subId, kind: r.kind, waypoints: r.waypoints, index: r.index } : null;
  }
  /** The drawing a gesture under way holds (a reshape or a move), if any. */
  holding(): string | null { return this.reshape?.subId ?? this.move?.base.id ?? null; }
  cancelReshape(): void { const r = this.reshape; if (!r) return; this.reshape = null; this.subs.set(r.subId, r.base); this.deps.onChange({ paint: true, handles: true }); }
  /** Where each waypoint falls on the path: each looked for after the one before it, so a path that
   *  comes back near an earlier dot still cuts in order. */
  private cutsOf(sub: Submission): number[] {
    const wp = sub.waypoints ?? [];
    const idx: number[] = [];
    wp.forEach((w, i) => { idx.push(i === wp.length - 1 ? sub.coords.length - 1 : nearestIndex(sub.coords, w, idx[i - 1] ?? 0)); });
    return idx;
  }
  /** A stored line's path cut back into legs at its waypoints (so an edit re-routes only its neighbours). */
  splitLegs(sub: Submission): Leg[] {
    const idx = this.cutsOf(sub);
    return (sub.waypoints ?? []).slice(1).map((_, i) => ({
      points: sub.coords.slice(idx[i], (idx[i + 1] ?? 0) + 1).map((c): LatLonZ => ({ ...this.deps.toLatLon(c), z: c[2] })),
      lengthM: 0, ms: 0,
    }));
  }
  /** The checks' way through the same gestures: grab, drag once, release. */
  async bendLine(subId: string, grab: LatLon, to: LatLon): Promise<Submission> {
    if (this.beginReshape(subId, grab, 0.01) !== "bend") { this.cancelReshape(); throw new Error("the grab is not on the line's body"); }
    return this.finishGesture(to);
  }
  async moveBend(subId: string, index: number, to: LatLon): Promise<Submission> {
    const w = this.subs.get(subId)?.waypoints?.[index];
    if (!w || this.beginReshape(subId, this.deps.toLatLon(w), 0.01) !== "move") { this.cancelReshape(); throw new Error(`no bend ${index} to move`); }
    return this.finishGesture(to);
  }
  async moveEnd(subId: string, end: "start" | "end", to: LatLon): Promise<Submission> {
    const wps = this.subs.get(subId)?.waypoints;
    const w = end === "start" ? wps?.[0] : wps?.[wps.length - 1];
    if (!w || this.beginReshape(subId, this.deps.toLatLon(w), 0.01) !== `move-${end}`) { this.cancelReshape(); throw new Error(`cannot move the ${end}`); }
    return this.finishGesture(to);
  }
  async extendLine(subId: string, end: "start" | "end", to: LatLon): Promise<Submission> {
    if (!this.beginExtend(subId, end)) throw new Error(`cannot extend the ${end}`);
    return this.finishGesture(to);
  }
  private async finishGesture(to: LatLon): Promise<Submission> {
    await this.reshapeTo(to);
    const out = await this.endReshape();
    if (!out) throw new Error("the line did not change (outside the editable area, or no route)");
    return out;
  }

  // ── a placed shape: move, turn, resize ─────────────────────────────────
  /** Grab a point I may shape to move it; false otherwise (the camera pans instead). Grabbed at a point of the
   *  ground, it keeps its offset from that point as it moves, so it does not jump to the pointer. */
  beginMove(subId: string, grab?: LatLon): boolean {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "point" || !this.shapeable(sub)) return false;
    const c = sub.coords[0], g = grab ? this.deps.toXYZ(grab) : null;
    this.move = { base: sub, moved: false, offset: c && g ? [c[0] - g[0], c[1] - g[1]] : [0, 0] };
    if (this.selectedId !== subId) this.setSelection(subId);
    return true;
  }
  /** Drop a move under way: the shape goes back where it was, unsaved. */
  cancelMove(): void { const m = this.move; if (!m) return; this.move = null; this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); }
  /** Put a drawing back as it was before a quiet preview (a turn or a resize dropped with Escape). */
  restore(sub: Submission): void { this.subs.set(sub.id, sub); this.setSelection(sub.id); }
  moveTo(p: LatLon): void {
    const m = this.move;
    if (!m) return;
    // where the shape would stand, not where the pointer is: the editable area is the shape's to stay inside
    const g = this.deps.toXYZ(p), to = this.deps.toLatLon([g[0] + m.offset[0], g[1] + m.offset[1], g[2]]);
    if (!this.inRegion(to)) return;
    m.moved = true;
    this.subs.set(m.base.id, { ...m.base, coords: [this.deps.toXYZ(to)] });
    this.deps.onChange({ paint: true, handles: true });
  }
  async endMove(): Promise<Submission | null> {
    const m = this.move;
    if (!m) return null;
    this.move = null;
    const now = this.subs.get(m.base.id);
    if (!m.moved || !now) { this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); return null; }
    try { return await this.save(now, true); } catch (e) { this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); throw e; }
  }
  /** Turn the selected point (degrees clockwise from north, kept in [0, 360)); `quiet` previews without saving. */
  async setRotation(deg: number, quiet = false): Promise<void> {
    const sel = this.selected();
    if (!sel || sel.kind !== "point" || !this.shapeable(sel)) return;
    const next: Submission = { ...sel, rotationDeg: ((deg % 360) + 360) % 360 };
    if (quiet) { this.subs.set(next.id, next); this.deps.onChange({ paint: true, handles: true }); } else await this.save(next, true);
  }
  /** Name a create-your-own proposal (or any of mine): trimmed, at most 60 characters, empty clears it. */
  async setLabel(text: string): Promise<void> {
    const sel = this.selected();
    if (!sel || !this.shapeable(sel)) return;
    const label = text.trim().slice(0, 60) || null;
    if ((sel.label ?? null) === label) return;
    await this.save({ ...sel, label }, true);
  }

  // ── putting down, confirming, discarding and saving ────────────────────
  /** A new drawing goes down and is saved at once with its author's +: shown (as a ghost) and selected while the
   *  write is on its way (choosing something else meanwhile does not stop it). A save that fails keeps it on the map,
   *  not saved yet, and tries again (the promise resolves with the local copy); a 4xx drops it and rejects. */
  private async putDown(sub: Submission, label = `place ${plainName(sub)}`): Promise<Submission> {
    const before = this.selNow();
    this.subs.set(sub.id, sub);
    this.pending.add(sub.id);
    this.mode = "select";
    this.setSelection(sub.id);
    const done = this.confirm(sub);
    this.rememberWrite(done, label, (s) => this.withSel<Extract<Recipe, { t: "place" }>>({ t: "place", id: s.id, typeId: s.typeId }, before),
      { kind: "place", ids: [sub.id], fade: { id: sub.id, undo: "out", redo: "in" } });
    // a new placement ends any suggestion on screen, and may offer one of its own once it has landed
    this.dismissSuggestion();
    this.latestPlacement = sub.id;
    if (this.deps.suggest && sub.kind === "point" && !isChange(sub)) void done.then((saved) => { if (!this.isUnsaved(saved) && this.subs.has(saved.id)) this.offerInstead(saved); }, () => undefined);
    return done;
  }
  private async changePlacement(id: string, active: boolean): Promise<void> {
    const result = await this.writing(() => this.deps.store.placement!(id, active));
    this.subs.set(id, result.submission); this.stored.set(id, result.submission);
    this.setMyPhase(result.phase);
    if (active) this.setSelection(id);
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
  }
  /** Drop a drawing whose first save failed or was withdrawn before it landed. */
  private discardPending(id: string): void {
    this.pending.delete(id);
    this.unsaved.delete(id);
    this.subs.delete(id);
    this.legCache.delete(id);
    this.unselect(id);
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** Save a drawing put down: the store casts its author's + in the same write, and it stands on the map for everyone.
   *  A failure keeps it (marked not saved yet) and schedules a retry, unless the store refused it (a 4xx). */
  private async confirm(sub: Submission): Promise<Submission> {
    let saved: Submission;
    try { saved = await this.writing(() => this.deps.store.add(sub)); } catch (e) {
      if (!this.pending.has(sub.id)) return this.subs.get(sub.id) ?? sub; // withdrawn, or landed by another way, meanwhile
      if (permanentFailure(e)) { this.discardPending(sub.id); throw e; }
      this.unsaved.set(sub.id, e instanceof Error ? e.message : String(e));
      this.scheduleRetry();
      this.deps.onChange({ handles: true, chrome: true });
      return this.subs.get(sub.id) ?? sub;
    }
    return this.landed(sub, saved);
  }
  /** The store took a drawing put down: it is saved. The local copy's changes made meanwhile (a note typed, a turn)
   *  stay on screen and are saved after it. */
  private async landed(sub: Submission, saved: Submission): Promise<Submission> {
    this.pending.delete(sub.id);
    this.unsaved.delete(sub.id);
    this.retryWait = RETRY_FIRST_MS;
    madeHere(saved.id);   // it stays on the final map for whoever added it (40/16)
    this.placed(saved);
    const local = this.subs.get(sub.id);
    const legs = this.legCache.get(sub.id);
    if (sub.id !== saved.id) { this.subs.delete(sub.id); this.legCache.delete(sub.id); if (legs) this.legCache.set(saved.id, legs); }
    const changed = local && local !== sub && !sameDrawing(local, saved) ? { ...local, id: saved.id, authorId: saved.authorId, authorName: saved.authorName, votes: saved.votes, createdAt: saved.createdAt } : null;
    this.stored.set(saved.id, saved);
    this.subs.set(saved.id, changed ?? saved);
    this.ids = this.ids.map((x) => (x === sub.id ? saved.id : x));
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, selection: true });
    if (changed) return this.save(changed);
    return saved;
  }
  private scheduleRetry(): void {
    if (this.retryTimer || !this.unsaved.size) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.retrySaves(); }, this.retryWait);
    this.retryWait = Math.min(RETRY_MAX_MS, this.retryWait * 2);
  }
  /** Try again to save every drawing whose save failed (the app calls it on `online` and after a poll that answered;
   *  the tool itself with backoff). Each is saved as it stands now, changes made meanwhile included. */
  async retrySaves(): Promise<void> {
    if (this.retryingNow) return;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.retryingNow = true;
    try {
      for (const id of [...this.unsaved.keys()]) {
        const local = this.subs.get(id);
        if (!local || !this.pending.has(id)) { this.unsaved.delete(id); continue; }
        try { await this.confirm(local); } catch (e) { this.deps.onError(e, "Saving the proposal"); }
      }
    } finally { this.retryingNow = false; }
  }
  /** Take my + back from the selection (`dir` 0), or switch it to my − (`dir` −1, the card's − on mine: one vote
   *  through the store, one entry whose undo puts the + back): with no + left on it the drawing is hidden (kept in
   *  the store) and unselected; with others still for it only my vote changes. A drawing not saved yet is dropped
   *  here, with no store call. Either way Undo puts the + back, whenever it is pressed while this is the step to undo: it is an entry of the history (the bar's Undo and the notice's shortcut, `undoWithdraw`, are one). Null when nothing of mine
   *  is selected. The map shows it at once as it will stand (a slow answer left it selected and shown for seconds); a
   *  store that refuses puts it back as it was, selected again if nothing else is. */
  async withdrawSelected(dir: 0 | -1 = 0): Promise<Submission | null> {
    const sel = this.selected();
    if (!sel || !this.editable(sel)) return null;
    const before = this.selNow(), dropping = this.pending.has(sel.id), n = plainName(sel);
    const done = this.withdraw(sel, dir);
    const mark = this.lastWithdrawn;
    const entry = this.rememberWrite(done, dropping ? `drop ${n}` : dir === -1 ? voteLabel(-1, n) : `take your + back from ${n}`, () => {
      const rec = this.withSel<Extract<Recipe, { t: "withdraw" }>>({ t: "withdraw", id: sel.id, dir }, before);
      if (dropping) this.heldUnsaved.set(rec, sel);
      return rec;
    }, { kind: "vote", ids: [sel.id] });
    if (mark && this.lastWithdrawn === mark) mark.entry = entry;
    return done;
  }
  /** Take my + back from a drawing of mine, or (`dir` −1) cast my − in its place (withdrawSelected's work, and Undo's
   *  of a placement): hidden with no + left, dropped when not saved yet. */
  private async withdraw(sel: Submission, dir: 0 | -1 = 0): Promise<Submission | null> {
    if (this.pending.has(sel.id)) {
      // the notice's Undo is for this viewer's own −, not an undo or redo replaying one
      if (!this.history.replaying) this.lastWithdrawn = { sub: sel, wasUnsaved: true };
      this.discardPending(sel.id);
      return sel;
    }
    const without = { ...sel, votes: [...sel.votes.filter((v) => v.voterId !== this.deps.voterId), ...(dir === -1 ? [{ voterId: this.deps.voterId, dir: -1 as const }] : [])] };
    this.subs.set(sel.id, without);
    if (!hasSupport(without) && this.selectedId === sel.id) this.setSelection(null);
    // Undo works from now (the notice shows before the store answers): its + is written after this withdrawal
    const mark = { sub: sel, wasUnsaved: false };
    if (!this.history.replaying) this.lastWithdrawn = mark;
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
    let saved: Submission;
    try { saved = await this.writing(() => this.deps.store.vote(sel.id, this.deps.voterId, dir)); } catch (e) {
      if (this.lastWithdrawn === mark) this.lastWithdrawn = null;
      if (this.subs.get(sel.id) === without) this.subs.set(sel.id, sel);
      if (this.selectedId === null) this.setSelection(sel.id);
      this.deps.onChange({ paint: true, chrome: true, submissions: true });
      throw e;
    }
    this.keep(saved);
    if (this.lastWithdrawn === mark) this.lastWithdrawn = Object.assign(mark, { sub: saved });
    if (!hasSupport(saved) && this.selectedId === sel.id) this.setSelection(null);
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
    return saved;
  }
  /** Put back the + just taken (or the unsaved drawing just dropped); false when something was done after it (the
   *  history's Undo goes back in order) or there is nothing to undo. No time limit (Eric, 11/21). */
  async undoWithdraw(): Promise<boolean> {
    const w = this.lastWithdrawn;
    if (!w) return false;
    this.lastWithdrawn = null;
    // the history's own undo, while the withdrawal is still the last action (the notice's Undo and ↶ are one)
    if (w.entry !== undefined) {
      if (!w.entry || this.history.top() !== w.entry) return false;
      return (await this.history.undo()).did === "done";
    }
    if (w.wasUnsaved) { await this.putDown(w.sub); return true; }
    await this.showAgain(w.sub.id);
    return true;
  }
  /** Cast my + on a drawing of mine again (a hidden one comes back on the map), and select it. */
  async showAgain(id: string): Promise<void> {
    const before = this.selNow();
    const done = this.writing(() => this.deps.store.vote(id, this.deps.voterId, 1)).then((saved) => {
      this.keep(saved);
      this.setSelection(id);
      this.deps.onChange({ paint: true, chrome: true, submissions: true });
    });
    this.rememberWrite(done, `show ${this.nameOfId(id)} again`, () => this.withSel<Extract<Recipe, { t: "show" }>>({ t: "show", id }, before), { kind: "vote", ids: [id] });
    await done;
  }
  /** Swap the store under the tool (the votes API answered after a start without it): every drawing of mine kept in
   *  the old store with a + goes to the new one as my own, with my +, as a save to retry; the rest is dropped (the
   *  app absorbs the new store's list after). */
  async setStore(next: { store: SubmissionStore; authorId: string; voterId: string }): Promise<void> {
    const was = this.deps.authorId;
    this.deps.store = next.store; this.deps.authorId = next.authorId; this.deps.voterId = next.voterId;
    for (const s of [...this.subs.values()]) {
      if (this.pending.has(s.id)) continue; // not saved anywhere yet: it goes with the retries as it is
      if (s.authorId !== was || !hasSupport(s)) { this.subs.delete(s.id); this.stored.delete(s.id); this.legCache.delete(s.id); this.unselect(s.id); continue; }
      this.subs.set(s.id, { ...s, authorId: next.authorId, authorName: undefined, votes: [], othersVoted: undefined });
      this.stored.delete(s.id);
      this.pending.add(s.id);
      this.unsaved.set(s.id, "not saved yet");
    }
    for (const s of this.subs.values()) if (this.pending.has(s.id) && s.authorId === was) this.subs.set(s.id, { ...s, authorId: next.authorId });
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, selection: true });
    await this.retrySaves();
  }
  /** The store's word on a drawing: shown, and kept as it stands in the store. */
  private keep(s: Submission): void { this.subs.set(s.id, s); this.stored.set(s.id, s); }
  /** Save a change to a drawing: mine with no other votes in place, otherwise as a new drawing of mine (a fork); a change that leaves
   *  it as the store has it writes nothing. */
  async save(sub: Submission, record?: string | true, kind: ActionKind = "edit"): Promise<Submission> {
    // a drawing still on its way to the store is shaped here, and saved once it lands
    if (this.pending.has(sub.id)) { this.subs.set(sub.id, sub); this.deps.onChange({ paint: true, handles: true, chrome: true }); return sub; }
    const was = this.stored.get(sub.id);
    if (was && sameDrawing(was, sub)) { this.subs.set(was.id, was); this.deps.onChange({ paint: true, handles: true, chrome: true }); return was; }
    // `record` (this viewer's own edit, by its words or `true` to word it from the change) puts one entry in the history
    const label = record && was ? (record === true ? editLabel(was, sub) : record) : null;
    const before = this.selNow();
    if (!this.mine(sub) || this.othersVoted(this.stored.get(sub.id) ?? sub)) {
      const made = this.fork(sub);
      // a fork: Undo hides my version (my + taken back) and selects theirs; Redo shows mine again
      if (label) this.rememberWrite(made, label, (f) => this.withSel<Extract<Recipe, { t: "show" }>>({ t: "show", id: f.id }, before), { kind: "place", ids: [sub.id] });
      return made;
    }
    const done = this.writing(() => this.deps.store.update(sub)).catch(async (e: unknown) => {
      // A vote arrived since our last poll (including during a gesture or a queued write).
      if (!(e instanceof HttpError) || e.status !== 409 || !e.message.includes("others have voted")) throw e;
      // Refresh the original's votes when possible; a failed read must not lose the proposed change.
      try { const fresh = (await this.deps.store.list()).find(s => s.id === sub.id); if (fresh) this.keep(fresh); } catch { /* the fork can still be saved */ }
      return this.fork(sub);
    }).then((saved) => {
      if (!this.pending.has(saved.id)) this.keep(saved);
      this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true });
      return saved;
    });
    if (label && was) this.rememberWrite(done, label, (saved) => saved.id !== sub.id ? this.withSel<Extract<Recipe, { t: "show" }>>({ t: "show", id: saved.id }, before) : this.withSel<Extract<Recipe, { t: "edit" }>>({ t: "edit", id: saved.id, was: changedFields(was, saved), saved: changedFields(saved, was) }, before), { kind, ids: [sub.id] });
    return done;
  }
  /** Undo or redo an edit: the fields that differ between `from` and `to` set to `to`'s on the drawing as it stands,
   *  saved as an ordinary change (a PUT), and the selection put back. */
  private async repatch(id: string, from: Submission, to: Submission, sel: Sel): Promise<Replayed> {
    const now = this.subs.get(id);
    if (!now) return "gone";
    const next: Record<string, unknown> = { ...now };
    for (const k of EDIT_FIELDS) if (differs(from, to, k)) next[k] = to[k];
    this.legCache.delete(id);
    await this.save(next as unknown as Submission);
    this.reselect(sel);
    return "done";
  }
  /** Someone else's drawing, changed: theirs goes back as the store has it, and the change is saved as a new drawing
   *  of mine with my + (my own note comes along; theirs stays theirs), selected in its place. A change made while that fork is on its
   *  way goes to the fork once it lands. */
  private async fork(changed: Submission): Promise<Submission> {
    const under = this.forking.get(changed.id);
    if (under) {
      const original = this.stored.get(changed.id);
      const f = await under;
      // Apply only this edit's fields: a note typed while a turn saves must keep both changes.
      const next: Record<string, unknown> = { ...f };
      for (const k of EDIT_FIELDS) if (!original || differs(changed, original, k)) next[k] = changed[k];
      if (!this.mine(changed)) next.note = f.note;
      return this.save(next as unknown as Submission);
    }
    const made = this.forkNow(changed);
    this.forking.set(changed.id, made);
    try { return await made; } finally { this.forking.delete(changed.id); }
  }
  private async forkNow(changed: Submission): Promise<Submission> {
    const original = this.stored.get(changed.id);
    if (original) this.subs.set(original.id, original);
    if (this.deps.votesOnly?.()) { this.deps.onChange({ paint: true, handles: true }); throw new Error(VOTES_ONLY); }
    const copy: Submission = { ...changed, id: newId(), authorId: this.deps.authorId, authorName: undefined, votes: [], createdAt: Date.now(), note: this.mine(changed) ? changed.note : null, othersVoted: undefined, forkedFrom: changed.id };
    this.subs.set(copy.id, copy);
    this.pending.add(copy.id);
    const saved = await this.confirm(copy); // use the placement queue if the first save cannot reach the API
    this.selectedId = saved.id;
    this.deps.onForked?.(saved);
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, selection: true });
    return saved;
  }
  /** Place the armed preset at a point, at the placement turn (refused in the fog of war): saved with my + and selected.
   *  With a thing being moved, the placement is its move: the thing's size at the point, from where it stands today. */
  async placeDot(p: LatLon, label?: string): Promise<Submission> {
    if (this.deps.votesOnly?.()) throw new Error(VOTES_ONLY);
    this.assertInRegion(p);
    const moving = this.movingThing;
    if (moving) {
      this.movingThing = null;
      const move: Submission = { ...moveOf(moving, this.deps.toXYZ(p), this.zAt(moving.x, moving.y), this.deps.authorId), rotationDeg: this.placeTurnDeg };
      return this.putDown(move, lowerFirst(nameOf(move)));
    }
    const s = this.style;
    const sub: Submission = {
      id: newId(), kind: "point", typeId: s.typeId, widthM: isFixedSize(s.typeId) ? TYPES_BY_ID.get(s.typeId)?.defaultWidthM ?? s.widthM : s.widthM, shape: s.shape, color: s.color, rotationDeg: this.placeTurnDeg, ...(s.label ? { label: s.label } : {}),
      coords: [this.deps.toXYZ(p)], authorId: this.deps.authorId, votes: [], createdAt: Date.now(), note: null,
    };
    return this.putDown(sub, label);
  }

  // ── what is there: a thing selected, its removal, its move ──────────────
  /** The surface height at a local point (through the deps' lat/lon). */
  private zAt(x: number, y: number): number { return this.deps.toXYZ(this.deps.toLatLon([x, y, 0]))[2]; }
  /** Select a thing already on the board (or none): the drawing selection goes; its panel offers Remove and Move. */
  selectExisting(t: Thing | null): void {
    this.dismissSuggestion();
    this.ids = [];
    this.selectedThing = t;
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** My − on the selected thing (voteOnThing), its removal made if there is none; the thing stays selected. Refused
   *  outside the editable area. (The checks' handle; the card's − does the same.) */
  async proposeRemoval(): Promise<Submission> {
    const t = this.selectedThing;
    if (!t) throw new Error("nothing that is there is selected");
    if (!this.deps.inRegion(t.x, t.y)) throw new Error(OUTSIDE);
    return (await this.voteOnThing(t, -1))!;
  }
  /** The removal a vote on a thing goes to: its remove-<kind> (hidden ones too), the one with the most votes (then the
   *  first made) when several were made; null when none is. */
  removalFor(t: Pick<Thing, "kind" | "id">): Submission | null {
    let best: Submission | null = null;
    for (const s of this.subs.values()) {
      if (s.typeId !== `remove-${t.kind}` || s.existing?.id !== t.id) continue;
      if (!best || s.votes.length > best.votes.length || (s.votes.length === best.votes.length && s.createdAt < best.createdAt)) best = s;
    }
    return best;
  }
  /** My vote on a thing as its card shows it: +1 keep it (my − on its removal), −1 remove it (my +), 0 none. */
  thingVote(t: Pick<Thing, "kind" | "id">): -1 | 0 | 1 {
    const r = this.removalFor(t), v = r ? this.myVoteOn(r) : 0;
    return v === 1 ? -1 : v === -1 ? 1 : 0;
  }
  /** Whether removing a thing leads (more for removing it than for keeping it): its removal is drawn, its tag says so. */
  removalLeads(t: Pick<Thing, "kind" | "id">): boolean { const r = this.removalFor(t); return !!r && removalLeadsOn(r); }
  /** Vote on a thing that is there: +1 keep it, −1 remove it, 0 take my vote back. The vote is stored on the thing's
   *  remove-<kind> (+ there is −1, − is +1). With no removal yet, the first vote makes it: the store saves a new drawing
   *  with its author's +, which on a removal means "remove it", so a keep sets my vote to −1 at once, in the same flow.
   *  Withdrawing leaves a removal with no votes hidden, never deleted. Nothing changes the selection. */
  async voteOnThing(t: Thing, dir: 1 | -1 | 0): Promise<Submission | null> {
    const before = this.thingVotes.get(t.id);
    const was = this.thingVote(t), sel = this.selNow(), n = thingName(t);
    const run = (before ? before.catch(() => null) : Promise.resolve(null)).then(() => this.voteOnThingNow(t, dir));
    this.thingVotes.set(t.id, run);
    if (was !== dir) this.rememberWrite(run, dir === 1 ? `vote to keep ${n}` : dir === -1 ? `vote to remove ${n}` : `take your vote on ${n} back`,
      () => this.withSel<Extract<Recipe, { t: "thing" }>>({ t: "thing", thing: t as unknown as Extract<Recipe, { t: "thing" }>["thing"], was, dir }, sel), { kind: "vote" });
    try { return await run; } finally { if (this.thingVotes.get(t.id) === run) this.thingVotes.delete(t.id); }
  }
  private async voteOnThingNow(t: Thing, dir: 1 | -1 | 0): Promise<Submission | null> {
    const onRemoval: 1 | -1 | 0 = dir === 1 ? -1 : dir === -1 ? 1 : 0;
    let r = this.removalFor(t);
    if (!r) {
      if (dir === 0) return null;
      if (!this.deps.inRegion(t.x, t.y)) throw new Error(OUTSIDE);
      r = await this.writing(() => this.deps.store.add(removalOf(t, this.deps.authorId, (x, y) => this.zAt(x, y))));
      // kept, but not drawn yet: with a keep to follow, the author's + must never show as a removal
      this.keep(r);
      if (onRemoval === 1) { this.deps.onChange({ paint: true, chrome: true, submissions: true }); return r; }
    } else if (this.myVoteOn(r) === onRemoval) return r;
    const id = r.id;
    const cast = () => this.writing(() => this.deps.store.vote(id, this.deps.voterId, onRemoval));
    // a keep that fails right after the removal was made would leave my + (remove) standing: one more try
    const saved = await cast().catch(() => cast());
    this.keep(saved);
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
    return saved;
  }
  /** Propose to move the selected thing: Place (or Draw path, for a walk path) is armed with the thing's own size and the
   *  move-<kind> type; the next placement is its move. */
  beginMoveExisting(): void {
    const t = this.selectedThing;
    if (!t || this.deps.votesOnly?.()) return;
    this.selectedThing = null;
    this.movingThing = t;
    const typeId = `move-${t.kind}`;
    this.mode = t.path ? "path" : "place";
    this.style = { typeId, widthM: 2 * t.radiusM, shape: "circle", color: TYPES_BY_ID.get(typeId)?.color ?? this.style.color };
    this.placeTurnDeg = 0;
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** Turn the placement to come (the ghost turns with it), by `deg` clockwise. */
  turnPlacement(deg: number): void {
    this.placeTurnDeg = (((this.placeTurnDeg + deg) % 360) + 360) % 360;
    this.deps.onChange({ handles: true });
  }
  /** Resize the placement to come (the ghost with it) by a factor, within the point limits: the pinch over the ghost. */
  resizePlacement(factor: number): void {
    if (isFixedSize(this.style.typeId)) return;
    this.style.widthM = clampWidth("point", this.style.widthM * factor, this.style.typeId);
    this.deps.onChange({ handles: true, chrome: true });
  }
  /** Resize the selected place by a factor (the pinch over it); `quiet` previews without saving. */
  resizeSelection(factor: number, quiet = false): Promise<void> {
    const sel = this.selected();
    if (!sel || sel.kind !== "point" || isFixedSize(sel.typeId)) return Promise.resolve();
    return this.setStyle({ widthM: sel.widthM * factor }, quiet);
  }

  /** The selected place's width and length, and its centre (an edge of its box dragged: the opposite edge stays);
   *  `quiet` previews without saving. A square only: a circle has no length. */
  async setExtent(e: { widthM: number; lengthM: number; centre: [number, number] | null }, quiet = false): Promise<void> {
    const sel = this.selected();
    if (!sel || sel.kind !== "point" || sel.shape !== "square" || !this.sizeable(sel) || isChange(sel)) return;
    // each side held to the type (the largest for both, the smallest for the longer one: 10's clampSide)
    const widthM = clampSide("point", sel.typeId, e.widthM, e.lengthM), lengthM = clampSide("point", sel.typeId, e.lengthM, widthM);
    const coords: XYZ[] = e.centre ? [this.deps.toXYZ(this.deps.toLatLon([e.centre[0], e.centre[1], 0]))] : sel.coords;
    const next: Submission = { ...sel, widthM, lengthM, coords };
    this.style.widthM = widthM;
    if (quiet) { this.subs.set(next.id, next); this.deps.onChange({ paint: true, handles: true }); } else await this.save(next, true);
  }

  // ── the flight and the fade of an undo or a redo ──────────────────────
  /** The camera hook (86's flyTo, wired by the front door) and whether motion is reduced (the page's setting). With no hook,
   *  or under reduced motion, an undo or a redo is only applied. */
  setFlight(fly: Flight | null, reduced: () => boolean = prefersReducedMotion): void { this.flight = fly; this.reducedMotion = reduced; }
  private animates(): boolean { return !!this.flight && !this.reducedMotion(); }
  /** Keep a proposal on the map (going out) or off it (coming in) until `playOutcome` has flown to it. */
  private linger(sub: Submission, how: FadeHow): void {
    if (!this.animates()) return;
    this.dropLinger(sub.id);
    const timer = setTimeout(() => this.dropLinger(sub.id), LINGER_MAX_MS);
    this.lingering.set(sub.id, { sub, how, t0: null, timer });
  }
  private dropLinger(id: string): void {
    const l = this.lingering.get(id);
    if (!l) return;
    clearTimeout(l.timer);
    this.lingering.delete(id);
    this.deps.onChange({ paint: true, handles: true, chrome: true });
  }
  /** What an undo or a redo found, shown: the camera flies to the proposals, then the one that came or went fades. The
   *  change is already applied (at the press), so a touch that stops the flight leaves it done: no fade, and "still". */
  async playOutcome(out: Outcome): Promise<"flown" | "still"> {
    if (out.did !== "done" || !this.animates() || !out.ids?.length) { this.dropLingers(); return "still"; }
    let landed = false;
    try { landed = (await this.flight!(out.ids)).landed; } catch { landed = false; }
    const l = out.fade ? this.lingering.get(out.fade.id) : undefined;
    if (!landed) { this.dropLingers(); return "still"; }
    if (l) {
      l.t0 = Date.now();
      while (Date.now() - l.t0 < FADE_MS && this.lingering.get(out.fade!.id) === l) {
        this.deps.onChange({ paint: true, handles: true });
        await new Promise<void>((r) => setTimeout(r, 16));
      }
    }
    this.dropLingers();
    return "flown";
  }
  private dropLingers(): void { for (const id of [...this.lingering.keys()]) this.dropLinger(id); }

  // ── my phase: active lifetime placements ──────────────────────────
  /** My phase now (from /api/me at start, then each placement's phase + 1); explicit Undo can lower it. */
  myPhase(): number { return this.phaseNow; }
  setMyPhase(n: number): void {
    if (n === this.phaseNow) return;
    this.phaseNow = Math.max(0, n);
    this.deps.onPhase?.(n);
  }
  /** What /api/me said (asked at `askedAt`): the turn and the placements the API counts for me. It is the truth about
   *  anything done before it was asked (another tab's Undo, an account's earlier placements) but says nothing of a
   *  placement made after, or still on its way: that answer would set the turn back below the one just placed (Eric,
   *  11/21: place, remove, place "did not advance the turn"). A stale answer is dropped whole; the next poll asks again. */
  absorbMe(me: { phase: number; placementIds?: readonly string[] }, askedAt: number): boolean {
    if (this.inflight > 0 || this.lastChangeAt >= askedAt) return false;
    this.setMyPhase(me.phase);
    this.setPlacements(me.placementIds ?? []);
    return true;
  }
  /** A placement landed in phase `saved.phase`: I am in the next one. */
  private placed(saved: Submission): void { if (saved.phase !== undefined && changeOf(saved.typeId)?.action !== "remove") this.setMyPhase(Math.max(this.phaseNow, saved.phase + 1)); }

  // ── joint votes: conditional + on the members of a set of proposals ───
  /** The joints the store knows (the last list absorbed, and the ones made here since). */
  joints(): readonly Joint[] { return this.jointList; }
  /** Take the store's list of joints as the truth (every poll). */
  absorbJoints(list: readonly Joint[]): void {
    if (JSON.stringify(list) === JSON.stringify(this.jointList)) return;
    this.jointList = [...list];
    this.refreshLinkedSupport();
  }
  private refreshLinkedSupport(): void {
    const counts = new Map<string, Set<string>>();
    for (const j of this.jointList) for (const v of j.votes) {
      const users = counts.get(v.submissionId) ?? new Set<string>();
      users.add(v.voterId); counts.set(v.submissionId, users);
    }
    for (const [id, sub] of this.subs) this.subs.set(id, { ...sub, conditionalVotes: counts.get(id)?.size ?? 0 });
    this.deps.onChange({ chrome: true, joints: true, paint: true });
  }
  private keepJoint(j: Joint): void {
    const i = this.jointList.findIndex((x) => x.id === j.id);
    if (i >= 0) this.jointList[i] = j; else this.jointList.push(j);
    this.refreshLinkedSupport();
  }
  /** Link both votes in one write, preserving the former votes for Undo (the one write also withdraws my separate + on each: the
   *  API deletes my direct votes in the same transaction that casts the joint ones, the turn does not move), then select the
   *  two, mine first, as a click on the linked proposal would: the page opens the linked view on two selected ids (Eric, 11/21:
   *  "selecting the two objects, and opening that linked proposal"). A link that fails selects nothing. */
  async linkVote(mineId: string, targetId: string): Promise<void> {
    const link = this.deps.store.link;
    if (!link) throw new Error("Linking votes needs an updated votes API");
    const ids = [mineId, targetId];
    if (ids.some(id => !this.subs.has(id))) throw new Error("That proposal is no longer available");
    const before = ids.map(id => this.subs.get(id)?.votes.find(v => v.voterId === this.deps.authorId)?.dir ?? 0);
    const prior = this.jointList.find(j => j.members.length === 2 && ids.every(id => j.members.includes(id)));
    const had = new Set(prior?.votes.filter(v => v.voterId === this.deps.authorId).map(v => v.submissionId));
    const done = this.applyLink(mineId, targetId);
    this.rememberWrite(done, "link your votes", (result) => ({ t: "link", mineId, targetId, jointId: result.joint.id, had: [...had], before }), { kind: "joint-vote", ids });
    await done;
    this.setSelectionTo(ids);
  }
  /** The offer's other answer (Eric, 11/21: "downvote downvotes the existing proposal, and selects that one"): my − on the proposal
   *  it was placed on or near, one step of the history (Undo takes it off), then that proposal alone selected, which opens its view. */
  async downvoteNearby(targetId: string): Promise<void> {
    await this.voteOn(targetId, -1);
    this.selectIds([targetId]);
  }
  /** The one write of a link: both votes tied to each other; the suggestion it answers goes. */
  private async applyLink(mineId: string, targetId: string) {
    const link = this.deps.store.link;
    if (!link) throw new Error("Linking votes needs an updated votes API");
    const result = await this.writing(() => link.call(this.deps.store, mineId, targetId));
    this.subs.set(result.mine.id, result.mine); this.subs.set(result.target.id, result.target);
    this.keepJoint(result.joint); this.dismissSuggestion();
    this.deps.onChange({ submissions: true, chrome: true, paint: true, handles: true });
    return result;
  }
  /** Vote together: the joint of exactly `ids` is made if needed; conditional votes remain distinct from direct ones. */
  async voteJoint(ids: readonly string[], members: readonly string[], dir: 1 | 0): Promise<void> {
    this.dismissSuggestion();
    const joint = await this.writing(() => this.deps.store.saveJoint(ids));
    this.keepJoint(joint);
    const had = new Set(joint.votes.filter((v) => v.voterId === this.deps.authorId).map((v) => v.submissionId));
    const changed = [...new Set(members)].filter((id) => (dir === 1) !== had.has(id));
    if (!changed.length) return;
    const done = this.writing(() => this.deps.store.voteJoint(joint.id, changed, dir)).then((j) => { this.keepJoint(j); });
    this.rememberWrite(done, dir === 1 ? `vote for ${ids.length} together` : `take back your vote for ${changed.length} of ${ids.length} together`,
      () => ({ t: "joint", jointId: joint.id, ids: [...ids], changed, dir }), { kind: "joint-vote", ids: [...ids] });
    await done;
  }

  // ── "Vote for this instead": the suggestion, and the take ─────────────
  /** The placement made last: a late save of an older one does not put its offer over a newer placement's. */
  private latestPlacement: string | null = null;
  /** A placement landed: offer the nearest proposal near it that someone is for (and this visitor's turn lets them see), that one
   *  only (Eric, 11/23: new suggestions replace the old ones, not a backlog to X out one after another). It replaces any offer on screen. */
  private offerInstead(saved: Submission): void {
    const mineNow = this.subs.get(saved.id);
    if (!mineNow || !hasSupport(mineNow) || saved.id !== this.latestPlacement) return;
    const [first] = suggestionsFor(mineNow, this.eligibleRows(), [this.deps.authorId, this.deps.voterId], Date.now());
    if (!first) return;
    this.setSuggestion(first);
  }
  /** Whether an offer still holds: both proposals are here and mine is still for, the other is still for, seen by this visitor's
   *  turn and not voted for by me. */
  private offerHolds(o: Suggestion): boolean {
    const mineNow = this.subs.get(o.mineId), target = this.subs.get(o.targetId);
    if (!mineNow || !target || !hasSupport(mineNow) || !hasSupport(target) || this.pending.has(o.mineId)) return false;
    if (target.votes.some((v) => (v.voterId === this.deps.voterId || v.voterId === this.deps.authorId) && v.dir === 1)) return false;
    return this.eligibleRows().some((s) => s.id === o.targetId);
  }
  /** The offer on screen goes when it no longer holds (the other proposal is gone, or I have voted for it, or mine is not for any more):
   *  the page looks at every change of the proposals. One that holds stays. */
  checkSuggestion(): void { const s = this.suggestion; if (s && !this.offerHolds(s)) this.dismissSuggestion(); }
  private setSuggestion(offer: Suggestion | null, restored = false): void {
    if (this.suggestionTimer) { clearTimeout(this.suggestionTimer); this.suggestionTimer = null; }
    const s = offer && { ...offer, expiresAt: Date.now() + SUGGEST_MS };   // the 12 s run from now, whenever it was worked out
    this.suggestion = s;
    if (s) this.suggestionTimer = setTimeout(() => { this.suggestionTimer = null; this.dismissSuggestion(); }, SUGGEST_MS);
    this.deps.onSuggestion?.(s, restored);
    this.deps.onChange({ paint: true, handles: true, chrome: true });
  }
  /** The offer on screen as a reload can keep it (06), or null when there is none. */
  keptOffer(now = Date.now()): Offer | null {
    const s = this.suggestion;
    return s ? { mineId: s.mineId, targetId: s.targetId, distanceM: s.distanceM, targetVotes: s.targetVotes, savedAt: now } : null;
  }
  /** Put the offer a reload kept back on screen, for a full SUGGEST_MS again, when it still holds: not old, both proposals
   *  still here, mine still supported, and the same other one still what the rules would offer (so one I have voted
   *  for meanwhile is not offered). Whatever else it is (a value that is no offer) restores nothing. */
  restoreOffer(raw: unknown, now = Date.now()): boolean {
    const offer = readOffer(raw);
    if (!offer || this.suggestion || now - offer.savedAt > OFFER_GOOD_MS || now < offer.savedAt - OFFER_GOOD_MS) return false;
    const mineNow = this.subs.get(offer.mineId);
    if (!mineNow || !hasSupport(mineNow) || this.pending.has(offer.mineId)) return false;
    const all = suggestionsFor(mineNow, this.eligibleRows(), [this.deps.authorId, this.deps.voterId], now), at = all.findIndex((x) => x.targetId === offer.targetId);
    if (at < 0) return false;
    this.setSuggestion(all[at]!, true);
    return true;
  }
  /** The proposals the suggestions in the window are about (68), each with the tie colour of its box: each wears that dotted ring
   *  while its suggestion shows. */
  suggested: readonly { id: string; tie: number }[] = [];
  outlineSuggested(ties: readonly { id: string; tie: number }[]): void {
    if (ties.length === this.suggested.length && ties.every((t, i) => t.id === this.suggested[i]!.id && t.tie === this.suggested[i]!.tie)) return;
    this.suggested = ties.map((t) => ({ ...t }));
    this.deps.onChange({ paint: true });
  }
  /** Keep mine (or any other action, or 12 s): the suggestion goes, and what was placed stays. */
  dismissSuggestion(): void { if (this.suggestion) this.setSuggestion(null); }
  /** Take the suggestion: mine is converted in one write (hidden, never deleted; my + and my phase go to the other), the
   *  other is selected. One entry in the history; its undo puts mine back and takes my + off the other. */
  async takeInstead(mineId: string, targetId: string): Promise<void> {
    const name = this.nameOfId(mineId);
    const done = this.applyInstead(mineId, targetId, "take");
    this.rememberWrite(done, `vote for the ${name} already there instead of placing your own`, () => ({ t: "take", mineId, targetId }),
      { kind: "take", ids: [mineId, targetId], fade: { id: mineId, undo: "in", redo: "out" } });
    await done;
    this.dismissSuggestion();
    this.setSelection(targetId);
  }

  /** The one write of a take (`untake`: its undo): mine and the other as the store answers, and my phase. */
  private async applyInstead(mineId: string, targetId: string, how: "take" | "untake"): Promise<InsteadPair> {
    const pair = await this.writing(() => (how === "take" ? this.deps.store.instead(mineId, targetId) : this.deps.store.undoInstead(mineId, targetId)));
    this.keep(pair.mine); this.keep(pair.target);
    const me = await this.deps.store.me(); this.setMyPhase(me.phase); this.setPlacements(me.placementIds ?? []);
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true });
    return pair;
  }

  // ── selection, style, votes, notes ─────────────────────────────────────
  /** Take one proposal out of the selection (it is gone from the tool). */
  private unselect(id: string): void { if (this.ids.includes(id)) this.ids = this.ids.filter((x) => x !== id); }
  /** Select a drawing (or none): this viewer's choice (not in the history: the panel's back and forward cover views). */
  select(id: string | null): void { this.selectIds(id ? [id] : []); }
  /** Select these proposals, in this order: the ones the tool knows, each once, at most MAX_SELECTED. Any selection
   *  ends a suggestion on screen. */
  selectIds(ids: readonly string[]): void {
    this.dismissSuggestion();
    this.setSelectionTo(ids);
  }
  /** Add a proposal to the selection, or take it out if it is there (a modified click). */
  toggleSelected(id: string): void { this.toggleIds([id]); }
  /** Toggle each (a box with a modifier: the same rule as a modified click, so it can deselect too). */
  toggleIds(ids: readonly string[]): void {
    const next = [...this.ids];
    for (const id of ids) { const i = next.indexOf(id); if (i >= 0) next.splice(i, 1); else if (this.subs.has(id)) next.push(id); }
    this.selectIds(next);
  }
  /** Put the selection back without announcing it as the viewer's choice (00: a press that grabbed a drawing turned out to be a click). */
  reselectQuietly(id: string | null): void { if (this.selectedId !== id) this.setSelection(id && this.subs.has(id) ? id : null); }
  /** Select without ending a suggestion: the tool's own steps (a placement, a withdrawal, a grab, Show again). */
  private setSelection(id: string | null): void { this.setSelectionTo(id ? [id] : []); }
  private setSelectionTo(ids: readonly string[]): void {
    const next = [...new Set(ids)].filter((id) => this.subs.has(id)).slice(0, MAX_SELECTED);
    const same = next.length === this.ids.length && next.every((id, i) => id === this.ids[i]);
    if (same && !this.selectedThing) return;
    this.ids = next;
    this.selectedThing = null;
    const only = next.length === 1 ? this.subs.get(next[0]!) : undefined;
    if (only) this.style = { typeId: only.typeId, widthM: only.widthM, shape: only.shape ?? this.style.shape, color: only.color };
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** Style changes apply to the selection (saved unless `quiet`, as while a slider moves) and to new drawings. */
  async setStyle(s: { typeId?: string; widthM?: number; shape?: Shape; color?: string }, quiet = false): Promise<void> {
    const previousStyle = { ...this.style };
    const sel = this.selected();
    // a change to what's there keeps the thing's type and size
    if (sel && isChange(sel)) { if (!quiet) this.deps.onChange({ chrome: true }); return; }
    // A change of the selection's type keeps the size the user set (Brook, 2026-11-19: "changing the type resets the W
    // and L"): its width, its length and its shape, held to what the new type allows. A size never set (the old type's
    // own) becomes the new type's own. A type placed at one size (Riverside's fountain) is that size whatever it was.
    let keptLength: number | undefined, retyped = false;
    if (s.typeId && s.typeId !== this.style.typeId) {
      const t = TYPES_BY_ID.get(s.typeId);
      if (t && (!sel || t.kind === sel.kind)) {
        const kept = sel && this.shapeable(sel) && sizeSetByHand(sel) && !(sel.kind === "point" && isFixedSize(t.id)) ? sel : null;
        this.style = styleOf(t);
        retyped = !!sel;
        if (kept) {
          if (kept.kind === "point" && kept.shape) this.style.shape = kept.shape;
          const long = kept.kind === "point" && kept.shape === "square" && kept.lengthM !== undefined ? kept.lengthM : undefined;
          this.style.widthM = long === undefined ? clampWidth(kept.kind, kept.widthM, t.id) : clampSide("point", t.id, kept.widthM, long);
          if (long !== undefined) keptLength = clampSide("point", t.id, long, this.style.widthM);
        }
      }
    }
    if (s.widthM !== undefined && !(this.kind() === "point" && isFixedSize(this.style.typeId))) this.style.widthM = clampWidth(this.kind(), s.widthM, this.style.typeId);
    if (s.shape) this.style.shape = s.shape;
    if (s.color) this.style.color = s.color;
    if (!sel) { if (!quiet) this.deps.onChange({ chrome: true }); return; }
    if (!this.shapeable(sel)) return;
    const st = this.style;
    const next: Submission = { ...sel, typeId: st.typeId, widthM: st.widthM, shape: sel.kind === "point" ? st.shape : undefined, color: st.color };
    if (sel.kind === "line" && sel.waypoints && sel.widthM !== next.widthM) {
      let legs: Leg[];
      try { legs = await this.routeLegs(sel.waypoints.map(w=>this.deps.toLatLon(w)),sel.waypoints.slice(1).map(()=>null)); }
      catch(e) { this.style=previousStyle; throw e; }
      next.coords=this.coordsOf(legs);
      this.legCache.set(sel.id,legs);
    }
    // a rectangle's length is kept by a change of width (the card's W), and goes with its square shape; a change of type
    // keeps the length the user set (above), and one never set goes with the old type
    if (next.shape !== "square") delete next.lengthM;
    else if (retyped) { if (keptLength !== undefined) next.lengthM = keptLength; else delete next.lengthM; }
    if (quiet) { this.subs.set(next.id, next); this.deps.onChange({ paint: true, handles: true }); } else await this.save(next, true);
  }
  /** Pick a type from a menu: it restyles the selection (same kind, mine), or arms the tool of its kind. */
  pickType(t: ProposalType): Promise<void> {
    const sel = this.selected();
    if (sel && (t.kind !== sel.kind || !this.shapeable(sel) || isChange(sel))) { this.deps.onChange({ chrome: true }); return Promise.resolve(); }
    if (!sel) {
      this.style = styleOf(t);
      if (this.mode !== "select") this.mode = t.kind === "line" ? "path" : "place";
      this.deps.onChange({ chrome: true });
      return Promise.resolve();
    }
    return this.setStyle({ typeId: t.id });
  }
  async setNote(text: string): Promise<void> {
    const sel = this.selected();
    if (!sel || !this.editable(sel)) return;
    const note = text.trim().slice(0, 500) || null;
    if ((sel.note ?? null) === note) return;
    if (this.isProvisional(sel)) { this.subs.set(sel.id, { ...sel, note }); return; }
    await this.save({ ...sel, note }, `edit the note on ${plainName(sel)}`, "note");
  }
  private async noteOn(sel: Submission, note: string | null): Promise<void> {
    await this.save({ ...sel, note });
  }
  /** Vote on the selection (one proposal selected). */
  async vote(dir: 1 | -1 | 0): Promise<void> {
    const id = this.selectedId;
    if (!id) return;
    await this.voteOn(id, dir);
  }
  /** Vote on any proposal by id (a row of the panel): one entry in the history, its undo the vote before, which flies to
   *  the proposal and selects it. A drawing on its way to the store already carries its author's +. */
  async voteOn(id: string, dir: 1 | -1 | 0): Promise<void> {
    const sub = this.subs.get(id);
    if (!sub || this.isProvisional(sub)) return;
    this.dismissSuggestion();
    const was = this.myVoteOn(sub);
    const done = this.castVote(id, dir);
    if (was !== dir) this.rememberWrite(done, voteLabel(dir, this.nameOfId(id)), () => ({ t: "vote", id, was, dir }), { kind: "vote", ids: [id] });
    await done;
  }
  private async castVote(id: string, dir: 1 | -1 | 0): Promise<void> {
    this.keep(await this.writing(() => this.deps.store.vote(id, this.deps.voterId, dir)));
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
  }
  /** Delete the selection from the store: the admin path only (no key or button of the UI reaches it since
   *  2026-11-01; a tap takes the + back instead, see withdrawSelected). */
  async removeSelected(): Promise<void> {
    const id = this.selectedId, sel = this.selected();
    if (!id || !sel || !this.editable(sel)) return;
    if (this.pending.has(id)) return; // deleted once it has landed, not before
    await this.writing(() => this.deps.store.remove(id));
    this.subs.delete(id);
    this.stored.delete(id);
    this.legCache.delete(id);
    this.setSelection(null);
    this.deps.onChange({ submissions: true });
  }
  setMode(m: Mode): void {
    if (m !== "select" && this.deps.votesOnly?.()) m = "select";   // Vote mode: Place and Draw path are not armed
    this.dismissSuggestion();
    this.cancelDraft();
    this.cancelReshape();
    // a move under way is dropped with its armed type
    if (this.movingThing) { this.movingThing = null; this.style = styleOf(defaultTypeFor(m === "path" ? "line" : "point")); }
    this.selectedThing = null;
    this.mode = m;
    if (m !== "select") {
      const kind: Kind = m === "path" ? "line" : "point";
      if (TYPES_BY_ID.get(this.style.typeId)?.kind !== kind) this.style = styleOf(defaultTypeFor(kind));
      this.setSelection(null);
    } else this.deps.onChange({ handles: true, chrome: true });
  }
  setShowOthers(on: boolean): void { this.showOthers = on; this.deps.onChange({ paint: true, chrome: true }); }
  setOpacity(f: (s: Submission) => number): void { this.opacityOf = f; this.deps.onChange({ paint: true, chrome: true }); }

  /** The drawing nearest a local point within the tolerance (brush edges count, a square by its own turn), among those shown. */
  hitTest(x: number, y: number, toleranceM: number): Submission | null {
    let best: Submission | null = null, bd = Infinity;
    for (const s of this.shown()) {
      // a removal is never what a press takes: the thing under it is, and its here-today card holds the vote
      if (changeOf(s.typeId)?.action === "remove") continue;
      const d = distanceTo(s, x, y);
      if (d <= toleranceM && d < bd) { bd = d; best = s; }
    }
    return best;
  }
  /** Every drawing within the tolerance of a local point, the nearest edge first (hitTest's pick first), among those
   *  shown and never a removal: what a click there could mean, listed when there are several (00, overlap-copy). */
  allWithin(x: number, y: number, toleranceM: number): Submission[] {
    const near: { s: Submission; d: number }[] = [];
    for (const s of this.shown()) {
      if (changeOf(s.typeId)?.action === "remove") continue;
      const d = distanceTo(s, x, y);
      if (d <= toleranceM) near.push({ s, d });
    }
    return near.sort((a, b) => a.d - b.d).map((n) => n.s);
  }

  /** Take the store's list as the truth (first load and every poll); returns whether anything changed. A drawing put
   *  down whose save is still on its way (or waits for a retry) is left alone, unless the list already holds it: then
   *  its save landed (the answer was lost) and it is kept as saved. */
  absorb(fresh: Submission[]): boolean {
    let dirty = false, unselected = false;
    const seen = new Set<string>();
    for (const s of fresh) {
      seen.add(s.id);
      const have = this.subs.get(s.id);
      if (this.pending.has(s.id)) {
        if (have) { void this.landed(have, s).catch((e: unknown) => this.deps.onError(e, "Saving the proposal")); dirty = true; }
        continue;
      }
      this.stored.set(s.id, s);
      if (!have || JSON.stringify(have) !== JSON.stringify(s)) { this.subs.set(s.id, s); this.legCache.delete(s.id); dirty = true; }
    }
    for (const id of [...this.subs.keys()]) if (!seen.has(id) && !this.pending.has(id)) { this.subs.delete(id); this.stored.delete(id); dirty = true; if (this.ids.includes(id)) { this.unselect(id); unselected = true; } }
    if (dirty) this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, ...(unselected ? { selection: true } : {}) });
    return dirty;
  }
  /** Every saved drawing (the provisional one is not saved yet), shown on the map or not. */
  submissions(): Submission[] { return [...this.subs.values()].filter((s) => !this.pending.has(s.id)); }
}

/** Whether removing leads on a removal: more are for removing the thing (+) than for keeping it (−). */
export function removalLeadsOn(s: Pick<Submission, "votes">): boolean { return s.votes.reduce((n, v) => n + v.dir, 0) > 0; }

/** Metres from a local point to a drawing's edge (negative inside): a line by its width, a circle by its
 *  radius, a square by its half-side in its own turned frame. */
export function distanceTo(s: Submission, x: number, y: number): number {
  const c = s.coords[0];
  if (!c) return Infinity;
  if (s.kind === "line") return distanceToPolyline(x, y, s.coords) - s.widthM / 2;
  const dx = x - c[0], dy = y - c[1];
  if (s.shape !== "square") return Math.hypot(dx, dy) - s.widthM / 2;
  const a = ((s.rotationDeg ?? 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  // into the square's frame: turned clockwise by `a` (east = +x, north = +y)
  const u = dx * cos - dy * sin, v = dx * sin + dy * cos;
  // a rectangle: its width across (u), its length along (v); inside, the nearer edge; outside, the distance to the box
  const du = Math.abs(u) - s.widthM / 2, dv = Math.abs(v) - lengthOf(s) / 2;
  return du <= 0 && dv <= 0 ? Math.max(du, dv) : Math.hypot(Math.max(du, 0), Math.max(dv, 0));
}

/** The node of a path nearest a local point: the point's place along the path (its nearest point there) snapped to
 *  the nearest NODE_STEP_M or waypoint, whichever is nearer along the path (a waypoint on a tie). `cuts` is where
 *  each waypoint falls in `coords` (in order); a waypoint node is the waypoint itself. */
export function nodeOnPath(coords: XYZ[], waypoints: XYZ[], cuts: number[], x: number, y: number): Node {
  // metres along the path to each point of it
  const along = [0];
  for (let i = 1; i < coords.length; i++) along.push(along[i - 1]! + Math.hypot(coords[i]![0] - coords[i - 1]![0], coords[i]![1] - coords[i - 1]![1]));
  const total = along[along.length - 1]!;
  let s = 0, bd = Infinity;
  for (let i = 0; i + 1 < coords.length; i++) {
    const a = coords[i]!, b = coords[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    const d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
    if (d < bd) { bd = d; s = along[i]! + t * (along[i + 1]! - along[i]!); }
  }
  const wpAlong = cuts.map((k) => along[k] ?? total);
  let wp = 0;
  wpAlong.forEach((a, i) => { if (Math.abs(a - s) < Math.abs(wpAlong[wp]! - s)) wp = i; });
  const step = Math.min(total, Math.max(0, Math.round(s / NODE_STEP_M) * NODE_STEP_M));
  const legOf = (a: number) => { let k = 0; while (k + 2 < wpAlong.length && wpAlong[k + 1]! <= a) k++; return k; };
  if (Math.abs(wpAlong[wp]! - s) <= Math.abs(step - s)) {
    const w = waypoints[wp]!;
    return { x: w[0], y: w[1], z: w[2], alongM: wpAlong[wp]!, waypoint: wp, leg: Math.min(wp, waypoints.length - 2) };
  }
  // the point `step` metres along
  let i = 0;
  while (i + 2 < along.length && along[i + 1]! < step) i++;
  const a = coords[i]!, b = coords[i + 1] ?? a, span = along[i + 1]! - along[i]!, t = span ? (step - along[i]!) / span : 0;
  return { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), z: a[2] + t * (b[2] - a[2]), alongM: step, waypoint: null, leg: legOf(step) };
}

/** The index of the point nearest q, looking from `from` on. */
export function nearestIndex(pts: XYZ[], q: XYZ, from = 0): number {
  let best = from, bd = Infinity;
  for (let i = from; i < pts.length; i++) { const p = pts[i]!; const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd) { bd = d; best = i; } }
  return best;
}

/** Where each end's + sits: `gapM` beyond the end, along the path's last metre or so there (or its waypoints'). */
export function extendSpots(s: Submission, gapM: number): Record<"start" | "end", [number, number]> {
  const wps = s.waypoints ?? s.coords, path = s.coords.length >= 2 ? s.coords : wps;
  const beyond = (end: XYZ, pts: XYZ[]): [number, number] => {
    // the first point of the path at least a metre in from the end gives the direction out of it
    const from = pts.find((p) => Math.hypot(p[0] - end[0], p[1] - end[1]) >= 1) ?? pts[pts.length - 1]!;
    const dx = end[0] - from[0], dy = end[1] - from[1], l = Math.hypot(dx, dy) || 1;
    return [end[0] + (dx / l) * gapM, end[1] + (dy / l) * gapM];
  };
  return { start: beyond(wps[0]!, path), end: beyond(wps[wps.length - 1]!, [...path].reverse()) };
}

/** A place's CAD-style selection box: its footprint's square or rectangle (a circle's bounding square), turned with
 *  it, corners from its north-west clockwise; the middle of each edge (north, east, south, west: a square's edge
 *  handles); the middle of its north edge, and the stem's end beyond it where the turn handle sits. */
export function selectionBox(s: Submission): { corners: [number, number][]; mids: [number, number][]; edge: [number, number]; stem: [number, number] } {
  const [cx, cy] = s.coords[0]!;
  const h = s.widthM / 2, l = lengthOf(s) / 2, a = ((s.rotationDeg ?? 0) * Math.PI) / 180;
  const at = (u: number, v: number): [number, number] => frameAt(cx, cy, a, u, v);
  return { corners: [at(-h, l), at(h, l), at(h, -l), at(-h, -l)], mids: [at(0, l), at(h, 0), at(0, -l), at(-h, 0)], edge: at(0, l), stem: at(0, l + Math.max(1.5, 0.25 * l)) };
}
/** A point (u across, v along) in a place's frame turned `a` radians clockwise from north, in local metres:
 *  north is (sin a, cos a), east is (cos a, -sin a). */
function frameAt(cx: number, cy: number, a: number, u: number, v: number): [number, number] {
  return [cx + u * Math.cos(a) + v * Math.sin(a), cy - u * Math.sin(a) + v * Math.cos(a)];
}

/** A corner dragged from `grab` to `now`: the width scaled uniformly by how much further from the centre it is. */
export function scaledWidth(s: Submission, grab: [number, number], now: [number, number]): number {
  return scaledExtent(s, grab, now).widthM;
}
/** A corner dragged from `grab` to `now`: width and length scaled together by how much further from the centre it is. */
export function scaledExtent(s: Submission, grab: [number, number], now: [number, number]): { widthM: number; lengthM: number } {
  const [cx, cy] = s.coords[0]!;
  const f = Math.hypot(now[0] - cx, now[1] - cy) / (Math.hypot(grab[0] - cx, grab[1] - cy) || 1e-6);
  // one factor for both sides, so the rectangle keeps its proportion at a limit too: the factor is held to what keeps
  // the longer side between the type's smallest and largest and the shorter one at the kind's smallest or more
  const w0 = s.widthM, l0 = lengthOf(s), long = Math.max(w0, l0), short = Math.min(w0, l0);
  const { min, max } = sizeLimitsOf(s.typeId, s.kind);
  const least = Math.max(min / long, WIDTH_LIMITS[s.kind].min / short), most = max / long;
  const held = least <= most ? Math.min(most, Math.max(least, f)) : f; // a stored size no factor can bring inside: each side is held by itself
  const w = w0 * held, l = l0 * held;
  return { widthM: clampSide(s.kind, s.typeId, w, l), lengthM: clampSide(s.kind, s.typeId, l, w) };
}
/** An edge of a square's box (0 north, 1 east, 2 south, 3 west, in its turned frame) dragged to `now`: that edge
 *  only moves, the opposite one stays; the new width (east, west) or length (north, south) and the centre between. */
export function edgeResized(s: Submission, side: number, now: [number, number]): { widthM: number; lengthM: number; centre: [number, number] } {
  const [cx, cy] = s.coords[0]!;
  const a = ((s.rotationDeg ?? 0) * Math.PI) / 180, dx = now[0] - cx, dy = now[1] - cy;
  const u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
  const w = s.widthM, l = lengthOf(s);
  if (side === 0 || side === 2) {
    const sign = side === 0 ? 1 : -1, len = clampSide(s.kind, s.typeId, sign * v + l / 2, w);
    return { widthM: w, lengthM: len, centre: frameAt(cx, cy, a, 0, sign * (len / 2 - l / 2)) };
  }
  const sign = side === 1 ? 1 : -1, wid = clampSide(s.kind, s.typeId, sign * u + w / 2, l);
  return { widthM: wid, lengthM: l, centre: frameAt(cx, cy, a, sign * (wid / 2 - w / 2), 0) };
}

/** A turn snapped to 5° (15° with `coarse`, Shift), in [0, 360). */
export function snapTurn(deg: number, coarse = false): number {
  const step = coarse ? 15 : 5;
  return (((Math.round(deg / step) * step) % 360) + 360) % 360;
}

/** Whether two versions of a drawing look and read the same (what a save would change; votes and names aside). */
export function sameDrawing(a: Submission, b: Submission): boolean {
  const shape = (s: Submission) => JSON.stringify([s.kind, s.typeId, s.widthM, s.lengthM ?? null, s.shape ?? null, s.color, s.coords, s.waypoints ?? null, s.rotationDeg ?? 0, s.label ?? null, s.note ?? null]);
  return shape(a) === shape(b);
}
