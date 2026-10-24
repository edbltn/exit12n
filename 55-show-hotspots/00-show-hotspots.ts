// Step 55: the hotspot layer. Re-runs 50-find-hotspots whenever submissions change (only
// the drawings someone is for: one whose last + was taken back is off the map, and out of this),
// each drawing tagged with its type's family (40-vote-on-proposals/12-group-the-types.ts).
// The heat is painted into the ground overlay (so it drapes onto the terrain) in the colour of the placed objects: each cell its dominant proposal's type colour,
// opacity growing with that proposal's votes. Every cluster the finder carves gets a thin
// outline in its family's hue and a label ("Add tree +5") at its top drawing, the only text
// the hotspots put on the map. In Select mode, hovering the ground lifts the cluster under
// the pointer and the rail lists every drawing allocated to it, grouped by type with their
// votes; a click keeps it selected until the next click. Hovering a drawing shows a small card
// of the proposals in its cluster. `pulseIn(id)` ramps a new drawing's heat in over 600 ms.
// It announces the selected hotspot to the app (step 60 listens for that).
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { GROUND_CLICK, GROUND_HOVER, type GroundPoint } from "@draw-proposals/00-draw-proposals";
import { findHotspots, hotspotAt, summarizeHotspot, type Hotspot, type HotspotResult, type HotspotSummary } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { TYPES_BY_ID, iconFor, nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { FAMILIES_BY_ID, familyColor, familyOf, typeColor } from "@vote-on-proposals/12-group-the-types";
import { hasSupport, netVotes } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { heatBounds, heatToRGBA } from "./10-paint-the-heat";
import { labelsFor } from "./20-label-the-clusters";

export interface HotspotView {
  update(subs: Submission[]): Promise<void>;
  select(id: string | null): void;
  result: HotspotResult | null;
  selected: { hotspot: Hotspot; summary: HotspotSummary } | null;
  /** Where step 60 renders the description for the selected hotspot (null when nothing is selected). */
  describeSlot(): HTMLElement | null;
  /** "support" ranks by the finder's consensus; "divisive" puts contested hotspots first. */
  setSort(sort: "support" | "divisive"): void;
  /** The ranked hotspots in the current sort. */
  ranked(): Hotspot[];
  /** The cluster lifted by the pointer (Select mode), if any. */
  hovered(): Hotspot | null;
  /** Ramp a drawing's heat in from nothing over 600 ms (the placement effect); one that has not arrived yet ramps from when it does. */
  pulseIn(id: string): void;
  /** What the last recompute cost (the finder, and the heat image), for the checks. */
  stats: { findMs: number; imageMs: number; recomputes: number };
}

const TOP_K = 10;
const PULSE_MS = 600, PULSE_STEP_MS = 100;
const labelOf = (typeId: string) => TYPES_BY_ID.get(typeId)?.label ?? typeId.replace(/-/g, " ");
const familyLabelOf = (familyId: string) => FAMILIES_BY_ID.get(familyId)?.label ?? familyId;
const summarize = (h: Hotspot) => summarizeHotspot(h, { labelOf, familyLabelOf });

/** Contested: at least three people, and at least 30% of them against or on both sides. */
export function divisiveness(h: Hotspot): number {
  return h.people >= 3 ? (h.oppose + h.both) / h.people : 0;
}

/** What the finder gets: each drawing with its type's family ("other" for an unresolved create-your-own). */
export function withFamilies(subs: readonly Submission[]): Submission[] {
  return subs.filter(hasSupport).map((s) => ({ ...s, familyId: familyOf(s.typeId).id }));
}

export function showHotspots(app: App, ground: Ground): HotspotView {
  const { grid, overlay } = ground;
  const heatLayer = overlay.layer("heat", 2048); // the whole drawable area (easement + neighbourhood)
  const labels = labelsFor(ground);
  const card = document.createElement("div");
  card.className = "plate card"; card.id = "hotspot-card";
  ground.rail.appendChild(card);

  let subs: (Submission & { familyId: string })[] = [];
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  let sort: "support" | "divisive" = "support";
  let pending: ReturnType<typeof setTimeout> | null = null;
  /** The heat image of the last recompute, kept so a hover repaints only the outlines. */
  let heatImage: HTMLCanvasElement | null = null;
  const labelled = new Set<string>();
  const view: HotspotView = { update, select, result: null, selected: null, describeSlot: () => card.querySelector<HTMLElement>("#describe-slot"), setSort, ranked, hovered, pulseIn,
    stats: { findMs: 0, imageMs: 0, recomputes: 0 } };

  // every caller of a debounced update hears when the recompute that covers it is done
  let waiting: (() => void)[] = [];
  function update(next: Submission[]): Promise<void> {
    subs = withFamilies(next) as typeof subs;
    if (pending) clearTimeout(pending);
    return new Promise((resolve) => {
      waiting.push(resolve);
      pending = setTimeout(() => { const done = waiting; waiting = []; recompute(); done.forEach((r) => r()); }, 150);
    });
  }
  function ranked(): Hotspot[] {
    const hs = view.result?.hotspots ?? [];
    if (sort === "support") return hs;
    return [...hs].sort((a, b) => divisiveness(b) - divisiveness(a) || b.people - a.people || a.rank - b.rank);
  }
  function hovered(): Hotspot | null { return view.result?.hotspots.find((h) => h.id === hoveredId) ?? null; }
  function setSort(s: "support" | "divisive") { sort = s; renderCard(); }

  // ── pulseIn: a new drawing's weight and votes ramp from 0 to 1 over PULSE_MS, a recompute a step ──
  /** Per drawing being ramped in: when it was asked for, and when its ramp began (null until the drawing is here). */
  const pulses = new Map<string, { asked: number; start: number | null }>();
  /** A drawing that has not arrived this long after its pulse was asked for is let go. */
  const PULSE_WAIT_MS = 5000;
  let pulseTimer: ReturnType<typeof setTimeout> | null = null;
  function pulseIn(id: string) {
    pulses.set(id, { asked: performance.now(), start: null });
    if (!pulseTimer) pulseStep();
  }
  function pulseStep() {
    pulseTimer = null;
    const now = performance.now();
    const here = new Set(subs.map((s) => s.id));
    for (const [id, p] of pulses) {
      if (p.start === null && here.has(id)) p.start = now;
      if ((p.start !== null && now - p.start >= PULSE_MS) || (p.start === null && now - p.asked >= PULSE_WAIT_MS)) pulses.delete(id);
    }
    const ramping = [...pulses.values()].some((p) => p.start !== null);
    if (ramping || pulses.size === 0) recompute(); // the last step paints everyone at full weight
    if (pulses.size) pulseTimer = setTimeout(pulseStep, PULSE_STEP_MS);
  }
  function fades(): Record<string, number> | undefined {
    if (!pulses.size) return undefined;
    const now = performance.now();
    const out: Record<string, number> = {};
    for (const [id, p] of pulses) out[id] = p.start === null ? 0 : Math.min(1, (now - p.start) / PULSE_MS);
    return out;
  }

  function recompute() {
    const [w, s, e, n] = ground.region.bounds(); // hotspots anywhere people may draw
    const fade = fades();
    const t0 = performance.now();
    const result = subs.length ? findHotspots(subs, { cellM: 2, bounds: { minX: w, minY: s, maxX: e, maxY: n }, ...(fade ? { fade } : {}) }) : null;
    const t1 = performance.now();
    view.result = result;
    heatImage = result ? imageOf(result) : null;
    view.stats = { findMs: Math.round(t1 - t0), imageMs: Math.round(performance.now() - t1), recomputes: view.stats.recomputes + 1 };
    if (selectedId && !result?.hotspots.some((h) => h.id === selectedId)) selectedId = null;
    if (hoveredId && !result?.hotspots.some((h) => h.id === hoveredId)) hoveredId = null;
    renderLabels();
    select(selectedId);
  }

  function imageOf(result: HotspotResult): HTMLCanvasElement {
    const { heat } = result;
    const src = document.createElement("canvas");
    src.width = heat.width; src.height = heat.height;
    const sctx = src.getContext("2d")!;
    const img = sctx.createImageData(heat.width, heat.height);
    img.data.set(heatToRGBA(heat, typeColor));
    sctx.putImageData(img, 0, 0);
    return src;
  }

  function paintHeat() {
    const ctx = heatLayer.ctx;
    heatLayer.clear();
    const result = view.result;
    if (result && heatImage) {
      const [hw, hs, he, hn] = heatBounds(result.heat);
      const [x0, y0] = heatLayer.toPx(hw, hn), [x1, y1] = heatLayer.toPx(he, hs);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.drawImage(heatImage, x0, y0, x1 - x0, y1 - y0);
      for (const h of result.hotspots) paintOutline(ctx, h, h.id === selectedId || h.id === hoveredId);
    }
    heatLayer.commit();
  }
  /** A cluster's outline: thin in its family's hue; lifted (3 px, a light fill) when hovered or selected. */
  function paintOutline(ctx: CanvasRenderingContext2D, h: Hotspot, on: boolean) {
    const colour = familyColor(h.familyId);
    ctx.save();
    ctx.lineJoin = "round";
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const ring of h.outline) {
      if (ring.length < 3) continue;
      const [x0, y0] = heatLayer.toPx(ring[0]![0], ring[0]![1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < ring.length; i++) { const [x, y] = heatLayer.toPx(ring[i]![0], ring[i]![1]); ctx.lineTo(x, y); }
      ctx.closePath();
    }
    if (on) { ctx.globalAlpha = 0.18; ctx.fillStyle = colour; ctx.fill("evenodd"); ctx.globalAlpha = 1; }
    ctx.lineWidth = on ? 3 : 1.5;
    ctx.strokeStyle = colour;
    ctx.stroke();
    ctx.restore();
  }

  // ── a label per cluster, at its top drawing ────────────────────────────
  function renderLabels() {
    const hs = view.result?.hotspots ?? [];
    const keep = new Set(hs.map((h) => h.id));
    for (const id of labelled) if (!keep.has(id)) { labels.remove(id); labelled.delete(id); }
    for (const h of hs) {
      labels.set(h.id, { text: `${labelOf(h.typeId)} ${h.topNet >= 0 ? "+" : ""}${h.topNet}`, x: h.center[0], y: h.center[1], colour: familyColor(h.familyId), sizeM: 3 });
      labelled.add(h.id);
    }
  }

  function select(id: string | null) {
    selectedId = id;
    const h = view.result?.hotspots.find((x) => x.id === id);
    view.selected = h ? { hotspot: h, summary: summarize(h) } : null;
    paintHeat();
    renderCard();
    app.selectHotspot(id);
  }

  // ── Select mode: the cluster under the pointer lifts (a drawing's footprint is its cluster's ground), a click keeps it ──
  ground.canvas.addEventListener(GROUND_HOVER, (ev) => {
    const p = (ev as CustomEvent<GroundPoint | null>).detail;
    const h = p && view.result ? hotspotAt(view.result, p.x, p.y) : null;
    if ((h?.id ?? null) === hoveredId) return;
    hoveredId = h?.id ?? null;
    ground.canvas.style.cursor = h ? "pointer" : "";
    paintHeat();
    renderCard();
  });
  ground.canvas.addEventListener(GROUND_CLICK, (ev) => {
    const p = (ev as CustomEvent<GroundPoint | null>).detail;
    const h = p && view.result ? hotspotAt(view.result, p.x, p.y) : null;
    select(h?.id ?? null);
  });

  // ── rail card: the hotspots, unless a drawing is selected or a menu is open (one card, one menu) ──
  const railFree = () => !app.state.selectedSubmissionId && !app.state.menu;
  app.on("submission-selected", () => { card.hidden = !railFree(); });
  app.on("menu", () => { card.hidden = !railFree(); });
  function renderCard() {
    card.hidden = !railFree();
    const res = view.result;
    const sel = view.selected;
    const lifted = hovered() ?? sel?.hotspot ?? null;
    const rows = ranked().slice(0, TOP_K);
    const exportLinks = `<a class="link" href="${API_BASE}/export.geojson" download="exit12n-drawings.geojson" title="Every drawing with its votes, lon/lat, for QGIS">GeoJSON</a> <button class="link" id="export-hotspots" title="The ranked hotspots with their summaries">hotspots.json</button>`;
    renderKeepingFocus(card, `
      <div class="head">
        <div class="glyphbox"><span class="badge">◆</span></div>
        <div class="title"><div class="eyebrow">Hotspots${res ? ` · ${res.hotspots.length} from ${subs.length} drawings` : ""}</div>
          <div class="name">${lifted ? `#${lifted.rank} ${escapeHtml(labelOf(lifted.typeId))}` : "Where the drawings agree"}</div></div>
        <div class="tools"><button id="sort-support" title="Rank by agreement" aria-label="Rank by agreement" aria-pressed="${sort === "support"}">▲</button><button id="sort-divisive" title="Contested first" aria-label="Contested first" aria-pressed="${sort === "divisive"}">⚡</button></div>
      </div>
      ${lifted ? clusterHtml(lifted, lifted.id === sel?.hotspot.id ? sel.summary : summarize(lifted), lifted.id === sel?.hotspot.id)
        : rows.length ? `<div class="rows">${rows.map((h) => rowHtml(h)).join("")}</div>` : `<div class="hint">Draw and vote; hotspots appear here. In Select, point at a cluster to see its votes.</div>`}
      <div class="meta">Export: ${exportLinks}</div>`);
    card.querySelectorAll<HTMLElement>(".row[data-id]").forEach((r) => {
      const toggle = () => select(r.dataset.id === selectedId ? null : r.dataset.id ?? null);
      r.addEventListener("click", toggle);
      r.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });
    card.querySelector("#sort-support")!.addEventListener("click", () => setSort("support"));
    card.querySelector("#sort-divisive")!.addEventListener("click", () => setSort("divisive"));
    card.querySelector("#back-to-list")?.addEventListener("click", () => { hoveredId = null; select(null); });
    card.querySelector("#export-hotspots")?.addEventListener("click", () => {
      const data = ranked().map((h) => ({ ...summarize(h), typeId: h.typeId, center: toLonLat(h.center), representative: h.representative.coords.map(toLonLat), outline: h.outline.map((ring) => ring.map(([x, y]) => toLonLat([x, y, 0]))), allocatedIds: h.allocatedIds, divisiveness: +divisiveness(h).toFixed(2), notes: notesOf(h) }));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
      a.download = "exit12n-hotspots.json"; a.click(); URL.revokeObjectURL(a.href);
    });
  }
  const toLonLat = ([x, y, z]: XYZ) => { const p = grid.local.toLatLon(x, y); return [+p.lon.toFixed(7), +p.lat.toFixed(7), +(z ?? 0).toFixed(2)]; };
  function notesOf(h: Hotspot): string[] {
    const ids = new Set(h.allocatedIds);
    return subs.filter((s) => ids.has(s.id) && s.note).map((s) => s.note!.trim()).filter(Boolean);
  }
  /** Text that must not break across lines ("4 people", "12 m"). */
  const nb = (text: string) => text.replace(/ /g, "&nbsp;");
  const people = (n: number) => nb(`${n} ${n === 1 ? "person" : "people"}`);
  const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
  function rowHtml(h: Hotspot): string {
    const div = divisiveness(h);
    return `<div class="row ${h.id === selectedId ? "on" : ""} ${h.rank <= 3 ? "top" : ""}" id="hotspot-row-${h.id}" data-id="${h.id}" tabindex="0" role="button" aria-pressed="${h.id === selectedId}">
      <span class="swatch" style="background:${familyColor(h.familyId)}"></span>
      <span class="name">${h.rank}. ${escapeHtml(labelOf(h.typeId))} <span class="muted">${signed(h.topNet)}</span>${h.allocatedIds.length > h.memberIds.length ? ` <span class="muted">+${h.allocatedIds.length - h.memberIds.length}</span>` : ""}</span>
      ${div >= 0.3 ? `<span class="n" title="${Math.round(div * 100)}% against or torn">⚡</span>` : ""}
      <span class="n">${people(h.people)}</span></div>`;
  }
  /** A lifted cluster: its family and tallies, every drawing allocated to it grouped by type with its votes, the notes, and (selected) the description. */
  function clusterHtml(h: Hotspot, s: HotspotSummary, isSelected: boolean): string {
    const byId = new Map(subs.map((x) => [x.id, x]));
    const groups = s.types.map((t) => ({ t, drawings: h.allocatedIds.map((id) => byId.get(id)).filter((x): x is (typeof subs)[number] => !!x && x.typeId === t.typeId).sort((a, b) => netVotes(b) - netVotes(a)) }));
    const notes = notesOf(h);
    return `<div class="rows" style="margin-top:10px">
      <div class="eyebrow">${escapeHtml(s.family)} · ${nb(`${s.submissionsHere} of ${s.submissionsInArea}`)} drawings ${s.kind === "point" ? "placed" : "drawn"}&nbsp;here${isSelected ? "" : " · click to keep"}</div>
      <div class="tallies"><span><b>${s.people}</b>&nbsp;${s.people === 1 ? "person" : "people"}</span> · <span style="color:var(--color-start)">${nb(`${s.support} for`)}</span> · <span style="color:var(--color-end)">${nb(`${s.oppose} against`)}</span>${s.both ? ` · <span>${nb(`${s.both} both ways`)}</span>` : ""}${divisiveness(h) >= 0.3 ? ` · <b>contested</b>` : ""}</div>
      ${groups.map(({ t, drawings }) => `<div class="row" style="cursor:default"><img src="${iconFor(t.typeId)}" width="16" height="16" alt=""><span class="name">${escapeHtml(labelOf(t.typeId))}</span><span class="n">${t.support}<span class="muted">&nbsp;for</span>${t.oppose ? ` ${t.oppose}<span class="muted">&nbsp;against</span>` : ""}</span></div>
        ${drawings.map((d) => `<div class="row sub" style="cursor:default;padding-left:24px"><span class="swatch" style="background:${typeColor(d.typeId)}"></span><span class="name">${escapeHtml(nameOf(d))}</span><span class="n net">${signed(netVotes(d))}</span></div>`).join("")}`).join("")}
      ${notes.length ? `<div class="notes"><div class="eyebrow">What people wrote</div>${notes.slice(0, 6).map((n) => `<div class="note">“${escapeHtml(n)}”</div>`).join("")}${notes.length > 6 ? `<div class="muted">+${notes.length - 6} more</div>` : ""}</div>` : ""}
      ${isSelected ? `<div id="describe-slot"></div><button class="link" id="back-to-list">All hotspots</button>` : ""}
    </div>`;
  }

  // ── the hover card: the proposals in the cluster of the drawing under the pointer ──
  const hoverCard = document.createElement("div");
  hoverCard.className = "plate hover-card"; hoverCard.id = "hover-card"; hoverCard.hidden = true;
  hoverCard.setAttribute("role", "status");
  document.body.appendChild(hoverCard);
  app.on("hover", (hover) => {
    const hs = view.result?.hotspots ?? [];
    const h = hover && (hs.find((x) => x.memberIds.includes(hover.id)) ?? hs.find((x) => x.allocatedIds.includes(hover.id)));
    if (!hover || !h) { hoverCard.hidden = true; return; }
    hoverCard.innerHTML = hoverHtml(h, hover.id);
    hoverCard.hidden = false;
    const w = hoverCard.offsetWidth, ht = hoverCard.offsetHeight;
    const left = hover.clientX + 18 + w > window.innerWidth - 10 ? hover.clientX - 18 - w : hover.clientX + 18;
    hoverCard.style.left = `${Math.max(10, left)}px`;
    hoverCard.style.top = `${Math.max(10, Math.min(window.innerHeight - ht - 30, hover.clientY + 14))}px`;
  });
  function hoverHtml(h: Hotspot, hoveredDrawing: string): string {
    const byId = new Map(subs.map((s) => [s.id, s]));
    const members = h.allocatedIds.map((id) => byId.get(id)).filter((s): s is (typeof subs)[number] => !!s)
      .sort((a, b) => (a.id === hoveredDrawing ? -1 : b.id === hoveredDrawing ? 1 : netVotes(b) - netVotes(a)));
    const peopleOn = (s: Submission) => new Set([s.authorId, ...s.votes.map((v) => v.voterId)]).size;
    const shown = members.slice(0, 8);
    return `<div class="eyebrow">${escapeHtml(familyLabelOf(h.familyId))} · ${members.length === 1 ? "only proposal here" : nb(`${members.length} proposals`) + " here"} · ${people(h.people)}${divisiveness(h) >= 0.3 ? " · contested" : ""}</div>
      ${shown.map((s) => { const net = netVotes(s); return `<div class="row ${s.id === hoveredDrawing ? "on" : ""}"><span class="swatch" style="background:${typeColor(s.typeId)}"></span><span class="name">${escapeHtml(nameOf(s))}</span><span class="n">${peopleOn(s)}&nbsp;<span class="muted">${peopleOn(s) === 1 ? "person" : "people"}</span></span><span class="n net">${signed(net)}</span></div>`; }).join("")}
      ${members.length > shown.length ? `<div class="muted">+${members.length - shown.length} more</div>` : ""}`;
  }

  renderCard();
  app.on("submissions", (next) => { void update([...next]); });
  return view;
}
