// Other people's placements as ghosts: 2D billboards, never 3D, the way performance-first online
// games draw other players' intentions. Each ghost is a small plate (its author's name, what they
// are placing, and the preset's picture from 58) in the proposal's colour, paler (55 % lightness,
// 45 % opacity), hovering 2 m over the spot with a dot on the ground under it, the same size on
// screen at any zoom. Every plate lives in ONE canvas atlas, and every ghost, dot and particle is
// one instance of ONE instanced quad: one texture, one draw call, nothing allocated per frame.
// Slots, instances and the effect's rings come from pools allocated once. A ghost glides between
// the live channel's ticks; at most 64 show (a nearer newcomer displaces the farthest). A placement plays a
// one-shot 700 ms effect: a ring widening on the ground in the type's hue and 12 particles thrown
// up from the spot. Frames are drawn only while something moves: idle, the layer asks for none.
import {
  CanvasTexture, Color, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicMaterial, RingGeometry, ShaderMaterial, type PerspectiveCamera, type Camera, type Vector3,
} from "three";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { TYPES_BY_ID, type Shape } from "@vote-on-proposals/10-define-proposal-types";

/** How many of each the pools hold. */
export const LIMITS = { ghosts: 64, effects: 4, particles: 12 };
/** The look: the paler colour, the hover height, a plate's size in CSS pixels, the glide and fade times, the effect. */
export const LOOK = {
  lightness: 0.55, opacity: 0.45, hoverM: 2, plateW: 232, plateH: 52, stemPx: 7, dotPx: 9,
  glideMs: 250, fadeMs: 160, effectMs: 700, particlePx: 11, ringPx: 64,
};
const FONT = '"Red Hat Mono", "Courier New", monospace';

/** A ghost as the live channel delivers it (local metres; turn in degrees; r the placement's radius). */
export interface GhostIn { who: string; name: string; typeId: string; label: string; x: number; y: number; turn: number; shape: Shape; r: number }

// ── pure parts (tested beside this file) ──────────────────────────────────

/** A colour made paler: the same hue and saturation at `lightness`; as CSS and as 0..1 RGB. */
export function paler(hex: string, lightness = LOOK.lightness): { css: string; rgb: [number, number, number] } {
  const c = new Color(/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#9a9a9a");
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const out = new Color().setHSL(hsl.h, Math.min(hsl.s, 0.85), lightness);
  return { css: `#${out.getHexString()}`, rgb: [out.r, out.g, out.b] };
}

/** Slots handed out by key, at most `capacity`, the lowest free first (so the atlas stays short). */
export class SlotPool {
  private readonly byKey = new Map<string, number>();
  private readonly free: number[];
  constructor(readonly capacity: number) { this.free = Array.from({ length: capacity }, (_, i) => capacity - 1 - i); }
  get used(): number { return this.byKey.size; }
  /** The highest slot in use plus one (how much of the atlas must exist). */
  get extent(): number { let m = 0; for (const s of this.byKey.values()) m = Math.max(m, s + 1); return m; }
  slotOf(key: string): number | undefined { return this.byKey.get(key); }
  acquire(key: string): number | null {
    const have = this.byKey.get(key);
    if (have !== undefined) return have;
    if (!this.free.length) return null;
    this.free.sort((a, b) => b - a);
    const s = this.free.pop()!;
    this.byKey.set(key, s);
    return s;
  }
  release(key: string): void {
    const s = this.byKey.get(key);
    if (s === undefined) return;
    this.byKey.delete(key);
    this.free.push(s);
  }
}

/** The atlas: a strip at the top for the shared glyphs (the dot), then rows of plates, `perRow` across. */
export interface AtlasLayout { scale: number; cellW: number; cellH: number; perRow: number; strip: number; width: number; height: number }
export function atlasLayout(slots: number, scale: number): AtlasLayout {
  const cellW = Math.ceil(LOOK.plateW * scale), cellH = Math.ceil((LOOK.plateH + LOOK.stemPx) * scale), perRow = 4;
  // rows grow four at a time, so a few ghosts never make the atlas reallocate
  const rows = Math.max(4, Math.ceil(Math.ceil(Math.max(1, slots) / perRow) / 4) * 4);
  const strip = Math.ceil(32 * scale);
  return { scale, cellW, cellH, perRow, strip, width: cellW * perRow, height: strip + rows * cellH };
}
/** Where a slot's plate is in the canvas (pixels from the top left). */
export function cellOf(slot: number, a: AtlasLayout): { x: number; y: number } {
  return { x: (slot % a.perRow) * a.cellW, y: a.strip + Math.floor(slot / a.perRow) * a.cellH };
}
/** A canvas rectangle as texture coordinates (u0, v0 at its bottom, width, height; the texture is flipped). */
export function uvOf(x: number, y: number, w: number, h: number, a: AtlasLayout): [number, number, number, number] {
  return [x / a.width, 1 - (y + h) / a.height, w / a.width, h / a.height];
}

/** The key of the item farthest from (cx, cy), and its distance (the one a nearer newcomer displaces). */
export function farthest(items: Iterable<[string, { x: number; y: number }]>, cx: number, cy: number): { key: string; d: number } | null {
  let best: { key: string; d: number } | null = null;
  for (const [key, p] of items) { const d = Math.hypot(p.x - cx, p.y - cy); if (!best || d > best.d) best = { key, d }; }
  return best;
}

/** The effect at `t` (0..1): the ring's radius as a share of its reach and its opacity, the particles' throw, rise, size and opacity. */
export function effectAt(t: number): { ring: number; ringOpacity: number; throw: number; rise: number; size: number; opacity: number } {
  const u = Math.min(1, Math.max(0, t)), out = 1 - (1 - u) ** 3; // ease out
  return { ring: 0.15 + 0.85 * out, ringOpacity: 0.9 * (1 - u) ** 1.5, throw: out, rise: 4 * u * (1 - u), size: 1 - 0.55 * u, opacity: 1 - u * u };
}
/** The 12 directions particles fly in: evenly round, jittered by a seed so two effects differ. */
export function particleDirections(seed: number, n = LIMITS.particles): [number, number][] {
  let s = (seed >>> 0) || 1;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + rand() * 0.6) / n) * Math.PI * 2, reach = 0.6 + 0.4 * rand();
    return [Math.cos(a) * reach, Math.sin(a) * reach];
  });
}
/** A string's hash (the effect's seed from a submission id). */
export function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ── the layer ─────────────────────────────────────────────────────────────

interface Shown {
  g: GhostIn;
  /** Where it was drawn last, where it is going, and when the glide began (ms). */
  fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t0: number;
  /** Fading in (since `born`) or out (since `dying`, then released). */
  born: number; dying: number | null;
  rgb: [number, number, number];
  /** What its plate shows, to redraw it only when that changes. */
  drawn: string;
}
interface Effect { x: number; y: number; z: number; reachM: number; rgb: [number, number, number]; t0: number; dirs: [number, number][]; ring: Mesh<RingGeometry, MeshBasicMaterial> }

const MAX_INSTANCES = LIMITS.ghosts * 2 + LIMITS.effects * LIMITS.particles;
const VERTEX = /* glsl */ `
attribute vec3 iCenter; attribute vec2 iSize; attribute vec2 iOffset; attribute vec4 iUv; attribute vec4 iColor;
uniform float uPx;
varying vec2 vUv; varying vec4 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(iCenter, 1.0);
  mv.xy += (position.xy * iSize + iOffset) * uPx * -mv.z;
  gl_Position = projectionMatrix * mv;
  vUv = iUv.xy + uv * iUv.zw;
  vColor = iColor;
}`;
const FRAGMENT = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv; varying vec4 vColor;
void main() {
  vec4 c = texture2D(map, vUv) * vColor;
  if (c.a < 0.01) discard;
  gl_FragColor = c;
}`;

export interface GhostLayerOptions {
  /** A preset's picture (a data or icon URL). */
  pictureOf(typeId: string): string;
  /** Where the view is centred (local metres), to keep the nearest ghosts when there are too many. */
  centre(): { x: number; y: number };
  /** How long the placement effect plays (ms; default LOOK.effectMs): the probes stretch it to catch it mid-flight. */
  effectMs?: number;
}

/** The ghosts and the placement effects, drawn in one instanced call over the scene. */
export class GhostLayer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly shown = new Map<string, Shown>();
  private readonly slots = new SlotPool(LIMITS.ghosts);
  private readonly effects: Effect[] = [];
  private readonly rings: Mesh<RingGeometry, MeshBasicMaterial>[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private layout: AtlasLayout;
  private texture: CanvasTexture | null = null;
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly attrs: Record<"iCenter" | "iSize" | "iOffset" | "iUv" | "iColor", InstancedBufferAttribute>;
  private readonly attrList: InstancedBufferAttribute[];
  private dirtyAtlas = false;
  private readonly scale = Math.min(2, Math.max(1, typeof devicePixelRatio === "number" ? devicePixelRatio : 1));

  constructor(private readonly ground: Pick<Ground, "scene" | "camera" | "canvas" | "requestRender" | "surfaceHeightAt">, private readonly opts: GhostLayerOptions) {
    this.layout = atlasLayout(0, this.scale);
    const geometry = new InstancedBufferGeometry();
    // a quad anchored at its bottom centre: x −0.5..0.5, y 0..1
    geometry.setAttribute("position", new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    geometry.setAttribute("uv", new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (size: number) => new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * size), size).setUsage(DynamicDrawUsage);
    this.attrs = { iCenter: attr(3), iSize: attr(2), iOffset: attr(2), iUv: attr(4), iColor: attr(4) };
    for (const [name, a] of Object.entries(this.attrs)) geometry.setAttribute(name, a);
    this.attrList = Object.values(this.attrs);
    geometry.instanceCount = 0;
    const material = new ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
      uniforms: { map: { value: null }, uPx: { value: 0.001 } },
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = "live-ghosts";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
    // pixels to world units at unit depth, from the camera's field of view and the canvas's CSS height
    this.mesh.onBeforeRender = (_r, _s, camera: Camera) => {
      const cam = camera as PerspectiveCamera;
      material.uniforms.uPx!.value = (2 * Math.tan(((cam.fov ?? 50) * Math.PI) / 360)) / Math.max(1, ground.canvas.clientHeight);
    };
    for (let i = 0; i < LIMITS.effects; i++) {
      const ring = new Mesh(new RingGeometry(0.82, 1, 56).rotateX(-Math.PI / 2), new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));
      ring.name = "live-ring";
      ring.visible = false;
      ring.renderOrder = 19;
      ring.frustumCulled = false;
      this.rings.push(ring);
      ground.scene.add(ring);
    }
    ground.scene.add(this.mesh);
  }

  /** How many ghosts stand now (fading ones included). */
  get count(): number { return this.shown.size; }

  /** A ghost arrived or moved: glide to its new spot over one tick. */
  upsert(g: GhostIn, now = performance.now()): void {
    const z = this.ground.surfaceHeightAt(g.x, g.y) + LOOK.hoverM;
    const have = this.shown.get(g.who);
    if (have) {
      const p = this.positionOf(have, now);
      Object.assign(have, { g, fx: p[0], fy: p[1], fz: p[2], tx: g.x, ty: g.y, tz: z, t0: now, dying: null });
      if (have.drawn !== this.plateKey(g)) { have.rgb = paler(colourOf(g.typeId)).rgb; this.drawPlate(have); }
    } else {
      if (this.slots.acquire(g.who) === null) {
        // the pool is full: a newcomer nearer the view's centre than the farthest ghost takes its place
        const c = this.opts.centre(), far = farthest(this.targets(), c.x, c.y);
        if (!far || far.d <= Math.hypot(g.x - c.x, g.y - c.y)) return;
        this.shown.delete(far.key); this.slots.release(far.key);
        this.slots.acquire(g.who);
      }
      const s: Shown = { g, fx: g.x, fy: g.y, fz: z, tx: g.x, ty: g.y, tz: z, t0: now, born: now, dying: null, rgb: paler(colourOf(g.typeId)).rgb, drawn: "" };
      this.shown.set(g.who, s);
      this.drawPlate(s);
    }
    this.ground.requestRender();
  }

  /** A ghost went (placed, discarded, out of view, its page closed): it fades out, then its slot is free. */
  remove(who: string, now = performance.now()): void {
    const s = this.shown.get(who);
    if (!s || s.dying !== null) return;
    s.dying = now;
    this.ground.requestRender();
  }

  /** Every ghost gone at once (the socket closed). */
  clear(): void {
    for (const who of [...this.shown.keys()]) { this.shown.delete(who); this.slots.release(who); }
    this.ground.requestRender();
  }

  /** The placement effect at a spot: a ring in the type's hue widening to `reachM`, and the particles. */
  burst(x: number, y: number, color: string, reachM: number, seed: number, now = performance.now()): void {
    if (this.effects.length >= LIMITS.effects) this.endEffect(this.effects[0]!);
    const ring = this.rings.find((r) => !r.visible);
    if (!ring) return;
    this.atlas(); // the particles' dot lives in the atlas, made with the first ghost or here
    const rgb = paler(color, 0.6).rgb;
    ring.material.color.setRGB(rgb[0], rgb[1], rgb[2]);
    ring.visible = true;
    this.effects.push({ x, y, z: this.ground.surfaceHeightAt(x, y), reachM: Math.max(4, reachM), rgb, t0: now, dirs: particleDirections(seed), ring });
    this.ground.requestRender();
  }
  get effectsRunning(): number { return this.effects.length; }

  /** Lay out this frame's instances; true while anything still moves (the caller asks for another frame). */
  frame(now = performance.now()): boolean {
    let moving = false;
    // the ghosts that faded out give their slots back
    for (const [who, s] of this.shown) if (s.dying !== null && now - s.dying >= LOOK.fadeMs) { this.shown.delete(who); this.slots.release(who); }
    if (this.dirtyAtlas && this.texture) { this.texture.needsUpdate = true; this.dirtyAtlas = false; }
    const a = this.layout, A = this.attrs;
    let n = 0;
    const put = (x: number, h: number, y: number, w: number, hpx: number, ox: number, oy: number, uv: [number, number, number, number], r: number, g: number, b: number, alpha: number) => {
      A.iCenter.setXYZ(n, x, h, -y); A.iSize.setXY(n, w, hpx); A.iOffset.setXY(n, ox, oy);
      A.iUv.setXYZW(n, uv[0], uv[1], uv[2], uv[3]); A.iColor.setXYZW(n, r, g, b, alpha);
      n++;
    };
    const dotUv = uvOf(0, 0, 32 * a.scale, 32 * a.scale, a);
    for (const s of this.shown.values()) {
      const slot = this.slots.slotOf(s.g.who);
      if (slot === undefined) continue;
      const [x, y, z] = this.positionOf(s, now);
      if (now - s.t0 < LOOK.glideMs) moving = true;
      const fade = s.dying !== null ? 1 - (now - s.dying) / LOOK.fadeMs : Math.min(1, (now - s.born) / LOOK.fadeMs);
      if (fade < 1) moving = true;
      const cell = cellOf(slot, a);
      put(x, z, y, LOOK.plateW, LOOK.plateH + LOOK.stemPx, 0, 0, uvOf(cell.x, cell.y, a.cellW, a.cellH, a), 1, 1, 1, Math.max(0, fade));
      put(x, z - LOOK.hoverM, y, LOOK.dotPx, LOOK.dotPx, 0, -LOOK.dotPx / 2, dotUv, s.rgb[0], s.rgb[1], s.rgb[2], 0.9 * Math.max(0, fade));
    }
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i]!, t = (now - e.t0) / (this.opts.effectMs ?? LOOK.effectMs);
      if (t >= 1) { this.endEffect(e); continue; }
      moving = true;
      const f = effectAt(t);
      // at least LOOK.ringPx on screen, so the effect reads from far off too
      e.ring.position.set(e.x, e.z + 0.15, -e.y);
      const reach = Math.max(e.reachM, LOOK.ringPx * this.metresPerPixel(e.ring.position));
      e.ring.scale.setScalar(reach * f.ring);
      e.ring.material.opacity = f.ringOpacity;
      const size = LOOK.particlePx * f.size;
      for (const [dx, dy] of e.dirs) {
        put(e.x + dx * reach * 0.8 * f.throw, e.z + 0.5 + f.rise * reach * 0.5, e.y + dy * reach * 0.8 * f.throw, size, size, 0, -size / 2, dotUv, e.rgb[0], e.rgb[1], e.rgb[2], f.opacity);
      }
    }
    if (n === 0 && !this.mesh.visible) return moving; // idle: nothing to upload
    const g = this.mesh.geometry;
    g.instanceCount = n;
    for (const attr of this.attrList) { attr.clearUpdateRanges(); attr.addUpdateRange(0, Math.max(1, n) * attr.itemSize); attr.needsUpdate = true; }
    this.mesh.visible = n > 0;
    return moving;
  }

  dispose(): void {
    this.ground.scene.remove(this.mesh);
    this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.texture?.dispose();
    for (const r of this.rings) { this.ground.scene.remove(r); r.geometry.dispose(); r.material.dispose(); }
  }

  private *targets(): Iterable<[string, { x: number; y: number }]> {
    for (const [who, s] of this.shown) yield [who, { x: s.tx, y: s.ty }];
  }

  private endEffect(e: Effect): void {
    e.ring.visible = false;
    this.effects.splice(this.effects.indexOf(e), 1);
  }

  /** Metres per CSS pixel at a world point. */
  private metresPerPixel(at: Vector3): number {
    const cam = this.ground.camera;
    return (2 * Math.tan((cam.fov * Math.PI) / 360) * cam.position.distanceTo(at)) / Math.max(1, this.ground.canvas.clientHeight);
  }

  private positionOf(s: Shown, now: number): [number, number, number] {
    const t = Math.min(1, Math.max(0, (now - s.t0) / LOOK.glideMs));
    return [s.fx + (s.tx - s.fx) * t, s.fy + (s.ty - s.fy) * t, s.fz + (s.tz - s.fz) * t];
  }

  private plateKey(g: GhostIn): string { return `${g.name}|${g.label}|${g.typeId}|${this.opts.pictureOf(g.typeId)}`; }

  /** The atlas canvas, made (or grown four rows at a time) so every slot in use has a cell; growing redraws them all. */
  private atlas(): CanvasRenderingContext2D | null {
    if (typeof document === "undefined") return null;
    const want = atlasLayout(this.slots.extent, this.scale);
    if (!this.canvas || want.height > this.layout.height) {
      this.layout = want;
      this.canvas ??= document.createElement("canvas");
      this.canvas.width = want.width; this.canvas.height = want.height;
      const ctx = this.canvas.getContext("2d")!;
      // the shared glyph: a soft round dot, white (tinted per instance)
      const r = 16 * want.scale, grad = ctx.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, "rgba(255,255,255,1)"); grad.addColorStop(0.6, "rgba(255,255,255,.95)"); grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 2 * r, 2 * r);
      this.texture?.dispose();
      this.texture = new CanvasTexture(this.canvas);
      this.mesh.material.uniforms.map!.value = this.texture;
      for (const s of this.shown.values()) if (s.drawn) { s.drawn = ""; this.drawPlate(s); }
    }
    return this.canvas.getContext("2d");
  }

  /** Draw a ghost's plate into its cell: the paler colour at 45 %, the picture, the name over what is being placed, a stem to the spot. */
  private drawPlate(s: Shown): void {
    const slot = this.slots.slotOf(s.g.who);
    const ctx = slot === undefined ? null : this.atlas();
    if (!ctx || slot === undefined) return;
    const a = this.layout, k = a.scale, { x, y } = cellOf(slot, a);
    const key = this.plateKey(s.g);
    s.drawn = key;
    const url = this.opts.pictureOf(s.g.typeId);
    ctx.save();
    ctx.clearRect(x, y, a.cellW, a.cellH);
    ctx.translate(x, y); ctx.scale(k, k);
    const W = LOOK.plateW, H = LOOK.plateH, tint = paler(colourOf(s.g.typeId));
    ctx.globalAlpha = LOOK.opacity;
    ctx.fillStyle = tint.css;
    ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); ctx.moveTo(W / 2 - 6, H); ctx.lineTo(W / 2 + 6, H); ctx.lineTo(W / 2, H + LOOK.stemPx); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    const img = this.image(url, () => { if (this.shown.get(s.g.who) === s) { s.drawn = ""; this.drawPlate(s); } });
    if (img) ctx.drawImage(img, 6, 6, H - 12, H - 12);
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,.65)"; ctx.shadowBlur = 2;
    const left = H, room = W - left - 6;
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText(fit(ctx, s.g.name, room), left, 21);
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(fit(ctx, s.g.label || s.g.typeId.replace(/-/g, " "), room), left, 38);
    ctx.restore();
    this.dirtyAtlas = true;
    this.ground.requestRender();
  }

  /** A picture, loaded once; `then` runs when it arrives (the plate is drawn without it meanwhile). */
  private image(url: string, then: () => void): HTMLImageElement | null {
    const have = this.images.get(url);
    if (have) return have.complete && have.naturalWidth ? have : null;
    const img = new Image();
    img.onload = then;
    img.src = url;
    this.images.set(url, img);
    return null;
  }
}

/** The text, cut with an ellipsis to fit `room` pixels. */
function fit(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > room) t = t.slice(0, -1);
  return `${t}…`;
}

const colourOf = (typeId: string): string => TYPES_BY_ID.get(typeId)?.color ?? "#9a9a9a";
