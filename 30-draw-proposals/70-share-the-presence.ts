// The live channel: one WebSocket to the votes API (/api/live, 40-vote-on-proposals/55-share-the-presence.py)
// that shows everyone what the others are placing right now and tells this page the moment a drawing is
// placed or a vote changes. Built the way performance-first online games do it: the server is the
// authority and this page only renders; the placement under way travels as a small delta on a fixed
// tick (at most 2 a second while it moves, a keep-alive every 5 s while it rests, nothing when nobody
// places); the page says which part of the board it sees (twice a second at most, only when that
// changes) and hears only the ghosts there; the ghosts glide between ticks (75). While the socket is
// open the 3 s poll backs off to 15 s and the drawings are re-read after the room's events instead, one re-read 2–3 s
// after the first of a burst (the delay chosen once per page, so a hundred pages do not all ask at once; a placement's
// effect plays on the event itself, without waiting for it); when it
// drops, the poll comes back and the socket reconnects with a growing wait. While the room says it is degraded
// (its instance cannot hear the others) the poll comes back too, and its resync re-reads the drawings once. A
// peer's ghost not heard of for 8 s is dropped here (75); the server's sweep is the backstop. The toolbar's live
// dot (20/70) follows: Live, Catching up, Offline. Everything works without it.
import { Vector3, type PerspectiveCamera } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { LiveState } from "@show-the-ground/70-lay-out-the-chrome";
import { TYPES_BY_ID, nameOf, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { GhostLayer, hashOf, type GhostIn } from "./75-show-the-ghosts";

/** The placement under way on this page: the ghost under the cursor, or a place waiting for its author's + (with its id). */
export interface Placing { id?: string; typeId: string; label?: string | null; x: number; y: number; rotationDeg: number; shape: Shape; widthM: number }

/** What the live channel needs from the drawing step (00's DrawTools); without the optional parts it still shows the others. */
export interface LiveTools {
  submissions(): Submission[];
  /** Hear the placement under way change (null when it ends). */
  onPlacing?(cb: (p: Placing | null) => void): () => void;
  /** Re-read the drawings now. */
  refresh?(): Promise<void>;
  /** Re-read the drawings this often (ms). */
  setPollMs?(ms: number): void;
  /** A preset's picture (58), for the ghosts' plates. */
  pictureOf?(typeId: string): string;
}

/** What the channel needs of a socket (a WebSocket, or a stand-in in a test). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
}

export interface PresenceOptions {
  /** This person's name, sent when the socket opens (a change reconnects with the new one). */
  name: string | (() => string);
  /** Ramp a placed drawing's heat in (step 55's `heat.pulseIn`), once the drawing is in the submissions. */
  pulseIn?(id: string): void;
  /** The socket's URL; by default the API's /live as ws:// or wss://. */
  url?: string;
  /** Open a socket to a URL; by default `new WebSocket(url)` (a test hands in a fake). */
  open?: (url: string) => SocketLike;
  /** Where the page's re-read jitter comes from; by default Math.random (a test hands in a fixed one). */
  random?: () => number;
}

/** What the checks read (window.exit12n.live). */
export interface LiveStats {
  readonly connected: boolean; readonly degraded: boolean; readonly ghosts: number; sent: number; received: number; bytesSent: number; bytesReceived: number; effects: number;
  /** Wall-clock ms: the last placement sent, the last ghost heard, the last effect played, the last placed or changed event heard (for the probes' timings). */
  ghostSentAt: number; ghostHeardAt: number; effectAt: number; eventAt: number;
  /** The drawing the last effect played for. */
  effectId: string;
}
export interface Presence { stats: LiveStats; layer: GhostLayer; close(): void }

/** The tick: the placement goes out at most this often, a resting one is resent this often, the view at most this often;
 *  the drawings are re-read this long after the room's first event of a burst, plus up to `refreshJitterMs` chosen once per page. */
export const TICK = { ghostMs: 500, keepAliveMs: 5000, viewMs: 500, refreshDebounceMs: 2000, refreshJitterMs: 1000, silentMs: 45_000, pulseWaitMs: 8000 };
/** The poll while the socket is open, without it, and while the room says it is degraded (as if without it). */
export const POLL = { open: 15_000, closed: 3000, degraded: 3000 };

// ── pure parts (tested beside this file) ──────────────────────────────────

/** The socket's URL from the API's base (relative in dev, absolute in a build) and the page's address. */
export function socketUrl(apiBase: string, page: string, name: string): string {
  const u = new URL(`${apiBase.replace(/\/$/, "")}/live`, page);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.searchParams.set("name", name);
  return u.toString();
}

export interface Rect { minX: number; minY: number; maxX: number; maxY: number }

/** The part of the board the camera sees (local metres), from its four corner rays on the plane at height `h`,
 *  each ray reaching at most `reachM` (rays over the horizon stop there), plus a margin: a quarter of the size, at least `minMarginM`. */
export function viewRectOf(camera: PerspectiveCamera, h: number, reachM: number, minMarginM = 40): Rect {
  camera.updateMatrixWorld();
  const o = camera.position, d = new Vector3();
  let minX = o.x, maxX = o.x, minY = -o.z, maxY = -o.z;
  for (const [nx, ny] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    d.set(nx, ny, 0.5).unproject(camera).sub(o).normalize();
    const t = d.y < -1e-6 ? Math.min(reachM, (h - o.y) / d.y) : reachM;
    const x = o.x + d.x * Math.max(0, t), y = -(o.z + d.z * Math.max(0, t));
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const m = Math.max(minMarginM, 0.25 * Math.max(maxX - minX, maxY - minY));
  const r = (v: number) => Math.round(v);
  return { minX: r(minX - m), minY: r(minY - m), maxX: r(maxX + m), maxY: r(maxY + m) };
}

/** Whether a new view differs enough from the last one sent to be worth sending (5 % of its size, or 5 m). */
export function viewChanged(a: Rect | null, b: Rect): boolean {
  if (!a) return true;
  const tol = Math.max(5, 0.05 * Math.max(b.maxX - b.minX, b.maxY - b.minY));
  return Math.abs(a.minX - b.minX) > tol || Math.abs(a.minY - b.minY) > tol || Math.abs(a.maxX - b.maxX) > tol || Math.abs(a.maxY - b.maxY) > tol;
}

/** The placement under way as the wire carries it (decimetres, whole degrees). */
export function ghostMessage(p: Placing): { t: "ghost"; x: number; y: number; typeId: string; label: string; turn: number; shape: Shape; r: number } {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { t: "ghost", x: r1(p.x), y: r1(p.y), typeId: p.typeId, label: nameOf({ typeId: p.typeId, label: p.label }), turn: Math.round(((p.rotationDeg % 360) + 360) % 360), shape: p.shape, r: r1(p.widthM / 2) };
}

/** The placement's tick: what to send and when. At most one message per `ghostMs`; a resting placement is resent
 *  every `keepAliveMs` (the server forgets a ghost not heard of for 15 s); its end goes out at once. */
export class GhostTicker {
  private want: string | null = null;
  private sent: string | null = null;
  private sentAt = -Infinity;
  /** The placement now (null: none). Returns true when its end must go out at once. */
  set(p: Placing | null): boolean {
    this.want = p ? JSON.stringify(ghostMessage(p)) : null;
    return this.want === null && this.sent !== null;
  }
  /** What to send at `now`, if anything. */
  due(now: number): string | null {
    if (this.want === null) {
      if (this.sent === null) return null;
      this.sent = null; this.sentAt = now;
      return JSON.stringify({ t: "ghost", gone: true });
    }
    if (now - this.sentAt < TICK.ghostMs) return null;
    if (this.want === this.sent && now - this.sentAt < TICK.keepAliveMs) return null;
    this.sent = this.want; this.sentAt = now;
    return this.want;
  }
  /** Whether the tick must keep running (a placement is under way, or its end has not gone out). */
  get active(): boolean { return this.want !== null || this.sent !== null; }
  /** The socket was replaced: everything goes out again. */
  reset(): void { this.sent = null; this.sentAt = -Infinity; }
}

/** This page's wait between the room's first event of a burst and its re-read: 2 s plus up to 1 s, so the pages of a
 *  room spread their reads and each reads at most once per wait (at 100 pages, at most 40–50 a second however busy the
 *  room is; 57 a second failed in the stress test of 2026-11-03). */
export function refreshDelayMs(rand: () => number = Math.random): number {
  return TICK.refreshDebounceMs + rand() * TICK.refreshJitterMs;
}

/** The wait before reconnecting: 1, 2, 4 … 30 s, each ±20 %. */
export function backoffMs(attempt: number, rand = Math.random): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)) * (0.8 + 0.4 * rand());
}

// ── the channel ───────────────────────────────────────────────────────────

type Incoming =
  | { t: "hello"; who: string }
  | ({ t: "ghost"; gone?: false } & GhostIn)
  | { t: "ghost"; who: string; gone: true }
  | { t: "placed"; id: string; kind: string; typeId: string; color: string; x: number; y: number; name: string }
  | { t: "changed"; kind: string; id: string }
  | { t: "ping"; degraded?: boolean }
  | { t: "resync" };

export function sharePresence(app: App, ground: Ground, tools: LiveTools, opts: PresenceOptions): Presence {
  const nameNow = () => (typeof opts.name === "function" ? opts.name() : opts.name);
  const layer = new GhostLayer(ground, {
    centre: () => ({ x: ground.rig.pose.x, y: ground.rig.pose.y }),
    // `?fxms=` stretches the placement effect, so a shot on a slow headless page catches it mid-flight
    effectMs: Number(new URLSearchParams(typeof location === "undefined" ? "" : location.search).get("fxms")) || undefined,
  });
  let socket: SocketLike | null = null, connectedName = "", attempt = 0, openedAt = 0, lastHeard = 0, degraded = false;
  let closed = false, reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const stats = {
    get connected() { return socket?.readyState === 1; },
    get degraded() { return degraded; },
    get ghosts() { return layer.count; },
    sent: 0, received: 0, bytesSent: 0, bytesReceived: 0, effects: 0, ghostSentAt: 0, ghostHeardAt: 0, effectAt: 0, eventAt: 0, effectId: "",
  };
  const tell = (s: LiveState) => ground.controls.setLive(s);
  const send = (text: string) => {
    if (socket?.readyState !== 1) return;
    socket.send(text);
    stats.sent++; stats.bytesSent += text.length;
  };

  // ── the placement under way, on a fixed tick ──
  const ticker = new GhostTicker();
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  const tick = () => {
    const msg = ticker.due(performance.now());
    if (msg) { send(msg); stats.ghostSentAt = Date.now(); }
    if (!ticker.active && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  };
  /** The provisional place of mine whose + would place it: its effect plays here once it is saved. */
  let mine: { id: string; at: number } | null = null;
  const offPlacing = tools.onPlacing?.((p) => {
    if (p?.id) mine = { id: p.id, at: performance.now() };
    if (ticker.set(p)) tick();
    if (ticker.active && !tickTimer) { tick(); tickTimer = setInterval(tick, TICK.ghostMs); }
  });

  // ── what this page sees, at most twice a second ──
  let lastView: Rect | null = null, viewTimer: ReturnType<typeof setTimeout> | null = null;
  const sendView = () => {
    viewTimer = null;
    const v = viewRectOf(ground.camera, ground.rig.focusZ, Math.max(1500, ground.rig.pose.distance * 4));
    if (!viewChanged(lastView, v)) return;
    lastView = v;
    send(JSON.stringify({ t: "view", ...v }));
  };
  const offFrame = ground.onFrame(() => {
    if (layer.frame()) ground.requestRender();
    if (socket?.readyState === 1 && !viewTimer) viewTimer = setTimeout(sendView, TICK.viewMs);
  });

  // ── the drawings re-read on the room's events, and a placed drawing's heat ramped in once it is there ──
  const pulses = new Map<string, number>();
  const refreshMs = refreshDelayMs(opts.random);
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const refreshSoon = () => {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void (tools.refresh?.() ?? Promise.resolve()).then(settlePulses, (e: unknown) => app.report(e, "Refreshing the drawings"));
    }, refreshMs);
  };
  const effected = new Set<string>();
  function settlePulses(): void {
    const now = performance.now();
    const subs = tools.submissions();
    // my own +: the provisional place is now a saved drawing
    if (mine && now - mine.at < TICK.pulseWaitMs) {
      const s = subs.find((x) => x.id === mine!.id);
      if (s) { playEffect(s.id, s.coords[Math.floor(s.coords.length / 2)]!, s.typeId, s.color); mine = null; }
    }
    for (const [id, at] of pulses) {
      if (now - at > TICK.pulseWaitMs) { pulses.delete(id); continue; }
      if (subs.some((s) => s.id === id && s.votes.length > 0)) { pulses.delete(id); opts.pulseIn?.(id); }
    }
    // a placement whose effect played but which the last re-read did not carry (the answering instance may have lost
    // the `placed` from its queue and served its kept list): one more re-read, until the pulse is too old (reviewer, 11/3)
    if (pulses.size) refreshSoon();
  }
  const offSubs = app.on("submissions", settlePulses);
  function playEffect(id: string, at: readonly number[], typeId: string, color: string): void {
    if (effected.has(id)) return;
    effected.add(id);
    if (effected.size > 200) effected.delete(effected.values().next().value!);
    const t = TYPES_BY_ID.get(typeId);
    layer.burst(at[0]!, at[1]!, color, Math.max(4, (t?.defaultWidthM ?? 4) * 1.5), hashOf(id));
    stats.effects++; stats.effectAt = Date.now(); stats.effectId = id;
    pulses.set(id, performance.now());
  }

  /** The room's instance cannot hear the others (or can again): poll as if offline until its resync. Said once per change. */
  const setDegraded = (d: boolean) => {
    if (d === degraded) return;
    degraded = d;
    tools.setPollMs?.(d ? POLL.degraded : POLL.open);
    tell(d ? "degraded" : "live");
  };

  function onMessage(ev: MessageEvent): void {
    const text = typeof ev.data === "string" ? ev.data : "";
    stats.received++; stats.bytesReceived += text.length;
    lastHeard = performance.now();
    let m: Incoming;
    try { m = JSON.parse(text) as Incoming; } catch { return; }
    if (m.t === "ghost") { stats.ghostHeardAt = Date.now(); if (m.gone) layer.remove(m.who); else layer.upsert(m); }
    else if (m.t === "placed") { stats.eventAt = Date.now(); playEffect(m.id, [m.x, m.y], m.typeId, m.color); refreshSoon(); }
    else if (m.t === "changed") { stats.eventAt = Date.now(); refreshSoon(); }
    else if (m.t === "ping") setDegraded(m.degraded === true);
    else if (m.t === "resync") { setDegraded(false); refreshSoon(); } // the room heard nothing for a while: re-read once
  }

  // ── the socket: open, back off the poll; dropped, poll again and reconnect with a growing wait ──
  function connect(): void {
    if (closed || (!opts.open && typeof WebSocket === "undefined")) return;
    connectedName = nameNow();
    let ws: SocketLike;
    try {
      const url = opts.url ?? socketUrl(API_BASE, location.href, connectedName);
      ws = opts.open ? opts.open(url) : new WebSocket(url);
    } catch (e) { app.report(e, "The live channel"); return; }
    socket = ws;
    ws.onopen = () => {
      openedAt = lastHeard = performance.now();
      lastView = null; ticker.reset();
      sendView();
      tick();
      if (ticker.active && !tickTimer) tickTimer = setInterval(tick, TICK.ghostMs);
      degraded = false;
      tools.setPollMs?.(POLL.open);
      tell("live");
      refreshSoon(); // whatever happened while it was closed
    };
    ws.onmessage = onMessage;
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      degraded = false;
      layer.clear();
      tools.setPollMs?.(POLL.closed);
      tell("offline");
      if (closed) return;
      // a connection that lasted (Cloud Run ends them after 60 minutes) reconnects at once; a refused one waits longer each time
      attempt = openedAt && performance.now() - openedAt > 10_000 ? 0 : attempt + 1;
      openedAt = 0;
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, backoffMs(attempt));
    };
  }
  // a socket that has gone quiet (no ping in 45 s) is closed and reopened; a new name reconnects with it
  const watch = setInterval(() => {
    if (socket?.readyState === 1 && (performance.now() - lastHeard > TICK.silentMs || nameNow() !== connectedName)) socket.close();
  }, 5000);
  connect();

  return {
    stats, layer,
    close() {
      closed = true;
      offPlacing?.(); offFrame(); offSubs();
      for (const t of [tickTimer, refreshTimer]) if (t) clearInterval(t);
      for (const t of [viewTimer, reconnectTimer]) if (t) clearTimeout(t);
      clearInterval(watch);
      socket?.close();
      layer.dispose();
    },
  };
}
