// A pin for every proposal, at every zoom (Eric, 2026-11-21: the circles "disappear when I zoom in, shouldn't"; before,
// only a thing under 40 px wore one, a round button that went as it grew). Zoomed out the pin is what you see: its point
// on the ground where the proposal is. Zoomed in the object is there and the pin stands above it, small. Between the two
// there is one rule and no step (`headPxFor`, `liftFor`). Places, paths and changes to what is there all wear one.
//
// The rules, each a function with a test beside this file:
// - size: the head is 32 px across while the object measures under 16 px on the screen, 23 px (a 16 px icon) once it
//   measures over 40 px (where the old pin went: a 1.5 m fountain is that at the closest the camera goes), and in
//   between it shrinks in a straight line; over the same span its point rises from the
//   ground to the object's top. An object is measured across its smaller side or up its height, whichever is the
//   larger (a tree is plain by its crown long before its 1.5 m pit is); a path across its width.
// - crowding: pins are stood in a fixed order (the selection, what I voted on, the most wanted, then by id). A pin whose
//   head would overlap the head of one already standing stands in it instead, and that one shows how many it holds on
//   a plate. So no head ever covers another (a point may rest on the head below it). The order does not depend on the
//   camera, so stacks only change when pins meet or part.
// - a tap: on a pin's head or point it selects its proposal, exactly as a tap on the object does (00's onClick asks
//   `hitAt` first); a stack's pin selects the proposal it shows. The topmost pin wins; a finger gets a few pixels more.
//
// Drawing: the pins lie on one 2D canvas over the map, sized to the screen at up to 2 device pixels a pixel (the map's
// own buffer is 1.25 on a phone and less while it moves, which would blur a 16 px icon). Each pin's body is drawn once
// into an atlas (56's drawing code) and put down with one drawImage a frame; the map's WebGL draw calls do not change.
// The canvas takes no presses: the map under it does, so a drag from a pin pans and a pinch zooms as anywhere else.
// For the keyboard and a screen reader there is a button a proposal beside the canvas, out of sight: each says the
// proposal's name and votes, Enter or Space selects it, and the pin of the one in focus wears a ring. The group is one
// stop for Tab; the arrow keys, Home and End move between the proposals in it.
import { Vector3 } from "three";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { familyColor, familyOf } from "@vote-on-proposals/12-group-the-types";
import { lengthOf, netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { HAIRLINE, INK_LIGHT, PIN, alphaOf, badgeSpots, drawCount, drawPinBody, drawVote, drawnHeadPx, pinDistance, type PinLook } from "./56-design-the-pins";

/** The size rule's numbers (px on the screen). */
export const SIZE = {
  /** The head while the object is too small to see, and once it is plain. */
  farPx: 32, nearPx: 23,
  /** An object under this many pixels is too small to see; over this many it is plain. */
  smallBelowPx: 16, plainAbovePx: 40,
} as const;

/** The crowding rule: two pins crowd when their heads' centres are closer than this share of their mean width (1: the
 *  heads would overlap). */
export const CROWD = { overlapK: 1 } as const;

/** How much further than a pin's edge a press may land and still be on it (px): a mouse, a finger. */
export const TAP_SLOP = { mousePx: 2, touchPx: 8 } as const;

/** Pixels in a metre, at `distanceM` from a camera with a `fovDeg` vertical field of view over a `heightPx` view. */
export function pxPerMetre(distanceM: number, fovDeg: number, heightPx: number): number {
  return heightPx / (2 * Math.max(distanceM, 0.01) * Math.tan((fovDeg * Math.PI) / 360));
}

/** How plain an object is on the screen, by its size there: 0 while the pin is all there is to see, 1 once the object is. */
export function plainness(objectPx: number): number {
  return Math.max(0, Math.min(1, (objectPx - SIZE.smallBelowPx) / (SIZE.plainAbovePx - SIZE.smallBelowPx)));
}
/** The head's width for an object that measures `objectPx` on the screen. */
export function headPxFor(objectPx: number): number {
  return SIZE.farPx + (SIZE.nearPx - SIZE.farPx) * plainness(objectPx);
}
/** How far over the ground the pin's point stands (m), for an object `topM` tall: on the ground, then on its top. */
export function liftFor(objectPx: number, topM: number): number {
  return topM * plainness(objectPx);
}

/** What an object measures for the size rule (m): the smaller side of its footprint or its height over the ground,
 *  whichever is the larger; a path its width. */
export function measureOf(s: Pick<Submission, "kind" | "widthM"> & { lengthM?: number | null; shape?: string }, topM: number): number {
  const across = s.kind === "point" ? Math.min(s.widthM, lengthOf({ widthM: s.widthM, lengthM: s.lengthM ?? undefined, shape: s.shape as Submission["shape"] })) : s.widthM;
  return Math.max(across, topM);
}

/** Where a proposal's pin points: a place's centre; a line's middle, by its length. */
export function spotOf(s: Pick<Submission, "kind" | "coords">): XYZ {
  const c = s.coords;
  if (s.kind === "point" || c.length < 2) return [...c[0]!] as XYZ;
  const legs = c.slice(1).map((p, i) => Math.hypot(p[0] - c[i]![0], p[1] - c[i]![1]));
  let left = legs.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i]! || i === legs.length - 1) {
      const t = legs[i]! > 0 ? Math.min(1, left / legs[i]!) : 0, a = c[i]!, b = c[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    left -= legs[i]!;
  }
  return [...c[0]!] as XYZ;
}

/** What a pin stands for: the same until the thing's type, size or place changes. */
export function pinKey(s: Pick<Submission, "typeId" | "kind" | "widthM" | "coords"> & { lengthM?: number | null; shape?: string }): string {
  const at = spotOf(s);
  return `${s.typeId}|${s.kind}|${s.widthM}|${s.lengthM ?? ""}|${s.shape ?? ""}|${at.join(",")}|${s.coords.length}`;
}

/** The order pins are stood in: the selection, what I voted on, the most wanted, then by id. Never by the camera. */
export function rankPins<T extends { id: string; selected: boolean; mine: boolean; net: number }>(pins: readonly T[]): T[] {
  return [...pins].sort((a, b) => Number(b.selected) - Number(a.selected) || Number(b.mine) - Number(a.mine) || b.net - a.net || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A pin on the screen before the crowd is settled: where its point is (px) and its head's width by the size rule. */
export interface Spot { id: string; x: number; y: number; headPx: number; selected: boolean; strength?: number }
/** A pin as it stands: the proposal it shows, every proposal in it (itself first), its point, its head's width as drawn,
 *  and its place in the drawing order (the lowest is drawn first). */
export interface Stack { id: string; ids: string[]; x: number; y: number; headPx: number; order: number }

/** Stand the pins, in the order given (`rankPins`): each alone, or in the first standing pin whose head it crowds. A
 *  selected pin always stands for itself. They are drawn from the top of the screen down (the nearer over the further),
 *  the selection last. */
export function stackPins(spots: readonly Spot[]): Stack[] {
  const out: (Stack & { selected: boolean })[] = [];
  for (const s of spots) {
    const head = drawnHeadPx(s), cy = s.y - PIN.tipK * head;
    const lead = s.selected ? undefined : out.find((o) => Math.hypot(o.x - s.x, o.y - PIN.tipK * o.headPx - cy) < CROWD.overlapK * (o.headPx + head) / 2);
    if (lead) lead.ids.push(s.id);
    else out.push({ id: s.id, ids: [s.id], x: s.x, y: s.y, headPx: head, order: 0, selected: s.selected });
  }
  [...out].sort((a, b) => Number(a.selected) - Number(b.selected) || a.y - b.y).forEach((o, i) => { o.order = i; });
  return out.map(({ selected: _selected, ...stack }) => stack);
}

/** The pin a press at a spot is on: the topmost whose head or point holds it; failing that, the nearest within `slopPx`.
 *  Null when it is the map's. */
export function pinAt(stacks: readonly Stack[], x: number, y: number, slopPx: number): string | null {
  let near: { id: string; d: number } | null = null;
  for (const s of [...stacks].sort((a, b) => b.order - a.order)) {
    const d = pinDistance(x - s.x, y - s.y, s.headPx);
    if (d <= 0) return s.id;
    if (d <= slopPx && (!near || d < near.d)) near = { id: s.id, d };
  }
  return near?.id ?? null;
}

/** What a proposal's button says to a screen reader: its name, its net votes, my vote on it. */
export function saidOf(name: string, net: number, state: Pick<PinState, "vote">): string {
  const mine = state.vote === "for" ? ", you voted +" : state.vote === "against" ? ", you voted −" : state.vote === "conditional" ? ", your + waits on others" : "";
  return `${name}, ${net > 0 ? "+" : net < 0 ? "−" : ""}${Math.abs(net)}${mine}`;
}

/** What a key does among the proposals' buttons: a step forward or back, to the first or the last; null for any other key. */
export function stepOf(key: string): 1 | -1 | "first" | "last" | null {
  return key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : key === "Home" ? "first" : key === "End" ? "last" : null;
}
/** The button a step leads to from the `at`-th of `n` (it stops at the ends); -1 when there is nowhere to go. */
export function keyTarget(at: number, n: number, step: 1 | -1 | "first" | "last"): number {
  if (n <= 0 || at < 0) return -1;
  const to = step === "first" ? 0 : step === "last" ? n - 1 : Math.max(0, Math.min(n - 1, at + step));
  return to === at ? -1 : to;
}

/** What the map knows of a proposal that its pin shows. */
export interface PinState {
  selected: boolean;
  /** My vote on it (56's `PinLook.vote`). */
  vote: PinLook["vote"];
  /** How strongly it shows, 0 to 1 (a loser on the top map is under 1). */
  strength: number;
  /** How tall its object stands over the ground (m): 0 for one with no object (a change to what is there). */
  topM: number;
}

interface Entry { id: string; typeId: string; key: string; at: Vector3; sub: Submission; colour: string; net: number; state: PinState; said: string }

/** A pin as it was last drawn, for the checks: the proposal it shows, those in it, its point and head in client pixels,
 *  and the states it wears. */
export interface ShownPin { id: string; typeId: string; ids: string[]; x: number; y: number; headPx: number; headX: number; headY: number; selected: boolean; vote: PinLook["vote"]; strength: number }

/** The bodies of the pins, each drawn once: one picture a type and a state of selection, at the largest size it is ever
 *  shown, in a grid on one canvas that grows by rows as kinds come (a type has one colour, so there are at most two
 *  bodies a type: the whole catalogue, selected and not, is about 200). */
class Atlas {
  canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private readonly cells = new Map<string, number>();
  /** A cell: the largest head (selected, far), its lines and a pixel to spare; the point sits at (tipX, tipY) in it. */
  readonly cellW: number; readonly cellH: number; readonly tipX: number; readonly tipY: number;
  private readonly cols = 10; private rows = 0;
  constructor(readonly dpr: number) {
    const head = SIZE.farPx * PIN.selectedScale, pad = PIN.selectedKeylinePx + PIN.hairlinePx + 1;
    this.cellW = Math.ceil(head + 2 * pad);
    this.cellH = Math.ceil(head * (0.5 + PIN.tipK) + 2 * pad);
    this.tipX = this.cellW / 2; this.tipY = this.cellH - pad;
    this.ctx = this.canvas.getContext("2d")!;
    this.grow();
  }
  /** Six rows more, what is drawn kept. */
  private grow(): void {
    const next = document.createElement("canvas"), rows = this.rows + 6;
    next.width = Math.ceil(this.cellW * this.cols * this.dpr);
    next.height = Math.ceil(this.cellH * rows * this.dpr);
    const ctx = next.getContext("2d")!;
    if (this.rows) ctx.drawImage(this.canvas, 0, 0);
    this.canvas = next; this.ctx = ctx; this.rows = rows;
  }
  /** The head's width a body is drawn at in its cell. */
  static refPx(selected: boolean): number { return SIZE.farPx * (selected ? PIN.selectedScale : 1); }
  /** Where a body is in the atlas (px of the atlas canvas), drawn now if it was not there. */
  cell(typeId: string, colour: string, selected: boolean): { sx: number; sy: number; sw: number; sh: number } {
    const key = `${typeId}|${colour}|${selected ? 1 : 0}`;
    let i = this.cells.get(key);
    if (i === undefined) {
      if (this.cells.size >= this.cols * this.rows) this.grow();
      i = this.cells.size;
      this.cells.set(key, i);
      const x = (i % this.cols) * this.cellW, y = Math.floor(i / this.cols) * this.cellH;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.clearRect(x, y, this.cellW, this.cellH);
      this.ctx.save();
      this.ctx.translate(x + this.tipX, y + this.tipY);
      drawPinBody(this.ctx, { typeId, colour, selected }, Atlas.refPx(selected));
      this.ctx.restore();
    }
    const d = this.dpr;
    return { sx: (i % this.cols) * this.cellW * d, sy: Math.floor(i / this.cols) * this.cellH * d, sw: this.cellW * d, sh: this.cellH * d };
  }
}

export class Pins {
  private readonly entries = new Map<string, Entry>();
  private ranked: Entry[] = [];
  private stacks: Stack[] = [];
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private atlas: Atlas;
  private readonly v = new Vector3();
  private w = 0; private h = 0; private dpr = 1;
  /** A faint pin that wears a vote or a count is drawn whole here first, then laid down see-through as one picture. */
  private readonly scratch = document.createElement("canvas");
  /** The proposals' buttons for the keyboard and a screen reader, out of sight beside the canvas, and the one in focus. */
  private readonly keys = document.createElement("div");
  private readonly keyOf = new Map<string, HTMLButtonElement>();
  private keyOrder = "";
  private focused: string | null = null;
  /** Told, each frame, where the selected proposal's pin stands (its point in the scene and how far its top is above
   *  that on the screen, px), or null when the selection wears none: its name is put over the pin (55). */
  onSelectedPin: (at: Vector3 | null, risePx: number) => void = () => {};

  constructor(private readonly ground: Ground, private readonly stateOf: (s: Submission) => PinState, private readonly onPick: (id: string) => void) {
    this.canvas.className = "pin-layer";
    this.canvas.setAttribute("aria-hidden", "true");
    ground.canvas.insertAdjacentElement("afterend", this.canvas);
    this.keys.className = "pin-keys";
    this.keys.setAttribute("role", "group");
    this.keys.setAttribute("aria-label", "Proposals on the map: the arrow keys move between them, Enter selects");
    this.canvas.insertAdjacentElement("afterend", this.keys);
    this.keys.addEventListener("focusin", (e) => { this.focused = (e.target as HTMLElement).dataset.pin ?? null; this.tabStop(); ground.requestRender(); });
    this.keys.addEventListener("keydown", (e) => {
      const step = stepOf(e.key);
      if (step === null || !this.focused) return;
      const order = this.ranked.map((x) => x.id), to = keyTarget(order.indexOf(this.focused), order.length, step);
      if (to < 0) return;
      e.preventDefault();
      this.keyOf.get(order[to]!)?.focus();
    });
    this.keys.addEventListener("focusout", () => { this.focused = null; ground.requestRender(); });
    this.keys.addEventListener("click", (e) => { const id = (e.target as HTMLElement).dataset.pin; if (id) this.onPick(id); });
    this.ctx = this.canvas.getContext("2d")!;
    this.atlas = new Atlas(1);
    ground.onFrame(() => this.update());
    // the count's figures are Red Hat Mono: drawn again once the face has come
    void document.fonts?.load?.(`700 ${PIN.countFontPx}px "Red Hat Mono"`).then(() => ground.requestRender(), () => {});
  }

  /** Bring the pins in step with the proposals shown. */
  sync(shown: readonly Submission[]): void {
    const keep = new Set<string>();
    for (const s of shown) {
      keep.add(s.id);
      const key = pinKey(s), state = this.stateOf(s);
      let e = this.entries.get(s.id);
      if (!e || e.key !== key) {
        const at = spotOf(s);
        e = { id: s.id, typeId: s.typeId, key, at: new Vector3(at[0], this.ground.surfaceHeightAt(at[0], at[1]), -at[1]),
          sub: s, colour: familyColor(familyOf(s.typeId).id), net: 0, state, said: "" };
        this.entries.set(s.id, e);
      }
      e.state = state;
      e.sub = s;
      e.net = netVotes(s);
      e.said = saidOf(nameOf(s), e.net, state);
    }
    for (const id of [...this.entries.keys()]) if (!keep.has(id)) this.entries.delete(id);
    this.ranked = rankPins([...this.entries.values()].map((e) => ({ id: e.id, selected: e.state.selected, mine: !!e.state.vote, net: e.net }))).map((r) => this.entries.get(r.id)!);
    this.syncKeys();
    this.ground.requestRender();
  }

  /** Keep a button a proposal, in the pins' order (put in order again only while none has the focus: moving one drops it). */
  private syncKeys(): void {
    for (const [id, b] of this.keyOf) if (!this.entries.has(id)) { b.remove(); this.keyOf.delete(id); }
    for (const e of this.ranked) {
      let b = this.keyOf.get(e.id);
      if (!b) {
        b = document.createElement("button");
        b.type = "button"; b.dataset.pin = e.id;
        this.keyOf.set(e.id, b);
        this.keys.append(b);
      }
      if (b.textContent !== e.said) b.textContent = e.said;
      const pressed = String(e.state.selected);
      if (b.getAttribute("aria-pressed") !== pressed) b.setAttribute("aria-pressed", pressed);
    }
    const order = this.ranked.map((e) => e.id).join();
    if (order !== this.keyOrder && !this.keys.contains(document.activeElement)) { this.keyOrder = order; this.keys.append(...this.ranked.map((e) => this.keyOf.get(e.id)!)); }
    this.tabStop();
  }
  /** One stop for Tab: the proposal in focus, else the first; the others are reached with the arrow keys. */
  private tabStop(): void {
    const stop = this.focused && this.keyOf.has(this.focused) ? this.focused : this.ranked[0]?.id;
    for (const [id, b] of this.keyOf) { const t = id === stop ? 0 : -1; if (b.tabIndex !== t) b.tabIndex = t; }
  }

  private resize(): void {
    const w = this.ground.canvas.clientWidth, h = this.ground.canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    if (dpr !== this.dpr || this.atlas.dpr !== dpr) this.atlas = new Atlas(dpr);
    this.dpr = dpr;
  }

  /** Stand and draw the pins for the camera as it is now. Called every frame the map draws. */
  update(): void {
    this.resize();
    const { ctx, w, h, v } = this, cam = this.ground.camera;
    cam.updateMatrixWorld();
    const spots: Spot[] = [];
    let selectedAt: { at: Vector3; lift: number } | null = null;
    for (const e of this.ranked) {
      const objectPx = measureOf(e.sub, e.state.topM) * pxPerMetre(cam.position.distanceTo(e.at), cam.fov, h || 1);
      const lift = liftFor(objectPx, e.state.topM), headPx = headPxFor(objectPx);
      v.set(e.at.x, e.at.y + lift, e.at.z).project(cam);
      if (v.z < -1 || v.z > 1) continue; // behind the camera, or beyond what it draws
      const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h, reach = headPx * 2;
      if (e.state.selected && !selectedAt) selectedAt = { at: e.at, lift };
      if (x < -reach || x > w + reach || y < -reach || y > h + reach * 2) continue;
      spots.push({ id: e.id, x, y, headPx, selected: e.state.selected, strength: e.state.strength });
    }
    this.stacks = stackPins(spots);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    let risePx = 0;
    for (const s of [...this.stacks].sort((a, b) => a.order - b.order)) {
      const e = this.entries.get(s.id)!, st = e.state;
      const alpha = alphaOf(st), badged = !!st.vote || s.ids.length > 1;
      if (alpha < 1 && badged) {
        // faint and wearing a disc or a plate: the whole pin on the scratch canvas, then down as one see-through picture
        const pad = PIN.votePx + PIN.countPx, sw = Math.ceil(this.atlas.cellW + 2 * pad), sh = Math.ceil(this.atlas.cellH + 2 * pad), sc = this.scratch;
        if (sc.width !== Math.ceil(sw * this.dpr) || sc.height !== Math.ceil(sh * this.dpr)) { sc.width = Math.ceil(sw * this.dpr); sc.height = Math.ceil(sh * this.dpr); }
        const sx = sc.getContext("2d")!;
        sx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        sx.clearRect(0, 0, sw, sh);
        this.stamp(sx, e, s, sw / 2, sh - pad);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sc, 0, 0, sc.width, sc.height, s.x - sw / 2, s.y - (sh - pad), sw, sh);
      } else {
        ctx.globalAlpha = alpha;
        this.stamp(ctx, e, s, s.x, s.y);
      }
      ctx.globalAlpha = 1;
      if (this.focused && s.ids.includes(this.focused)) {
        // the proposal in the keyboard's focus: a ring round its pin's head
        const r = s.headPx / 2 + PIN.keylinePx + PIN.hairlinePx + 3, cy = s.y - PIN.tipK * s.headPx;
        ctx.beginPath(); ctx.arc(s.x, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = HAIRLINE; ctx.lineWidth = 4; ctx.stroke();
        ctx.strokeStyle = INK_LIGHT; ctx.lineWidth = 2; ctx.stroke();
      }
      if (st.selected && !risePx) risePx = s.headPx * (PIN.tipK + 0.5) + PIN.selectedKeylinePx + PIN.hairlinePx;
    }
    this.onSelectedPin(selectedAt && risePx ? v.set(selectedAt.at.x, selectedAt.at.y + selectedAt.lift, selectedAt.at.z) : null, risePx);
  }

  /** One pin, solid, its point at (x, y) on a canvas: its body from the atlas at its size, then its vote and its count. */
  private stamp(ctx: CanvasRenderingContext2D, e: Entry, s: Stack, x: number, y: number): void {
    const st = e.state, a = this.atlas, cell = a.cell(e.typeId, e.colour, st.selected), k = s.headPx / Atlas.refPx(st.selected), spot = badgeSpots(s.headPx);
    ctx.drawImage(a.canvas, cell.sx, cell.sy, cell.sw, cell.sh, x - a.tipX * k, y - a.tipY * k, a.cellW * k, a.cellH * k);
    if (st.vote) { ctx.save(); ctx.translate(x + spot.vote[0], y + spot.vote[1]); drawVote(ctx, st.vote); ctx.restore(); }
    if (s.ids.length > 1) { ctx.save(); ctx.translate(x + spot.count[0], y + spot.count[1]); drawCount(ctx, s.ids.length); ctx.restore(); }
  }

  /** The proposal whose pin a press at a client pixel is on, or null when the press is the map's. */
  hitAt(clientX: number, clientY: number, touch = false): string | null {
    const r = this.ground.canvas.getBoundingClientRect();
    return pinAt(this.stacks, clientX - r.left, clientY - r.top, touch ? TAP_SLOP.touchPx : TAP_SLOP.mousePx);
  }

  /** The proposals standing in the same pin as this one, itself left out (a stack's card lists them). */
  stackedWith(id: string): string[] {
    return this.stacks.find((s) => s.ids.includes(id))?.ids.filter((x) => x !== id) ?? [];
  }

  /** The pins as last drawn (for the checks), in client pixels. */
  shown(): ShownPin[] {
    const r = this.ground.canvas.getBoundingClientRect();
    return this.stacks.map((s) => {
      const e = this.entries.get(s.id);
      return { id: s.id, typeId: e?.typeId ?? "", ids: [...s.ids], x: r.left + s.x, y: r.top + s.y, headPx: s.headPx, headX: r.left + s.x, headY: r.top + s.y - PIN.tipK * s.headPx,
        selected: !!e?.state.selected, vote: e?.state.vote ?? null, strength: e?.state.strength ?? 1 };
    });
  }
}
