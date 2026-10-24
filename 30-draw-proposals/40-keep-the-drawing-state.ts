// The drawing tool as a small state machine, with no DOM: a mode (select, place, path),
// the selection, the style new drawings get (and the turn new places get), and the
// gesture under way (a path being pressed out, a line being reshaped, a placed shape being
// moved). Every change it makes goes through the store and is announced through
// `onChange` with what needs redrawing; the painter, the objects, the chrome and the app listen.
//
//   select ──setMode(place)──▶ place ──click in region──▶ (a provisional point) ──▶ select, it selected
//   select ──setMode(path)───▶ path ──press──▶ drag (routed press → cursor) ──release──▶ (a provisional line) ──▶ select
//   provisional, selected ──the author casts +──▶ (saved, with that vote) │ ──select anything else, Escape──▶ (discarded)
//   select, a line of mine ──grab its body──▶ bend there │ grab a bend──▶ move it │ grab an end──▶ extend it ──release──▶ (save)
//   select, a point of mine ──drag──▶ move it ──release──▶ (save); turn and resize from the popup or the handles
//   any ──Escape──▶ select (a gesture under way is dropped)
//
// Nothing stands on the map without a +: a new drawing is provisional (shaped, but only in this
// browser) until its author casts +, which saves it and counts as their vote. A saved drawing
// whose last + is taken back is hidden from the map (hasSupport), but kept.
import { distanceToPolyline } from "@show-the-ground/25-mark-the-region";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { TYPES_BY_ID, clampWidth, defaultTypeFor, type Kind, type ProposalType, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { hasSupport, newId, type Submission, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import type { LatLonZ, Leg } from "./30-request-a-route";

export type Mode = "select" | "place" | "path";
export interface LatLon { lat: number; lon: number }
export interface Style { typeId: string; widthM: number; shape: Shape; color: string }
/** A path being pressed out: its press point and, once routed, its end and the leg between; and where the
 *  pointer is now (the live end's kite follows it before the route comes back). */
export interface Draft { waypoints: LatLon[]; legs: (Leg | null)[]; cursor: LatLon | null }
/** How a grab on a line reshapes it: a bend where its body was grabbed, an existing bend moved, or a new leg off an end. */
export type ReshapeKind = "bend" | "move" | "extend-start" | "extend-end";
/** What a change touched: the overlay painting, the handles, the chrome, the set of submissions, the selection. */
export type Change = Partial<Record<"paint" | "handles" | "chrome" | "submissions" | "selection", true>>;

export interface ToolDeps {
  store: SubmissionStore;
  authorId: string;
  /** The id the store labels this browser's votes with (the counting identity). */
  voterId: string;
  route(from: LatLon, to: LatLon): Promise<Leg>;
  /** Local metres of a lat/lon (z from the ground unless given) and back. */
  toXYZ(p: LatLon, z?: number): XYZ;
  toLatLon(p: XYZ): LatLon;
  /** Whether drawing is allowed at a local point (the easement and the neighbourhood). */
  inRegion(x: number, y: number): boolean;
  onChange(change: Change): void;
  onError(error: unknown, context: string): void;
}

export const styleOf = (t: ProposalType): Style => ({ typeId: t.id, widthM: t.defaultWidthM, shape: t.shape, color: t.color });

export const OUTSIDE = "outside the editable area";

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
  selectedId: string | null = null;
  showOthers = true;
  style: Style = styleOf(defaultTypeFor("point"));
  /** The turn a new place gets (degrees clockwise from north): the ghost shows it, R and Shift and the wheel set it. */
  placeTurnDeg = 0;
  /** The drawing put down but not yet saved: it waits for its author's +. */
  provisionalId: string | null = null;
  draft: Draft | null = null;
  readonly subs = new Map<string, Submission>();
  readonly routeStats = { legs: 0, totalMs: 0 };
  private readonly legCache = new Map<string, Leg[]>();
  private reshape: Reshape | null = null;
  /** When the tool last changed a drawing in the store (a poll asked before then may carry the old version). */
  lastChangeAt = 0;
  private move: { base: Submission; moved: boolean } | null = null;
  private readonly pathRoutes: Follower<LatLon>;
  private readonly reshapeRoutes: Follower<LatLon>;

  constructor(private readonly deps: ToolDeps) {
    this.pathRoutes = new Follower((p) => this.routePath(p), (e) => deps.onError(e, "Routing the path"));
    this.reshapeRoutes = new Follower((p) => this.routeReshape(p), (e) => deps.onError(e, "Routing the line"));
  }

  selected(): Submission | null { return this.selectedId ? this.subs.get(this.selectedId) ?? null : null; }
  /** The kind the type menus and the width limits follow: the selection's, else the armed tool's. */
  kind(): Kind { const sel = this.selected(); return sel ? sel.kind : this.mode === "path" ? "line" : "point"; }
  mine(s: Submission): boolean { return s.authorId === this.deps.authorId; }
  myVoteOn(s: Submission): -1 | 0 | 1 { return s.votes.find((v) => v.voterId === this.deps.voterId)?.dir ?? 0; }
  /** The drawings shown: those someone is for (and the provisional one, and the selection), everyone's, or with
   *  "Others'" off only mine and the selection. */
  visible(): Submission[] {
    return [...this.subs.values()].filter((s) => (hasSupport(s) || s.id === this.provisionalId || s.id === this.selectedId) && (this.showOthers || this.mine(s) || s.id === this.selectedId));
  }
  isProvisional(s: Submission | null | undefined): boolean { return !!s && s.id === this.provisionalId; }
  /** A gesture is under way (the room's poll waits, so it does not put the stored drawing back under the hand). */
  busy(): boolean { return !!(this.draft || this.reshape || this.move); }

  // ── routing ───────────────────────────────────────────────────────────
  private async routeLegs(waypoints: LatLon[], legs: (Leg | null)[], only?: number[]): Promise<Leg[]> {
    const idx = only ?? waypoints.slice(1).map((_, i) => i);
    await Promise.all(idx.map(async (i) => {
      const a = waypoints[i], b = waypoints[i + 1];
      if (!a || !b) return;
      const leg = await this.deps.route(a, b);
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
    if (!d || !this.inRegion(p)) return this.pathRoutes.settled();
    d.cursor = p;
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
  /** Release: the line exists (two points), provisional until its author's +. Null when nothing was routed. */
  async endPath(): Promise<Submission | null> {
    const d = this.draft;
    if (!d) return null;
    await this.pathRoutes.settled();
    this.draft = null;
    const leg = d.legs[0];
    if (!leg || d.waypoints.length < 2) { this.deps.onChange({ paint: true, handles: true, chrome: true }); return null; }
    const s = this.style;
    const sub: Submission = {
      id: newId(), kind: "line", typeId: s.typeId, widthM: s.widthM, color: s.color,
      coords: this.coordsOf([leg]), waypoints: d.waypoints.map((w) => this.deps.toXYZ(w)), authorId: this.deps.authorId, votes: [], createdAt: Date.now(), note: null,
    };
    this.legCache.set(sub.id, [leg]);
    this.putDown(sub);
    return sub;
  }
  cancelDraft(): void { if (!this.draft) return; this.draft = null; this.deps.onChange({ paint: true, handles: true, chrome: true }); }

  // ── reshaping a line: bend its body, move a bend, extend an end ─────────
  /** Grab a line of mine within `toleranceM` of its ends or bends, or anywhere on its body; null when it is not mine to reshape. */
  beginReshape(subId: string, p: LatLon, toleranceM: number): ReshapeKind | null {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "line" || !sub.waypoints || sub.waypoints.length < 2 || !this.mine(sub)) return null;
    const [x, y] = this.deps.toXYZ(p);
    const wps = sub.waypoints, n = wps.length;
    const dist = (w: XYZ) => Math.hypot(w[0] - x, w[1] - y);
    const waypoints = wps.map((w) => this.deps.toLatLon(w));
    const legs: (Leg | null)[] = (this.legCache.get(sub.id) ?? this.splitLegs(sub)).slice();
    let kind: ReshapeKind, index: number, changed: number[];
    const d0 = dist(wps[0]!), dn = dist(wps[n - 1]!);
    const bend = wps.slice(1, -1).findIndex((w) => dist(w) <= toleranceM);
    if (Math.min(d0, dn) <= toleranceM) {
      if (dn <= d0) { kind = "extend-end"; waypoints.push(p); legs.push(null); index = n; changed = [n - 1]; }
      else { kind = "extend-start"; waypoints.unshift(p); legs.unshift(null); index = 0; changed = [0]; }
    } else if (bend >= 0) {
      kind = "move"; index = bend + 1; changed = [index - 1, index];
    } else {
      const leg = this.legAt(sub, [x, y, 0]);
      kind = "bend"; waypoints.splice(leg + 1, 0, p); legs.splice(leg, 1, null, null); index = leg + 1; changed = [leg, leg + 1];
    }
    this.reshape = { subId, kind, base: sub, waypoints, legs, index, changed, moved: false, routedAt: null };
    if (this.selectedId !== subId) this.select(subId);
    return kind;
  }
  /** Drag: the grabbed point follows the cursor, and the legs either side of it re-route (the latest cursor only). */
  reshapeTo(p: LatLon): Promise<void> {
    const r = this.reshape;
    if (!r || !this.inRegion(p)) return this.reshapeRoutes.settled();
    r.waypoints[r.index] = p;
    r.moved = true;
    return this.reshapeRoutes.push(p);
  }
  private async routeReshape(p: LatLon): Promise<void> {
    const r = this.reshape;
    if (!r) return;
    const wps = r.waypoints.slice();
    r.routedAt = null;
    const legs = await this.routeLegs(wps, r.legs, r.changed);
    r.routedAt = p;
    if (this.reshape !== r) return;
    this.subs.set(r.subId, { ...r.base, waypoints: wps.map((w) => this.deps.toXYZ(w)), coords: this.coordsOf(legs) });
    this.deps.onChange({ paint: true, handles: true });
  }
  /** Release: save the reshaped line; null (and the line as it was) when nothing moved or a leg found no route. */
  async endReshape(): Promise<Submission | null> {
    const r = this.reshape;
    if (!r) return null;
    await this.reshapeRoutes.settled();
    this.reshape = null;
    const restore = () => { this.subs.set(r.subId, r.base); this.deps.onChange({ paint: true, handles: true, chrome: true }); return null; };
    if (!r.moved) return restore();
    // the changed legs again if their last route was for another cursor (it failed, or never ran), else any leg still missing
    const stale = r.routedAt !== r.waypoints[r.index];
    let legs: Leg[];
    try { legs = await this.routeLegs(r.waypoints, r.legs, stale ? r.changed : r.legs.map((l, i) => (l ? -1 : i)).filter((i) => i >= 0)); } catch (e) { this.deps.onError(e, "Routing the line"); return restore(); }
    const next: Submission = { ...r.base, waypoints: r.waypoints.map((w) => this.deps.toXYZ(w)), coords: this.coordsOf(legs) };
    try { await this.save(next); } catch (e) { restore(); throw e; }
    this.legCache.set(next.id, legs);
    return next;
  }
  /** The reshape under way, for its kites: the line, its waypoints as they stand, and the one that follows the cursor. */
  reshaping(): { subId: string; waypoints: LatLon[]; index: number } | null {
    const r = this.reshape;
    return r ? { subId: r.subId, waypoints: r.waypoints, index: r.index } : null;
  }
  cancelReshape(): void { const r = this.reshape; if (!r) return; this.reshape = null; this.subs.set(r.subId, r.base); this.deps.onChange({ paint: true, handles: true }); }
  /** Which leg of a line a point on it belongs to (by the nearest point of its path). */
  private legAt(sub: Submission, q: XYZ): number {
    const k = nearestIndex(sub.coords, q);
    const cuts = this.cutsOf(sub);
    for (let i = 0; i + 1 < cuts.length; i++) if (k <= cuts[i + 1]!) return i;
    return Math.max(0, cuts.length - 2);
  }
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
  async extendLine(subId: string, end: "start" | "end", to: LatLon): Promise<Submission> {
    const wps = this.subs.get(subId)?.waypoints;
    const w = end === "start" ? wps?.[0] : wps?.[wps.length - 1];
    if (!w || this.beginReshape(subId, this.deps.toLatLon(w), 0.01) !== `extend-${end}`) { this.cancelReshape(); throw new Error(`cannot extend the ${end}`); }
    return this.finishGesture(to);
  }
  private async finishGesture(to: LatLon): Promise<Submission> {
    await this.reshapeTo(to);
    const out = await this.endReshape();
    if (!out) throw new Error("the line did not change (outside the editable area, or no route)");
    return out;
  }

  // ── a placed shape: move, turn, resize ─────────────────────────────────
  /** Grab a point of mine to move it; false when it is not mine (the camera pans instead). */
  beginMove(subId: string): boolean {
    const sub = this.subs.get(subId);
    if (!sub || sub.kind !== "point" || !this.mine(sub)) return false;
    this.move = { base: sub, moved: false };
    if (this.selectedId !== subId) this.select(subId);
    return true;
  }
  /** Drop a move under way: the shape goes back where it was, unsaved. */
  cancelMove(): void { const m = this.move; if (!m) return; this.move = null; this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); }
  /** Put a drawing back as it was before a quiet preview (a turn or a resize dropped with Escape). */
  restore(sub: Submission): void { this.subs.set(sub.id, sub); this.select(sub.id); }
  moveTo(p: LatLon): void {
    const m = this.move;
    if (!m || !this.inRegion(p)) return;
    m.moved = true;
    this.subs.set(m.base.id, { ...m.base, coords: [this.deps.toXYZ(p)] });
    this.deps.onChange({ paint: true, handles: true });
  }
  async endMove(): Promise<Submission | null> {
    const m = this.move;
    if (!m) return null;
    this.move = null;
    const now = this.subs.get(m.base.id);
    if (!m.moved || !now) { this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); return null; }
    try { await this.save(now); } catch (e) { this.subs.set(m.base.id, m.base); this.deps.onChange({ paint: true, handles: true }); throw e; }
    return now;
  }
  /** Turn the selected point (degrees clockwise from north, kept in [0, 360)); `quiet` previews without saving. */
  async setRotation(deg: number, quiet = false): Promise<void> {
    const sel = this.selected();
    if (!sel || sel.kind !== "point" || !this.mine(sel)) return;
    const next: Submission = { ...sel, rotationDeg: ((deg % 360) + 360) % 360 };
    if (quiet) { this.subs.set(next.id, next); this.deps.onChange({ paint: true, handles: true }); } else await this.save(next);
  }
  /** Name a create-your-own proposal (or any of mine): trimmed, at most 60 characters, empty clears it. */
  async setLabel(text: string): Promise<void> {
    const sel = this.selected();
    if (!sel || !this.mine(sel)) return;
    const label = text.trim().slice(0, 60) || null;
    if ((sel.label ?? null) === label) return;
    await this.save({ ...sel, label });
  }

  // ── putting down, confirming, discarding and saving ────────────────────
  /** A new drawing goes down provisionally: shown (as a ghost), selected and shapeable, saved only on its author's +. */
  private putDown(sub: Submission): void {
    if (this.provisionalId) this.discardProvisional();
    this.subs.set(sub.id, sub);
    this.provisionalId = sub.id;
    this.mode = "select";
    this.select(sub.id);
  }
  /** Drop the provisional drawing (Escape, a click elsewhere, another tool): it was never saved. */
  discardProvisional(): void {
    const id = this.provisionalId;
    if (!id) return;
    this.provisionalId = null;
    this.subs.delete(id);
    this.legCache.delete(id);
    if (this.selectedId === id) this.selectedId = null;
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** The author's +: the provisional drawing is saved with their vote, and stands on the map for everyone. */
  private async confirm(sub: Submission): Promise<void> {
    this.lastChangeAt = Date.now();
    const added = await this.deps.store.add(sub);
    const saved = await this.deps.store.vote(added.id, this.deps.voterId, 1);
    if (this.provisionalId === sub.id) this.provisionalId = null;
    const legs = this.legCache.get(sub.id);
    if (sub.id !== saved.id) { this.subs.delete(sub.id); this.legCache.delete(sub.id); if (legs) this.legCache.set(saved.id, legs); }
    this.subs.set(saved.id, saved);
    if (this.selectedId === sub.id) this.selectedId = saved.id;
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, selection: true });
  }
  async save(sub: Submission): Promise<void> {
    // a provisional drawing is shaped here only: the store hears of it once it has its +
    if (sub.id === this.provisionalId) { this.subs.set(sub.id, sub); this.deps.onChange({ paint: true, handles: true, chrome: true }); return; }
    this.lastChangeAt = Date.now();
    const saved = await this.deps.store.update(sub);
    this.subs.set(saved.id, saved);
    this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true });
  }
  /** Place the armed preset at a point, at the placement turn (refused in the fog of war): provisional and
   *  selected, saved once its author casts +. */
  async placeDot(p: LatLon): Promise<Submission> {
    this.assertInRegion(p);
    const s = this.style;
    const sub: Submission = {
      id: newId(), kind: "point", typeId: s.typeId, widthM: s.widthM, shape: s.shape, color: s.color, rotationDeg: this.placeTurnDeg,
      coords: [this.deps.toXYZ(p)], authorId: this.deps.authorId, votes: [], createdAt: Date.now(), note: null,
    };
    this.putDown(sub);
    return sub;
  }
  /** Turn the placement to come (the ghost turns with it), by `deg` clockwise. */
  turnPlacement(deg: number): void {
    this.placeTurnDeg = (((this.placeTurnDeg + deg) % 360) + 360) % 360;
    this.deps.onChange({ handles: true });
  }

  // ── selection, style, votes, notes ─────────────────────────────────────
  select(id: string | null): void {
    // choosing anything else lets the unconfirmed drawing go
    if (this.provisionalId && id !== this.provisionalId) this.discardProvisional();
    this.selectedId = id;
    const s = id ? this.subs.get(id) : undefined;
    if (s) this.style = { typeId: s.typeId, widthM: s.widthM, shape: s.shape ?? this.style.shape, color: s.color };
    this.deps.onChange({ paint: true, handles: true, chrome: true, selection: true });
  }
  /** Style changes apply to the selection (saved unless `quiet`, as while a slider moves) and to new drawings. */
  async setStyle(s: { typeId?: string; widthM?: number; shape?: Shape; color?: string }, quiet = false): Promise<void> {
    const sel = this.selected();
    if (s.typeId && s.typeId !== this.style.typeId) {
      const t = TYPES_BY_ID.get(s.typeId);
      if (t && (!sel || t.kind === sel.kind)) this.style = styleOf(t);
    }
    if (s.widthM !== undefined) this.style.widthM = clampWidth(this.kind(), s.widthM);
    if (s.shape) this.style.shape = s.shape;
    if (s.color) this.style.color = s.color;
    if (!sel) { if (!quiet) this.deps.onChange({ chrome: true }); return; }
    if (!this.mine(sel)) return;
    const st = this.style;
    const next: Submission = { ...sel, typeId: st.typeId, widthM: st.widthM, shape: sel.kind === "point" ? st.shape : undefined, color: st.color };
    if (quiet) { this.subs.set(next.id, next); this.deps.onChange({ paint: true, handles: true }); } else await this.save(next);
  }
  /** Pick a type from a menu: it restyles the selection (same kind, mine), or arms the tool of its kind. */
  pickType(t: ProposalType): Promise<void> {
    const sel = this.selected();
    if (sel && (t.kind !== sel.kind || !this.mine(sel))) { this.deps.onChange({ chrome: true }); return Promise.resolve(); }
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
    if (!sel) return;
    const note = text.trim().slice(0, 500) || null;
    if ((sel.note ?? null) === note) return;
    if (this.isProvisional(sel)) { this.subs.set(sel.id, { ...sel, note }); return; }
    this.lastChangeAt = Date.now();
    const saved = await this.deps.store.update({ ...sel, note });
    this.subs.set(saved.id, saved);
    this.deps.onChange({ submissions: true });
  }
  async vote(dir: 1 | -1 | 0): Promise<void> {
    if (!this.selectedId) return;
    const sel = this.selected();
    // on a provisional drawing only the author's + means anything: it places it
    if (this.isProvisional(sel)) { if (dir === 1 && sel) await this.confirm(sel); return; }
    this.lastChangeAt = Date.now();
    const next = await this.deps.store.vote(this.selectedId, this.deps.voterId, dir);
    this.subs.set(next.id, next);
    this.deps.onChange({ paint: true, chrome: true, submissions: true });
  }
  async removeSelected(): Promise<void> {
    const id = this.selectedId;
    if (!id) return;
    if (id === this.provisionalId) { this.discardProvisional(); return; }
    this.lastChangeAt = Date.now();
    await this.deps.store.remove(id);
    this.subs.delete(id);
    this.legCache.delete(id);
    this.select(null);
    this.deps.onChange({ submissions: true });
  }
  setMode(m: Mode): void {
    this.cancelDraft();
    this.cancelReshape();
    this.mode = m;
    if (m !== "select") {
      const kind: Kind = m === "path" ? "line" : "point";
      if (TYPES_BY_ID.get(this.style.typeId)?.kind !== kind) this.style = styleOf(defaultTypeFor(kind));
      this.select(null);
    } else this.deps.onChange({ handles: true, chrome: true });
  }
  setShowOthers(on: boolean): void { this.showOthers = on; this.deps.onChange({ paint: true, chrome: true }); }

  /** The drawing nearest a local point within the tolerance (brush edges count, a square by its own turn), among those shown. */
  hitTest(x: number, y: number, toleranceM: number): Submission | null {
    let best: Submission | null = null, bd = Infinity;
    for (const s of this.visible()) {
      const d = distanceTo(s, x, y);
      if (d <= toleranceM && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /** Take the store's list as the truth (first load and every poll); returns whether anything changed. */
  absorb(fresh: Submission[]): boolean {
    let dirty = false, unselected = false;
    const seen = new Set<string>();
    for (const s of fresh) {
      seen.add(s.id);
      const have = this.subs.get(s.id);
      if (!have || JSON.stringify(have) !== JSON.stringify(s)) { this.subs.set(s.id, s); this.legCache.delete(s.id); dirty = true; }
    }
    for (const id of [...this.subs.keys()]) if (!seen.has(id) && id !== this.provisionalId) { this.subs.delete(id); dirty = true; if (id === this.selectedId) { this.selectedId = null; unselected = true; } }
    if (dirty) this.deps.onChange({ paint: true, handles: true, chrome: true, submissions: true, ...(unselected ? { selection: true } : {}) });
    return dirty;
  }
  /** Every saved drawing (the provisional one is not saved yet), shown on the map or not. */
  submissions(): Submission[] { return [...this.subs.values()].filter((s) => s.id !== this.provisionalId); }
}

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
  return Math.max(Math.abs(u), Math.abs(v)) - s.widthM / 2;
}

/** The index of the point nearest q, looking from `from` on. */
export function nearestIndex(pts: XYZ[], q: XYZ, from = 0): number {
  let best = from, bd = Infinity;
  for (let i = from; i < pts.length; i++) { const p = pts[i]!; const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd) { bd = d; best = i; } }
  return best;
}
