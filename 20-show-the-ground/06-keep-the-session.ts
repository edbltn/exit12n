// What a reload must not take (Eric, 2026-11-21: "I placed the performance stage just now and the app refreshed due to
// changes. And now I can't undo, and I also lost the modal that said vote on the nearby proposal instead"). The page
// reloads on its own for a new build (16) and Vite reloads it on a file change; either way what this tab was doing is
// written down as it changes, in one value of the tab's session storage, and read back as the page starts.
//
// Why the session's storage and not localStorage, for every item: each is this tab's own working state, not the
// visitor's. A second tab is another piece of work (its own camera, its own undo, its own offer), and what a tab left
// behind must not come back in a new one days later: sessionStorage survives a reload and ends with the tab.
//   - the undo and redo stacks: they undo what this tab did; another tab's Undo would act on the first one's writes. They
//     and the offer are kept with who made them (`who`), and put back only for the same author: a sign-out reloads the page
//     as someone else, whose Undo must not write the last person's entries
//   - the suggestion on screen: it is the answer to a placement this tab just made, good for twelve seconds
//   - the way to select (grab or pointer) and the armed Add type: where this tab's hands were; two tabs hold different ones
//   - the camera: where this tab looks; a new tab opens at the ramp, as it should
//   - the panel's trail: a mirror of this tab's own browser history, which is itself per tab
// (What this viewer closed this session is kept the same way, by 68's dismissedThisSession.)
//
// The value carries a format number. A value in any other format (older or newer), one that does not parse, or a field
// that is not shaped as it should be is dropped without a word: a reload then simply starts as a first load does, and
// no start-up ever reads a value it cannot trust. Nothing here throws.

export const SESSION_KEY = "exit12n.session";
/** The format of the saved value. A change to what is kept bumps it; a page reads only the format it writes. */
export const FORMAT = 1;

export interface Camera { x: number; y: number; headingDeg: number; distance: number }
/** The way the hands are: the tool (select, or Add's place or path), whether "select several" is on, and the armed Add type. */
export interface Way { mode: "select" | "place" | "path"; group: boolean; typeId: string | null }
/** The nearby proposal's offer ("Vote for this instead"), and when it was saved. */
export interface Offer { mineId: string; targetId: string; distanceM: number; targetVotes: number; savedAt: number }

/** Everything kept. `actions` and `trail` are read by their owners (30/46, 30/61), which know their own shapes. */
export interface Kept { who?: string; camera?: Camera; way?: Way; offer?: Offer; actions?: unknown; trail?: unknown }
export type Patch = { [K in keyof Kept]?: Kept[K] | null };

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const text = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 200;
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

export function readCamera(x: unknown): Camera | undefined {
  if (!record(x) || !finite(x.x) || !finite(x.y) || !finite(x.headingDeg) || !finite(x.distance) || x.distance <= 0) return undefined;
  return { x: x.x, y: x.y, headingDeg: x.headingDeg, distance: x.distance };
}
export function readWay(x: unknown): Way | undefined {
  if (!record(x) || (x.mode !== "select" && x.mode !== "place" && x.mode !== "path") || typeof x.group !== "boolean") return undefined;
  if (x.typeId !== null && !text(x.typeId)) return undefined;
  return { mode: x.mode, group: x.group, typeId: x.typeId };
}
export function readOffer(x: unknown): Offer | undefined {
  if (!record(x) || !text(x.mineId) || !text(x.targetId) || !finite(x.distanceM) || !finite(x.targetVotes) || !finite(x.savedAt)) return undefined;
  return { mineId: x.mineId, targetId: x.targetId, distanceM: x.distanceM, targetVotes: x.targetVotes, savedAt: x.savedAt };
}

/** How long after it was saved an offer is still worth showing: it lasts twelve seconds on screen; a reload takes a few
 *  more (a cold start on a slow machine, many), and a tab that was left alone for longer than this has moved on. */
export const OFFER_GOOD_MS = 120_000;

/** What the storage holds, field by field (a field that is not as it should be is left out), or nothing when the value
 *  is missing, does not parse, or is not of this format (the value is then removed). */
function load(storage: Storage | null): Kept {
  if (!storage) return {};
  let raw: unknown;
  try {
    const got = storage.getItem(SESSION_KEY);
    if (got === null) return {};
    raw = JSON.parse(got);
  } catch { drop(storage); return {}; }
  if (!record(raw) || raw.v !== FORMAT) { drop(storage); return {}; }
  const kept: Kept = {};
  if (text(raw.who)) kept.who = raw.who;
  const camera = readCamera(raw.camera), way = readWay(raw.way), offer = readOffer(raw.offer);
  if (camera) kept.camera = camera;
  if (way) kept.way = way;
  if (offer) kept.offer = offer;
  if (raw.actions !== undefined) kept.actions = raw.actions;
  if (raw.trail !== undefined) kept.trail = raw.trail;
  return kept;
}
function drop(storage: Storage): void { try { storage.removeItem(SESSION_KEY); } catch { /* storage off */ } }

/** This tab's saved state: what was there when the page started (`kept`), and the writes since. */
export class Session {
  /** What the last page of this tab left, read once at the start. */
  readonly kept: Kept;
  private now: Record<string, unknown>;
  /** `fresh`: this page was not reached by a reload (a link, a typed address: the same tab, another visit), so nothing
   *  of the last page's is put back and the first write replaces it. */
  constructor(private readonly storage: Storage | null, fresh = false) {
    this.kept = fresh ? {} : load(storage);
    if (fresh && storage) drop(storage); // the last page's value is of no use to anyone now, a Back included
    this.now = { ...this.kept };
  }
  /** Keep these fields (null forgets one). Written at once; a storage that is full or off loses the write, never the page. */
  keep(patch: Patch): void {
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete this.now[k]; else this.now[k] = v; }
    try { this.storage?.setItem(SESSION_KEY, JSON.stringify({ v: FORMAT, ...this.now })); } catch { /* full or blocked: this page remembers */ }
  }
  /** The field as the page now holds it (what it kept, then what it wrote). */
  held<K extends keyof Kept>(key: K): Kept[K] | undefined { return this.now[key] as Kept[K] | undefined; }
}

/** The tab's session storage, if it really keeps what it is given (a private window or blocked cookies may not). */
export function tabStorage(): Storage | null {
  try {
    const s = window.sessionStorage, probe = "exit12n.probe";
    s.setItem(probe, "1");
    const ok = s.getItem(probe) === "1";
    s.removeItem(probe);
    return ok ? s : null;
  } catch { return null; }
}
/** Whether the browser says this page is a reload (or a return to it with Back or Forward) and not a new visit: only
 *  then is what the last page kept put back. `entries` are `performance.getEntriesByType("navigation")`. */
export function cameFromReload(entries: readonly { type?: string }[] | undefined): boolean {
  const type = entries?.[0]?.type;
  return type === "reload" || type === "back_forward";
}
let theOne: Session | null = null;
/** The one session of this page: everything that keeps state across a reload writes into it, so no writer overwrites
 *  another's field (each write puts the whole value). */
export function theSession(): Session {
  return (theOne ??= new Session(tabStorage(), !cameFromReload((() => { try { return performance.getEntriesByType("navigation") as PerformanceNavigationTiming[]; } catch { return undefined; } })())));
}
