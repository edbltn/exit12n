// Step 55: the hotspot layer. Re-runs 50-find-hotspots whenever submissions change (only
// the drawings someone is for: one whose last + was taken back is off the map, and out of this),
// paints the heat into the ground overlay (so it drapes onto the terrain and onto
// Google's tiles), labels the top three hotspots on the map (the drawings themselves stand
// there as objects, so there are no pins), lists them ranked in the rail while nothing
// is selected and no menu is open, and shows a summary of what everyone voted at the
// selected one. Hovering a drawing shows a small card of every proposal grouped with it
// (the finder's own grouping), so conflict and agreement read on the map. It listens to
// the app for the submissions, the selection, the menu and the hover, and announces the
// selected hotspot (step 60 listens for that).
import { Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { findHotspots, summarizeHotspot, type Hotspot, type HotspotResult, type HotspotSummary } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { TYPES_BY_ID, iconFor, nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { hasSupport, netVotes } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { heatBounds, heatToRGBA, rampCss } from "./10-paint-the-heat";

export interface HotspotView {
  update(subs: Submission[]): Promise<void>;
  select(id: string | null): void;
  result: HotspotResult | null;
  selected: { hotspot: Hotspot; summary: HotspotSummary } | null;
  /** Where step 60 renders the description for the selected hotspot (null when nothing is selected). */
  describeSlot(): HTMLElement | null;
  /** "support" ranks by the finder's fair score; "divisive" puts contested hotspots first. */
  setSort(sort: "support" | "divisive"): void;
  /** The ranked hotspots in the current sort. */
  ranked(): Hotspot[];
}

const TOP_K = 10;
/** Only the top three hotspots carry a label on the map. */
const LABELLED = 3;
const labelOf = (typeId: string) => TYPES_BY_ID.get(typeId)?.label ?? typeId.replace(/-/g, " ");
const leadOf = (h: Hotspot) => h.typeTally[0]?.typeId ?? "";

/** Contested: at least three people, and at least 30% of them against or on both sides. */
export function divisiveness(h: Hotspot): number {
  return h.people >= 3 ? (h.oppose + h.both) / h.people : 0;
}

export function showHotspots(app: App, ground: Ground): HotspotView {
  const { grid, overlay } = ground;
  const heatLayer = overlay.layer("heat", 2048); // the whole drawable area (easement + neighbourhood)
  const card = document.createElement("div");
  card.className = "plate card"; card.id = "hotspot-card";
  ground.rail.appendChild(card);

  let subs: Submission[] = [];
  let selectedId: string | null = null;
  let sort: "support" | "divisive" = "support";
  let pending: ReturnType<typeof setTimeout> | null = null;
  const pins = new Map<string, CSS2DObject>();
  const view: HotspotView = { update, select, result: null, selected: null, describeSlot: () => card.querySelector<HTMLElement>("#describe-slot"), setSort, ranked };

  const world = (x: number, y: number) => new Vector3(x, ground.surfaceHeightAt(x, y) + 0.5, -y);

  // every caller of a debounced update hears when the recompute that covers it is done
  let waiting: (() => void)[] = [];
  function update(next: Submission[]): Promise<void> {
    subs = next.filter(hasSupport);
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
  function setSort(s: "support" | "divisive") { sort = s; renderPins(); renderCard(); }

  function recompute() {
    const [w, s, e, n] = ground.region.bounds(); // hotspots anywhere people may draw
    const result = subs.length ? findHotspots(subs, { cellM: 2, bounds: { minX: w, minY: s, maxX: e, maxY: n } }) : null;
    view.result = result;
    paintHeat(result);
    if (selectedId && !result?.hotspots.some((h) => h.id === selectedId)) selectedId = null;
    renderPins();
    select(selectedId);
  }

  function paintHeat(result: HotspotResult | null) {
    const ctx = heatLayer.ctx;
    heatLayer.clear();
    if (result) {
      const { heat } = result;
      const src = document.createElement("canvas");
      src.width = heat.width; src.height = heat.height;
      const sctx = src.getContext("2d")!;
      const img = sctx.createImageData(heat.width, heat.height);
      img.data.set(heatToRGBA(heat));
      sctx.putImageData(img, 0, 0);
      const [hw, hs, he, hn] = heatBounds(heat);
      const [x0, y0] = heatLayer.toPx(hw, hn), [x1, y1] = heatLayer.toPx(he, hs);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, x0, y0, x1 - x0, y1 - y0);
      for (const h of ranked().slice(0, TOP_K)) paintShape(ctx, h, h.id === selectedId);
    }
    heatLayer.commit();
  }
  /** The averaged point or line of a top hotspot: a thin outline on the heat; the selected one solid with its footprint. */
  function paintShape(ctx: CanvasRenderingContext2D, h: Hotspot, on: boolean) {
    const px = heatLayer.pxPerM;
    const rep = h.representative;
    ctx.save();
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.setLineDash(on ? [] : [4, 4]);
    ctx.strokeStyle = on ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.7)";
    ctx.lineWidth = on ? 2.5 : 1.5;
    if (h.kind === "line") {
      heatLayer.trace(rep.coords);
      ctx.lineWidth = Math.max(ctx.lineWidth, rep.widthM * px); ctx.strokeStyle = on ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.3)"; ctx.stroke();
    } else {
      const [cx, cy] = heatLayer.toPx(rep.coords[0]![0], rep.coords[0]![1]);
      const r = Math.max(2, (rep.widthM / 2) * px);
      ctx.beginPath();
      if (rep.shape === "square") ctx.rect(cx - r, cy - r, 2 * r, 2 * r); else ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (on && h.footprint.length >= 3) {
      ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(224,162,58,0.95)";
      heatLayer.trace(h.footprint);
      ctx.closePath(); ctx.stroke();
    }
    ctx.restore();
  }

  // ── labels on the top three ────────────────────────────────────────────
  function renderPins() {
    for (const o of pins.values()) { ground.scene.remove(o); o.element.remove(); }
    pins.clear();
    for (const h of ranked().slice(0, LABELLED)) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "hotspot-label";
      el.style.setProperty("--heat-color", rampCss(h.kindNormalizedScore)); // the rank warmer the stronger
      const net = h.support - h.oppose;
      el.innerHTML = `<span class="rank">#${h.rank}</span> ${escapeHtml(labelOf(leadOf(h)))} <span class="net">${net >= 0 ? "+" : ""}${net}</span>`;
      el.title = `${h.people} ${h.people === 1 ? "person" : "people"}${divisiveness(h) >= 0.3 ? ", contested" : ""}`;
      el.addEventListener("pointerdown", (e) => e.stopPropagation());
      el.addEventListener("click", (e) => { e.stopPropagation(); select(h.id === selectedId ? null : h.id); });
      const obj = new CSS2DObject(el);
      obj.position.copy(world(h.center[0], h.center[1]));
      obj.position.y += 4;
      ground.scene.add(obj);
      pins.set(h.id, obj);
    }
    stylePins();
  }
  function stylePins() {
    for (const [id, o] of pins) { o.element.classList.toggle("is-selected", id === selectedId); o.element.classList.toggle("dim", !!selectedId && id !== selectedId); }
  }
  // Labels ride the surface: re-drape them when Google toggles (its mesh sits at other heights).
  app.on("layer", ({ layer }) => {
    if (layer !== "google") return;
    for (const [id, o] of pins) { const h = view.result?.hotspots.find((x) => x.id === id); if (h) { o.position.copy(world(h.center[0], h.center[1])); o.position.y += 4; } }
  });

  function select(id: string | null) {
    selectedId = id;
    const h = view.result?.hotspots.find((x) => x.id === id);
    view.selected = h ? { hotspot: h, summary: summarizeHotspot(h, subs, { labelOf }) } : null;
    paintHeat(view.result);
    stylePins();
    renderCard();
    app.selectHotspot(id);
  }

  // ── rail card: the hotspots, unless a drawing is selected or a menu is open (one card, one menu) ──
  const railFree = () => !app.state.selectedSubmissionId && !app.state.menu;
  app.on("submission-selected", () => { card.hidden = !railFree(); });
  app.on("menu", () => { card.hidden = !railFree(); });
  function renderCard() {
    card.hidden = !railFree();
    const res = view.result;
    const sel = view.selected;
    const rows = ranked().slice(0, TOP_K);
    const exportLinks = `<a class="link" href="${API_BASE}/export.geojson" download="exit12n-drawings.geojson" title="Every drawing with its votes, lon/lat, for QGIS">GeoJSON</a> <button class="link" id="export-hotspots" title="The ranked hotspots with their summaries">hotspots.json</button>`;
    renderKeepingFocus(card, `
      <div class="head">
        <div class="glyphbox"><span class="badge">◆</span></div>
        <div class="title"><div class="eyebrow">Hotspots${res ? ` · ${res.hotspots.length} from ${subs.length} drawings` : ""}</div>
          <div class="name">${sel ? `#${sel.hotspot.rank} ${escapeHtml(labelOf(leadOf(sel.hotspot)))}` : "Where the drawings agree"}</div></div>
        <div class="tools"><button id="sort-support" title="Rank by support" aria-label="Rank by support" aria-pressed="${sort === "support"}">▲</button><button id="sort-divisive" title="Contested first" aria-label="Contested first" aria-pressed="${sort === "divisive"}">⚡</button></div>
      </div>
      ${rows.length ? `<div class="rows">${rows.map((h) => rowHtml(h)).join("")}</div>` : `<div class="hint">Draw and vote; hotspots appear here, ranked so points and lines take turns.</div>`}
      ${sel ? summaryHtml(sel.hotspot, sel.summary) : ""}
      <div class="meta">Export: ${exportLinks}</div>`);
    card.querySelectorAll<HTMLElement>(".row[data-id]").forEach((r) => {
      const toggle = () => select(r.dataset.id === selectedId ? null : r.dataset.id ?? null);
      r.addEventListener("click", toggle);
      r.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });
    card.querySelector("#sort-support")!.addEventListener("click", () => setSort("support"));
    card.querySelector("#sort-divisive")!.addEventListener("click", () => setSort("divisive"));
    card.querySelector("#export-hotspots")?.addEventListener("click", () => {
      const data = ranked().map((h) => ({ ...summarizeHotspot(h, subs, { labelOf }), center: toLonLat(h.center), representative: h.representative.coords.map(toLonLat), footprint: h.footprint.map(([x, y]) => toLonLat([x, y, 0])), divisiveness: +divisiveness(h).toFixed(2), notes: notesOf(h) }));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
      a.download = "exit12n-hotspots.json"; a.click(); URL.revokeObjectURL(a.href);
    });
  }
  const toLonLat = ([x, y, z]: XYZ) => { const p = grid.local.toLatLon(x, y); return [+p.lon.toFixed(7), +p.lat.toFixed(7), +(z ?? 0).toFixed(2)]; };
  function notesOf(h: Hotspot): string[] {
    const ids = new Set(h.memberIds);
    return subs.filter((s) => ids.has(s.id) && s.note).map((s) => s.note!.trim()).filter(Boolean);
  }
  /** Text that must not break across lines ("4 people", "12 m"). */
  const nb = (text: string) => text.replace(/ /g, "&nbsp;");
  const people = (n: number) => nb(`${n} ${n === 1 ? "person" : "people"}`);
  function rowHtml(h: Hotspot): string {
    const div = divisiveness(h);
    return `<div class="row ${h.id === selectedId ? "on" : ""} ${h.rank <= 3 ? "top" : ""}" id="hotspot-row-${h.id}" data-id="${h.id}" tabindex="0" role="button" aria-pressed="${h.id === selectedId}">
      <span class="${h.kind === "point" ? "badge-square" : "badge-diamond"}"></span>
      <span class="name">${h.rank}. ${escapeHtml(labelOf(leadOf(h)))}${h.typeTally.length > 1 ? ` <span class="muted">+${h.typeTally.length - 1}</span>` : ""}</span>
      ${div >= 0.3 ? `<span class="n" title="${Math.round(div * 100)}% against or torn">⚡</span>` : ""}
      <span class="n">${people(h.people)}</span></div>`;
  }
  function summaryHtml(h: Hotspot, s: HotspotSummary): string {
    const shape = s.shape.kind === "line" ? `average line ${nb(`${s.shape.lengthM?.toFixed(0)} m`)} long, ${nb(`${s.shape.widthM.toFixed(1)} m`)} wide` : `average ${s.shape.shape ?? "point"} ${nb(`${s.shape.widthM.toFixed(1)} m`)} across`;
    const notes = notesOf(h);
    return `<div class="rows" style="margin-top:10px">
      <div class="eyebrow">${s.kind === "point" ? "Top proposal" : "Top route proposal"} · ${shape}</div>
      <div class="tallies"><span><b>${s.people}</b>&nbsp;${s.people === 1 ? "person" : "people"}</span> · <span style="color:var(--color-start)">${nb(`${s.support} for`)}</span> · <span style="color:var(--color-end)">${nb(`${s.oppose} against`)}</span>${s.both ? ` · <span>${nb(`${s.both} both ways`)}</span>` : ""} · <span>${nb(`${s.submissionsHere} of ${s.submissionsInArea}`)} drawings&nbsp;here</span>${divisiveness(h) >= 0.3 ? ` · <b>contested</b>` : ""}</div>
      ${s.types.map((t) => `<div class="row" style="cursor:default"><img src="${iconFor(t.typeId)}" width="16" height="16" alt=""><span class="name">${escapeHtml(labelOf(t.typeId))}</span><span class="n">${t.support}<span class="muted">&nbsp;for</span>${t.oppose ? ` ${t.oppose}<span class="muted">&nbsp;against</span>` : ""}</span></div>`).join("")}
      ${notes.length ? `<div class="notes"><div class="eyebrow">What people wrote</div>${notes.slice(0, 6).map((n) => `<div class="note">“${escapeHtml(n)}”</div>`).join("")}${notes.length > 6 ? `<div class="muted">+${notes.length - 6} more</div>` : ""}</div>` : ""}
      <div id="describe-slot"></div>
    </div>`;
  }

  // ── the hover card: every proposal the finder grouped with the drawing under the pointer ──
  const hoverCard = document.createElement("div");
  hoverCard.className = "plate hover-card"; hoverCard.id = "hover-card"; hoverCard.hidden = true;
  hoverCard.setAttribute("role", "status");
  document.body.appendChild(hoverCard);
  app.on("hover", (hover) => {
    const h = hover && view.result?.hotspots.find((x) => x.memberIds.includes(hover.id));
    if (!hover || !h) { hoverCard.hidden = true; return; }
    hoverCard.innerHTML = hoverHtml(h, hover.id);
    hoverCard.hidden = false;
    const w = hoverCard.offsetWidth, ht = hoverCard.offsetHeight;
    const left = hover.clientX + 18 + w > window.innerWidth - 10 ? hover.clientX - 18 - w : hover.clientX + 18;
    hoverCard.style.left = `${Math.max(10, left)}px`;
    hoverCard.style.top = `${Math.max(10, Math.min(window.innerHeight - ht - 30, hover.clientY + 14))}px`;
  });
  function hoverHtml(h: Hotspot, hoveredId: string): string {
    const byId = new Map(subs.map((s) => [s.id, s]));
    const members = h.memberIds.map((id) => byId.get(id)).filter((s): s is Submission => !!s)
      .sort((a, b) => (a.id === hoveredId ? -1 : b.id === hoveredId ? 1 : netVotes(b) - netVotes(a)));
    const peopleOn = (s: Submission) => new Set([s.authorId, ...s.votes.map((v) => v.voterId)]).size;
    const shown = members.slice(0, 8);
    return `<div class="eyebrow">${members.length === 1 ? "Only proposal here" : nb(`${members.length} proposals`) + " here"} · ${people(h.people)}${divisiveness(h) >= 0.3 ? " · contested" : ""}</div>
      ${shown.map((s) => { const net = netVotes(s); return `<div class="row ${s.id === hoveredId ? "on" : ""}"><span class="swatch" style="background:${s.color}"></span><span class="name">${escapeHtml(nameOf(s))}</span><span class="n">${peopleOn(s)}&nbsp;<span class="muted">${peopleOn(s) === 1 ? "person" : "people"}</span></span><span class="n net">${net > 0 ? "+" : ""}${net}</span></div>`; }).join("")}
      ${members.length > shown.length ? `<div class="muted">+${members.length - shown.length} more</div>` : ""}`;
  }

  renderCard();
  app.on("submissions", (next) => { void update([...next]); });
  return view;
}
