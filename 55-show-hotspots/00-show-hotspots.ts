// Step 55: the hotspot layer. Re-runs 50-find-hotspots whenever submissions change (only
// the drawings someone is for: one whose last + was taken back is off the map, and out of this),
// each drawing tagged with its type's family (40-vote-on-proposals/12-group-the-types.ts).
// The heat is painted into the ground overlay (so it drapes onto the terrain) in the colour of the placed objects: each cell its dominant proposal's type colour,
// opacity growing with that proposal's votes. Every cluster the finder carves gets a thin
// outline in its family's hue and a label ("Add tree +5") at its top drawing, the only text
// the hotspots put on the map; the outlines are vector lines draped on the ground, and the heat is
// feathered and mipmapped, so neither steps nor shimmers. The toolbar's Mine and Others' switches (30-filter-by-the-view's
// pair) choose whose drawings show: Mine my drawings and votes, Others' others' where they agree, both on others' as
// Others' and mine in full; the drawing step reads each drawing's opacity here. The hotspots are everyone's, mine
// included, whatever the switches, and show only while Others' is on. In Select mode, hovering the ground lifts the cluster under
// the pointer and the rail lists every drawing allocated to it, grouped by type with their
// votes; a click keeps it selected until the next click. Hovering a drawing shows a small card
// of the proposals in its cluster. A leaderboard row opens its top proposal and flies there; closing
// it brings the list back; the list is a window (70's windows): the toolbar's Hotspots button or its ▁ minimises it
// (kept between visits), a drawing's card minimises it while open, and the menus leave it be. `pulseIn(id)` fades a new drawing's heat in over 600 ms.
// It holds those switches (a placement of mine that lands while Mine is off turns Mine back on, and says so) and fills
// the View window: the Proposals list (every drawing on the map by net votes, each with an eye that hides it for this
// viewer through the drawing step's `viewerHidden`, which also keeps it out of the finder's input here; ids no longer in
// the store are forgotten once its list is in) and the colour key (20-show-the-ground/74-key-the-colours).
// The finder and the heat image run in a Web Worker (05-find-in-a-worker), so a placement costs the main
// thread one image upload, not a tenth of a second of finding; the fade is the painter's (the heat before
// and after, blended), not a recompute per step; one heat canvas is reused. It announces the selected
// hotspot to the app (step 60 listens for that).
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { PHONE, escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { familiesInUse, familyKey } from "@show-the-ground/74-key-the-colours";
import { doRow, proposalRow, sectionHtml, valueRow } from "@show-the-ground/78-build-a-pane";
import { GROUND_CLICK, GROUND_HOVER, type GroundPoint } from "@draw-proposals/00-draw-proposals";
import { rankSelectProposals } from "@draw-proposals/84-list-the-top-proposals";
import { rowPin } from "@draw-proposals/56-design-the-pins";
import { fadeTheWider, hotspotAt, summarizeHotspot, type Hotspot, type HotspotOptions as FinderOptions, type HotspotResult, type HotspotSummary } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { TYPES_BY_ID, iconFor, nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { FAMILIES_BY_ID, familyColor, familyOf, typeColor } from "@vote-on-proposals/12-group-the-types";
import { changeOf, hasSupport, netVotes } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { LinearMipmapLinearFilter } from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { HotspotFinder, answer, type Found } from "./05-find-in-a-worker";
import { fadeIn, heatBounds } from "./10-paint-the-heat";
import { labelsFor } from "./20-label-the-clusters";
import { BOTH_ON, filterThePair, keptPair, opacityOfLook, rememberPair, type Look, type Me, type ViewFilter, type ViewMode, type ViewPair } from "./30-filter-by-the-view";
import type { ViewerHidden } from "@draw-proposals/40-keep-the-drawing-state";
import type { Submission as Drawing } from "@vote-on-proposals/20-describe-a-submission";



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
  /** The other drawings in the cluster that holds `id` (members and allocated), by net votes; [] outside any cluster. */
  othersHere(id: string): { id: string; name: string; net: number; color: string }[];
  /** Fade a drawing's heat in from nothing over 600 ms (the placement effect); one that has not arrived yet fades in when it does. */
  pulseIn(id: string): void;
  /** What the last recompute cost (the finder and the heat image, in the worker unless `worker` is false; `mainMs` what
   *  the main thread spent taking it in), how many there have been, and how many fade steps painted, for the checks. */
  stats: { findMs: number; imageMs: number; recomputes: number; mainMs: number; worker: boolean; fadeSteps: number };
  /** The toolbar's switches: Mine (my drawings and votes) and Others' (everyone else's, where they agree). */
  pair(): ViewPair;
  setPair(pair: ViewPair): void;
  /** The old single choice, for the checks: "mine" is only Mine on, "others" both on. */
  mode(): ViewMode;
  setMode(mode: ViewMode): void;
  /** How the drawing step shows a drawing in the current view. */
  lookOf(s: Pick<Submission, "id" | "authorId" | "votes">): Look;
  /** How strongly the drawing step paints a drawing, in [0, 1]: its look in this view (0 hidden, faint), times its
   *  width fade (a wider drawing over a narrower one of its type paints fainter, as in the heat). */
  opacityOf(s: Pick<Submission, "id" | "authorId" | "votes">): number;
  /** Told whenever the looks may have changed (a new view, new drawings or votes). */
  onLooks(listener: () => void): void;
  /** The Hotspots window is minimised (its toolbar button unpressed); `setFolded` minimises or maximises it and keeps it. */
  folded(): boolean;
  setFolded(on: boolean): void;
}

export interface HotspotOptions {
  /** Drawing step's phase-filtered source; absent in areas without the top map. */
  phaseRows?: () => Submission[];
  /** The proposals this visitor's turn lets them see (R3), chosen for the top map or not; absent: every one. The list
   *  of every proposal holds these alone: a newcomer at turn 0 is shown nothing of anyone else's, there as on the map. */
  eligibleRows?: () => Submission[];
  /** Who I am, for the Mine view (without it nothing counts as mine). */
  me?: Me;
  /** Select a drawing the way a click on it does (opens its panel): a leaderboard row selects its cluster's top proposal. */
  selectDrawing?: (id: string | null) => void;
  /** The drawings this viewer hid (the drawing step's set): out of the heat here, greyed in the Proposals list. */
  hidden?: ViewerHidden;
  /** My drawings hidden for want of a + (the drawing step's), listed with the others so they can be shown again
   *  (the rail's "Yours, hidden · Show again" line is gone; Eric, 2026-11-04). */
  hiddenOfMine?: () => Submission[];
  showAgain?: (id: string) => Promise<unknown>;
  /** Put a press of the Mine or Others' switch in the drawing step's history (undo-redo, 2026-11-03): its words, undo and redo. */
  remember?: (label: string, undo: () => void, redo: () => void) => void;
}

/** A placement of mine that has just landed: the first drawing of mine in `next` with a + that `seen` did not hold (a
 *  removal, made by a vote on a thing that is there, is not a placement). */
export function landedOfMine(seen: ReadonlySet<string>, next: readonly Submission[], authorId: string): Submission | null {
  return next.find((s) => !seen.has(s.id) && s.authorId === authorId && hasSupport(s) && changeOf(s.typeId)?.action !== "remove") ?? null;
}

/** The Proposals list's order: net votes, most first; ties newest first. */
export function byVotes<T extends Pick<Drawing, "votes" | "createdAt">>(subs: readonly T[]): T[] {
  const net = (s: T) => s.votes.reduce((n, v) => n + v.dir, 0);
  return [...subs].sort((a, b) => net(b) - net(a) || b.createdAt - a.createdAt);
}

/** The eye: open (shown) or struck through (hidden for you), 16 px, in the text's colour. */
const EYE = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/></svg>`;
const EYE_SHUT = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".5"/><path d="M2 14 14 2" stroke="currentColor" stroke-width="1.3"/></svg>`;

/** A row of the Proposals list: its swatch, name, author and net votes (a button that selects it and flies there), and
 *  the eye that hides it for this viewer; a hidden one stays, greyed. Text is escaped here; both buttons have ids, so a
 *  re-render keeps the keyboard's focus on them. */
export function proposalRowHtml(o: { id: string; name: string; author: string; net: number; color: string; hidden: boolean; on: boolean }): string {
  const name = escapeHtml(o.name), net = `${o.net > 0 ? "+" : ""}${o.net}`;
  return `<div class="row proposal${o.hidden ? " hidden" : ""}${o.on ? " on" : ""}" id="proposal-row-${escapeHtml(o.id)}" data-id="${escapeHtml(o.id)}">`
    + `<button type="button" class="open" title="Select it and fly there" id="proposal-open-${escapeHtml(o.id)}"><span class="swatch" style="background:${escapeHtml(o.color)}"></span><span class="name">${name}</span><span class="by">${escapeHtml(o.author)}</span><span class="n net">${net}</span></button>`
    + `<button type="button" class="icon eye" aria-pressed="${o.hidden}" aria-label="${o.hidden ? "Show" : "Hide"} ${name} for you" title="${o.hidden ? "Hidden for you: show it again" : "Hide it for you"}" id="proposal-eye-${escapeHtml(o.id)}">${o.hidden ? EYE_SHUT : EYE}</button></div>`;
}
/** The list's head: how many, how many hidden, and Show all while any is. */
export function proposalsHeadHtml(count: number, hidden: number): string {
  return `<div class="proposals-head"><span class="muted">${count} on the map${hidden ? ` · ${hidden} hidden` : ""}</span>${hidden ? `<button type="button" class="textbtn" id="show-all-proposals">Show all</button>` : ""}</div>`;
}

/** The same list in the panes' one system (Eric, 2026-11-21: "the proposal list out of the menu and into the view that
 *  owns it"): one section of Top proposals, "All proposals" with their number, each a proposal row (its swatch, its
 *  name, by whom, its count) whose one small button is the eye that hides it for this viewer; a hidden one stays,
 *  dimmed; while any is hidden one more row brings them back. With nothing to list the section is not drawn. */
export function proposalsPaneHtml(rows: readonly { id: string; name: string; author: string; net: number; color: string; hidden: boolean; on: boolean; typeId?: string }[]): string {
  if (!rows.length) return "";
  const hidden = rows.filter((r) => r.hidden).length;
  return sectionHtml({ label: `All proposals · ${rows.length}`, id: "all-proposals", rows: [
    ...rows.map((o) => proposalRow({ id: `proposal-open-${o.id}`, cls: `proposal-open${o.hidden ? " hidden-for-me" : ""}`, attrs: `data-id="${escapeHtml(o.id)}" title="Select it and fly there"`,
      color: o.color, pinHtml: o.typeId ? rowPin(o.typeId) : undefined, name: o.name, by: o.author, count: `${o.net > 0 ? "+" : o.net < 0 ? "−" : ""}${Math.abs(o.net)}`, current: o.on,
      actionHtml: `<button type="button" class="icon-btn eye" id="proposal-eye-${escapeHtml(o.id)}" data-id="${escapeHtml(o.id)}" aria-pressed="${o.hidden}" aria-label="${o.hidden ? "Show" : "Hide"} ${escapeHtml(o.name)} for you" title="${o.hidden ? "Hidden for you: show it again" : "Hide it for you"}">${o.hidden ? EYE_SHUT : EYE}</button>` })),
    hidden ? doRow({ id: "show-all-proposals", label: `Show the ${hidden} hidden` }) : "",
  ] });
}

/** Where the Hotspots window's minimised state is kept between visits ("1" minimised; the key of the fold it replaced). */
export const FOLD_KEY = "exit12n.hotspots.folded";

const TOP_K = 10;
/** Said while both switches are off. */
const NOTHING_SHOWN = "Nothing shown: turn Mine or Others' on";
const PULSE_MS = 600, PULSE_STEP_MS = 100;
const labelOf = (typeId: string) => TYPES_BY_ID.get(typeId)?.label ?? typeId.replace(/-/g, " ");
const familyLabelOf = (familyId: string) => FAMILIES_BY_ID.get(familyId)?.label ?? familyId;
const summarize = (h: Hotspot) => summarizeHotspot(h, { labelOf, familyLabelOf });

/** The hotspot card's head, on the selection card's system: a 28 px glyph, the eyebrow over the title, its tools as
 *  28 px icon buttons (sort by agreement, contested first; 70's windows add the ▁ after them). `name` is markup, already
 *  escaped. */
export function hotspotHeadHtml(o: { eyebrow: string; name: string; sort: "support" | "divisive" }): string {
  return `<div class="head"><div class="glyphbox"><span class="badge">◆</span></div>`
    + `<div class="title"><div class="eyebrow">${o.eyebrow}</div><div class="name">${o.name}</div></div>`
    + `<div class="tools"><button type="button" class="icon" id="sort-support" title="Rank by agreement" aria-label="Rank by agreement" aria-pressed="${o.sort === "support"}">▲</button>`
    + `<button type="button" class="icon" id="sort-divisive" title="Contested first" aria-label="Contested first" aria-pressed="${o.sort === "divisive"}">⚡</button></div></div>`;
}
/** The card's foot on the grid: the label Export and two 32 px buttons (every drawing as GeoJSON, the ranked hotspots). */
export function hotspotFootHtml(apiBase: string): string {
  return `<div class="field export"><span class="label">Export</span><div class="control">`
    + `<a class="textbtn" href="${apiBase}/export.geojson" download="exit12n-drawings.geojson" title="Every drawing with its votes, lon/lat, for QGIS">GeoJSON</a>`
    + `<button type="button" class="textbtn" id="export-hotspots" title="The ranked hotspots with their summaries">hotspots.json</button></div></div>`;
}
/** One place of the Hotspots view, as its row needs it. */
export interface HotspotRow { id: string; rank: number; label: string; color: string; net: number; extra: number; people: number; contested: boolean; on: boolean; typeId?: string }
/** The Hotspots view in the panes' one system (Eric, 2026-11-21): no head of its own (the window's header says
 *  "Hotspots"). One quiet line of what the list is; one section, the choice of how it is ranked (Agreement or Contested)
 *  and then each place as a proposal row (its rank, its family's swatch, what it is, its net and what else was counted
 *  into it, how many people, and "contested" as a word); the slot the description is written into under the place it
 *  is for; then "Download", the two exports as rows. With no place yet, what to do instead of the rows. */
export function hotspotsPaneHtml(o: { hotspots: number; proposals: number; sort: "support" | "divisive"; rows: readonly HotspotRow[]; emptyWords: string | null; apiBase: string; describeFor: string | null }): string {
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const choice = valueRow({ key: "Rank by", valueHtml: `<span class="pane-choice" role="group" aria-label="Rank by">`
    + `<button type="button" class="btn" id="sort-support" aria-pressed="${o.sort === "support"}" title="The places most people agree on first">Agreement</button>`
    + `<button type="button" class="btn" id="sort-divisive" aria-pressed="${o.sort === "divisive"}" title="The places people are most divided on first">Contested</button></span>` });
  const rows = o.rows.map((h) => proposalRow({ id: `hotspot-row-${h.id}`, cls: "hotspot-row", attrs: `data-id="${escapeHtml(h.id)}" aria-pressed="${h.on}"`, rank: h.rank, color: h.color, pinHtml: h.typeId ? rowPin(h.typeId) : undefined, name: h.label,
    detail: `${h.net > 0 ? "+" : ""}${h.net}${h.extra > 0 ? `, ${h.extra} more` : ""}`, count: people(h.people), current: h.on,
    markHtml: h.contested ? `<span class="mark" title="Many are against it, or torn">contested</span>` : "" })
    .replace(/&amp;nbsp;| /g, "&nbsp;") + (o.describeFor === h.id ? `<div class="pane-part" id="describe-slot"></div>` : ""));
  return `<p class="pane-hint" id="hotspots-about">Where the proposals agree: ${o.hotspots} ${o.hotspots === 1 ? "place" : "places"} from ${o.proposals} ${o.proposals === 1 ? "proposal" : "proposals"}</p>`
    + sectionHtml({ id: "hotspot-rows", rows: [o.rows.length ? choice : "", ...rows], hint: o.rows.length ? null : o.emptyWords, hintId: "hotspots-empty" })
    + sectionHtml({ label: "Download", id: "hotspot-downloads", rows: [
      doRow({ id: "export-geojson", label: "Every proposal (GeoJSON)", hint: "With its votes, lon/lat, for QGIS", href: `${o.apiBase}/export.geojson`, download: "exit12n-drawings.geojson" }),
      doRow({ id: "export-hotspots", label: "The hotspots (JSON)", hint: "The ranked places with their summaries" }),
    ] });
}

/** A lifted cluster's tallies in body text: the people (the net's weight), for, against, both ways, contested; the − and
 *  + colours stay on the Cast buttons. */
export function clusterTalliesHtml(s: Pick<HotspotSummary, "people" | "support" | "oppose" | "both">, contested: boolean): string {
  const nb = (t: string) => t.replace(/ /g, "&nbsp;");
  return `<div class="tallies"><span class="net">${s.people}</span>&nbsp;${s.people === 1 ? "person" : "people"} · ${nb(`${s.support} for`)} · ${nb(`${s.oppose} against`)}${s.both ? ` · ${nb(`${s.both} both ways`)}` : ""}${contested ? " · contested" : ""}</div>`;
}

/** Contested: at least three people, and at least 30% of them against or on both sides. */
export function divisiveness(h: Hotspot): number {
  return h.people >= 3 ? (h.oppose + h.both) / h.people : 0;
}

/** What the finder gets: each drawing with its type's family ("other" for an unresolved create-your-own), and a
 *  removal marked as one (the finder weighs it by its remove lead and drops it while keep leads or ties). A removal
 *  with no + (one made by a keep) is dropped here already: with no remove vote it cannot lead. */
export function withFamilies(subs: readonly Submission[]): (Submission & { familyId: string; removal?: true })[] {
  return subs.filter(hasSupport).map((s) => ({ ...s, familyId: familyOf(s.typeId).id, ...(changeOf(s.typeId)?.action === "remove" ? { removal: true as const } : {}) }));
}

/** Chaikin's corner cutting on a closed ring, `passes` times: the marching-squares outline loses its grid steps. */
export function smoothRing(ring: readonly (readonly [number, number])[], passes: number): [number, number][] {
  let pts = ring.map(([x, y]) => [x, y] as [number, number]);
  for (let p = 0; p < passes && pts.length >= 3; p++) {
    const next: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i]!, [bx, by] = pts[(i + 1) % pts.length]!;
      next.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    pts = next;
  }
  return pts;
}

export function showHotspots(app: App, ground: Ground, opts: HotspotOptions = {}): HotspotView {
  const { grid, overlay } = ground;
  const heatLayer = overlay.layer("heat", 2048); // the whole drawable area (easement + neighbourhood)
  // About half a metre a texel over the whole area: mipmaps and anisotropy keep it from shimmering where it is seen
  // small or at a slant (the GPU rebuilds the levels on each upload; the layer re-uploads only on a repaint).
  heatLayer.texture.generateMipmaps = true;
  heatLayer.texture.minFilter = LinearMipmapLinearFilter;
  heatLayer.texture.anisotropy = 8; // three clamps it to what the GPU allows
  heatLayer.texture.needsUpdate = true;
  const labels = labelsFor(ground);
  const card = document.createElement("div");
  card.className = "plate card"; card.id = "hotspot-card";
  ground.rail.appendChild(card);
  // the Hotspots window: below the drawing's card in the stack, minimised as it was left last visit
  const windows = ground.controls.windows;
  const keptMinimized = (() => { try { return localStorage.getItem(FOLD_KEY) === "1"; } catch { return false; } })();
  const keepMinimized = (on: boolean) => { try { localStorage.setItem(FOLD_KEY, on ? "1" : "0"); } catch { /* a private window */ } };
  // a phone opens on the map: the window waits, minimised, for the More window's Hotspots row (mobile-minimal, 11/10)
  const phone = window.matchMedia(PHONE).matches;
  windows.register("hotspots", "Hotspots", card, { maximized: !keptMinimized && !phone, order: 2 });
  // (where the chrome keeps the one panel the words are the panes': proposals, not drawings, and a download is called one)
  const inPanel = !!ground.controls.panel;
  ground.controls.addMoreRow("more-hotspots", inPanel ? "Hotspots: where the proposals agree" : "Hotspots: where the drawings agree", () => { keepMinimized(false); windows.maximize("hotspots"); }, 1, "go");
  const exportRow = ground.controls.addMoreRow("more-export", inPanel ? "Download every proposal: GeoJSON, with its votes" : "Export every drawing (GeoJSON)", () => {
    const a = document.createElement("a");
    a.href = `${API_BASE}/export.geojson`; a.download = "exit12n-drawings.geojson"; a.click();
  }, 6);
  exportRow.title = "Every drawing with its votes, lon/lat, for QGIS";
  // the person's own toggles are kept; the card's minimising it while open is not
  windows.on((c) => { if (c.id === "hotspots" && c.byUser) keepMinimized(!c.maximized); });

  let subs: (Submission & { familyId: string })[] = [];
  /** Every drawing on the map (the finder's input before the view filters it) and the finder's result over all of them. */
  let allSubs: (Submission & { familyId: string })[] = [];
  let allResult: HotspotResult | null = null, allStale = true;
  /** 50-find-hotspots' width fade over every drawing on the map, for the drawing step's paint. */
  let widthFade = new Map<string, number>();
  let pair: ViewPair = keptPair();
  let filter: ViewFilter = filterThePair(pair, [], opts.me ?? null, null);
  /** Whether the hidden ids were pruned against the store's list; the ids of the last list (null before the first). */
  let pruned = false, seenIds: Set<string> | null = null;
  /** Every drawing on the map, the hidden ones too (the Proposals list's rows). */
  let listed: (Submission & { familyId: string })[] = [];
  const lookListeners: (() => void)[] = [];
  /** A leaderboard row was clicked: when the drawing's panel closes, the list comes back with this row on. */
  let fromList: { id: string; scroll: number; open: boolean } | null = null, closing = false;
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  let sort: "support" | "divisive" = "support";
  let pending: ReturnType<typeof setTimeout> | null = null;
  /** The status line's text now (to clear "Nothing shown" only while it is what shows). */
  let statusText = "";
  app.on("status", (st) => { statusText = st.text; });
  /** The heat image of the last recompute (one canvas, reused), and the heat before a placement while it fades. */
  const heatImage = document.createElement("canvas"), fromImage = document.createElement("canvas");
  // their contexts once, on the CPU (they are written with putImageData and only drawn into the heat layer)
  const heatCtx = heatImage.getContext("2d", { willReadFrequently: true })!, fromCtx = fromImage.getContext("2d", { willReadFrequently: true })!;
  const ctxOf = (c: HTMLCanvasElement) => (c === heatImage ? heatCtx : fromCtx);
  let heatShown = false;
  const labelled = new Set<string>();
  const view: HotspotView = { update, select, result: null, selected: null, describeSlot: () => card.querySelector<HTMLElement>("#describe-slot"), setSort, ranked, hovered, pulseIn, othersHere,
    stats: { findMs: 0, imageMs: 0, recomputes: 0, mainMs: 0, worker: true, fadeSteps: 0 },
    pair: () => ({ ...pair }),
    setPair(p) {
      if (p.mine === pair.mine && p.others === pair.others) return;
      const wasNone = !pair.mine && !pair.others;
      pair = { mine: p.mine, others: p.others }; rememberPair(pair); setSwitches(pair);
      if (!pair.mine && !pair.others) app.status(NOTHING_SHOWN, "info");
      else if (wasNone && statusText === NOTHING_SHOWN) app.clearStatus();
      void recompute();
    },
    mode: () => (pair.mine && !pair.others ? "mine" : "others"),
    setMode(m) { view.setPair(m === "mine" ? { mine: true, others: false } : BOTH_ON); },
    lookOf: (s) => (s.id === app.state.selectedSubmissionId ? "full" : filter.lookOf(s)),
    opacityOf: (s) => (s.id === app.state.selectedSubmissionId ? 1 : opacityOfLook(filter.lookOf(s)) * (widthFade.get(s.id) ?? 1)),
    onLooks: (l) => { lookListeners.push(l); },
    folded: () => !windows.isMaximized("hotspots"),
    setFolded(on) { keepMinimized(on); if (on) windows.minimize("hotspots"); else windows.maximize("hotspots"); } };
  // The toolbar's switches (mirrored at the View window's head): my drawings and votes, others' where they agree.
  // each press is one entry in this viewer's history (Undo puts the pair back)
  const setSwitches = ground.controls.addViewSwitches(pair, (p) => {
    const was = view.pair();
    view.setPair(p);
    const label = p.mine !== was.mine ? `turn Mine ${p.mine ? "on" : "off"}` : `turn Others' ${p.others ? "on" : "off"}`;
    if (p.mine !== was.mine || p.others !== was.others) opts.remember?.(label, () => view.setPair(was), () => view.setPair(p));
  });
  if (!pair.mine && !pair.others) app.status(NOTHING_SHOWN, "info");

  // every caller of a debounced update hears when the recompute that covers it is done
  let waiting: (() => void)[] = [];
  function update(next: Submission[]): Promise<void> {
    // the store's list is in (the API's, not the buffer kept while it did not answer): forget hidden ids it no longer holds
    if (!pruned && opts.hidden && app.state.storeKind === "api") { pruned = true; opts.hidden.keepOnly(next.map((s) => s.id)); }
    // a placement of mine lands while Mine is off: Mine comes back on, so it does not vanish when let go
    const mine = seenIds && opts.me && !pair.mine ? landedOfMine(seenIds, next, opts.me.authorId) : null;
    seenIds = new Set(next.map((s) => s.id));
    if (mine) { view.setPair({ ...pair, mine: true }); app.status(`Mine switched on to show your new ${nameOf(mine)}`, "info"); }
    listed = withFamilies(next) as typeof subs;
    // a drawing this viewer hid is out of the finder's input: no heat, no cluster, no label
    allSubs = opts.hidden ? listed.filter((s) => !opts.hidden!.has(s.id)) : listed;
    renderProposals();
    renderKey(next);
    allStale = true;
    if (pending) clearTimeout(pending);
    return new Promise((resolve) => {
      waiting.push(resolve);
      pending = setTimeout(() => { const done = waiting; waiting = []; void recompute().then(() => done.forEach((r) => r())); }, 150);
    });
  }
  function ranked(): Hotspot[] {
    const hs = view.result?.hotspots ?? [];
    if (sort === "support") return hs;
    return [...hs].sort((a, b) => divisiveness(b) - divisiveness(a) || b.people - a.people || a.rank - b.rank);
  }
  function hovered(): Hotspot | null { return view.result?.hotspots.find((h) => h.id === hoveredId) ?? null; }
  /** The other drawings in the cluster that holds a drawing, most backed first (the proposal's card lists them as
   *  "Here too"; Eric, 2026-11-04). */
  function othersHere(id: string): { id: string; name: string; net: number; color: string }[] {
    const hs = view.result?.hotspots ?? [];
    const h = hs.find((x) => x.memberIds.includes(id)) ?? hs.find((x) => x.allocatedIds.includes(id));
    if (!h) return [];
    const byId = new Map(subs.map((s) => [s.id, s]));
    return h.allocatedIds.filter((x) => x !== id).map((x) => byId.get(x)).filter((s): s is (typeof subs)[number] => !!s)
      .sort((a, b) => netVotes(b) - netVotes(a)).map((s) => ({ id: s.id, name: nameOf(s), net: netVotes(s), color: typeColor(s.typeId) }));
  }
  function setSort(s: "support" | "divisive") { sort = s; renderCard(); }

  // ── pulseIn: a new drawing's heat fades in over PULSE_MS: the painter blends the heat before it into the heat with it ──
  /** Drawings asked to fade in that are not in the heat yet, and when they were asked for. */
  const pulses = new Map<string, number>();
  /** A drawing that has not arrived this long after its pulse was asked for is let go. */
  const PULSE_WAIT_MS = 5000;
  /** The fade under way: when it began (`fromImage` holds the heat before it). */
  let fade: { start: number } | null = null;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  /** The drawings the shown heat was found from. */
  let shownIds = new Set<string>();
  function pulseIn(id: string) {
    if (shownIds.has(id)) { void fadeInShown(new Set([id])); return; } // already in the heat: fade from the heat without it
    pulses.set(id, performance.now()); // the recompute that first finds it in the heat fades it in
  }
  /** Start a fade from what `fromImage` holds now; `painted` when its first step is already on the layer. */
  function startFade(painted = false) {
    fade = { start: performance.now() };
    if (fadeTimer) return;
    if (painted) fadeTimer = setTimeout(fadeStep, PULSE_STEP_MS); else fadeStep();
  }
  function fadeStep() {
    fadeTimer = null;
    paintHeat();
    view.stats.fadeSteps++;
    if (fade && fadeIn(performance.now(), fade.start, PULSE_MS) < 1) fadeTimer = setTimeout(fadeStep, PULSE_STEP_MS);
    else fade = null;
  }
  /** Fade in drawings the heat already shows: the heat without them is found (in the worker) and faded from. */
  async function fadeInShown(ids: Set<string>) {
    const found = await find(subs.filter((s) => !ids.has(s.id)), finderOptions(), true).catch(() => null);
    if (!found) return;
    if (found.result && found.rgba) putImage(fromImage, found.rgba, found.result.heat.width, found.result.heat.height);
    else clearImage(fromImage);
    startFade();
  }

  // ── recompute: the finder in the worker; one at a time, and one more if anything changed meanwhile ──
  const finder = new HotspotFinder();
  let inFlight: Promise<void> | null = null, queued: Promise<void> | null = null;
  function recompute(): Promise<void> {
    if (!inFlight) { inFlight = run().finally(() => { inFlight = null; }); return inFlight; }
    if (!queued) queued = inFlight.then(() => { queued = null; return recompute(); });
    return queued;
  }
  function finderOptions(): Partial<FinderOptions> {
    const [w, s, e, n] = ground.region.bounds(); // hotspots anywhere people may draw
    return { cellM: 2, bounds: { minX: w, minY: s, maxX: e, maxY: n } };
  }
  /** Find in the worker; if it fails (no Worker here, a worker that broke or timed out), here on the main thread. */
  async function find(rows: typeof subs, options: Partial<FinderOptions>, image: boolean): Promise<Found> {
    try {
      const r = await finder.find(rows, options, { image });
      view.stats.worker = true;
      return r;
    } catch (e) {
      console.warn("Finding the hotspots on the main thread:", (e as Error)?.message ?? e);
      view.stats.worker = false;
      const r = answer({ type: "find", id: 0, rows, options, image }, typeColor);
      if (r.type === "error") throw new Error(r.message);
      return r;
    }
  }
  function putImage(canvas: HTMLCanvasElement, rgba: Uint8ClampedArray, width: number, height: number) {
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    ctxOf(canvas).putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  }
  function clearImage(canvas: HTMLCanvasElement) { ctxOf(canvas).clearRect(0, 0, canvas.width, canvas.height); }

  async function run() {
    try {
      const options = finderOptions();
      // which clusters agree is scored over every drawing, whatever the switches (the lead, 2026-11-04)
      if (allStale) { widthFade = fadeTheWider(allSubs); allResult = null; allStale = false; }
      const phaseIds = opts.phaseRows ? new Set(opts.phaseRows().map((s) => s.id)) : null;
      const all = phaseIds ? allSubs.filter((s) => phaseIds.has(s.id)) : allSubs, p = pair;
      let findMs = 0;
      if (!allResult && all.length) { const r = await find(all, options, false); allResult = r.result; findMs += r.findMs; }
      const viewFilter = filterThePair(p, all, opts.me ?? null, allResult);
      const rows = viewFilter.heatRows as typeof subs;
      // Others' off hides the hotspots (heat, outlines, labels, the leaderboard's clusters); on again, they are as they were
      const found: Found = viewFilter.showsHotspots ? await find(rows, options, true) : { type: "found", id: 0, result: null, findMs: 0, imageMs: 0 };
      const t0 = performance.now();
      filter = viewFilter;
      subs = rows;
      // a drawing asked to fade in that is in this heat for the first time fades from the heat before it
      const now = performance.now();
      for (const [id, asked] of pulses) if (now - asked >= PULSE_WAIT_MS) pulses.delete(id);
      const arriving = [...pulses.keys()].filter((id) => rows.some((s) => s.id === id) && !shownIds.has(id));
      if (arriving.length) {
        for (const id of arriving) pulses.delete(id);
        if (heatShown) { fromImage.width = heatImage.width; fromImage.height = heatImage.height; fromCtx.drawImage(heatImage, 0, 0); }
        else { fromImage.width = heatImage.width || 1; fromImage.height = heatImage.height || 1; clearImage(fromImage); }
      }
      view.result = found.result;
      if (found.result && found.rgba) { putImage(heatImage, found.rgba, found.result.heat.width, found.result.heat.height); heatShown = true; }
      else heatShown = false;
      shownIds = new Set(rows.map((s) => s.id));
      if (selectedId && !found.result?.hotspots.some((h) => h.id === selectedId)) selectedId = null;
      if (hoveredId && !found.result?.hotspots.some((h) => h.id === hoveredId)) hoveredId = null;
      renderLabels();
      buildOutlines();
      if (arriving.length) fade = { start: performance.now() };
      select(selectedId); // paints the heat (the first step of a fade, if one began)
      if (arriving.length) startFade(true);
      for (const l of lookListeners) l();
      view.stats = { ...view.stats, findMs: Math.round(findMs + found.findMs), imageMs: Math.round(found.imageMs), recomputes: view.stats.recomputes + 1, mainMs: Math.round(performance.now() - t0) };
    } catch (e) {
      app.report(e, "Finding the hotspots");
    }
  }

  function paintHeat() {
    const ctx = heatLayer.ctx;
    heatLayer.clear();
    const result = view.result;
    if (result && heatShown) {
      const [hw, hs, he, hn] = heatBounds(result.heat);
      const [x0, y0] = heatLayer.toPx(hw, hn), [x1, y1] = heatLayer.toPx(he, hs);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      const t = fade ? fadeIn(performance.now(), fade.start, PULSE_MS) : 1;
      if (t < 1) {
        // the heat before at 1 − t plus the heat after at t, added: an exact blend of the premultiplied colours
        ctx.save();
        ctx.globalAlpha = 1 - t; ctx.drawImage(fromImage, x0, y0, x1 - x0, y1 - y0);
        ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = t; ctx.drawImage(heatImage, x0, y0, x1 - x0, y1 - y0);
        ctx.restore();
      } else ctx.drawImage(heatImage, x0, y0, x1 - x0, y1 - y0);
      for (const h of result.hotspots) if (h.id === selectedId) paintFill(ctx, h);
    }
    heatLayer.commit();
    styleOutlines();
  }
  /** The selected and the hovered cluster's outlines at 3 px, the rest at 1.5 (a hover changes only this: no upload). */
  function styleOutlines() {
    for (const [key, line] of outlines) { const id = key.split("#")[0]; (line.material as LineMaterial).linewidth = id === selectedId || id === hoveredId ? 3 : 1.5; }
    ground.requestRender();
  }
  /** The selected cluster's light fill in its family's hue (soft is right for a fill: it stays in the heat raster). */
  function paintFill(ctx: CanvasRenderingContext2D, h: Hotspot) {
    ctx.save();
    ctx.beginPath();
    for (const ring of h.outline) {
      if (ring.length < 3) continue;
      const [x0, y0] = heatLayer.toPx(ring[0]![0], ring[0]![1]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < ring.length; i++) { const [x, y] = heatLayer.toPx(ring[i]![0], ring[i]![1]); ctx.lineTo(x, y); }
      ctx.closePath();
    }
    ctx.globalAlpha = 0.18; ctx.fillStyle = familyColor(h.familyId); ctx.fill("evenodd");
    ctx.restore();
  }

  // ── outlines: crisp vector lines draped on the ground (the heat raster is too coarse to carry a thin line) ──
  const outlines = new Map<string, Line2>();
  const OUTLINE_LIFT_M = 0.3, OUTLINE_STEP_M = 1;
  const resolution = () => [ground.canvas.clientWidth || 1, ground.canvas.clientHeight || 1] as const;
  window.addEventListener("resize", () => { for (const l of outlines.values()) (l.material as LineMaterial).resolution.set(...resolution()); });
  /** The outlines of the current hotspots: kept when a cluster's rings did not change, built anew when they did. */
  function buildOutlines() {
    const keep = new Set<string>();
    // a cluster whose rings changed loses its old lines first
    for (const h of view.result?.hotspots ?? []) {
      const old = outlines.get(h.id);
      if (old && old.userData.sig !== outlineKey(h))
        for (const [k, l] of [...outlines]) if (k === h.id || k.startsWith(`${h.id}#`)) { ground.scene.remove(l); l.geometry.dispose(); (l.material as LineMaterial).dispose(); outlines.delete(k); }
    }
    for (const h of view.result?.hotspots ?? []) {
      const sig = outlineKey(h);
      if (outlines.get(h.id)?.userData.sig === sig) { keep.add(h.id); for (const k of outlines.keys()) if (k.startsWith(`${h.id}#`)) keep.add(k); continue; }
      for (const ring of h.outline) {
        if (ring.length < 3) continue;
        // one line per ring, rounded (the grid's steps are not the drawings' shape), closed, densified, each vertex on the ground
        const round = smoothRing(ring, 2);
        const pts = [...round, round[0]!];
        const seg: number[] = [];
        for (let i = 1; i < pts.length; i++) {
          const [ax, ay] = pts[i - 1]!, [bx, by] = pts[i]!;
          const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / OUTLINE_STEP_M));
          for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
            const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
            seg.push(x, ground.surfaceHeightAt(x, y) + OUTLINE_LIFT_M, -y);
          }
        }
        keep.add(addOutline(h, seg, sig));
      }
    }
    for (const [k, l] of outlines) if (!keep.has(k)) { ground.scene.remove(l); l.geometry.dispose(); (l.material as LineMaterial).dispose(); outlines.delete(k); }
  }
  /** What an outline's line depends on: its rings and its colour (a pulse step that changes neither keeps the lines). */
  const outlineKey = (h: Hotspot) => `${h.familyId}|${h.outline.map((r) => r.map(([x, y]) => `${x},${y}`).join(" ")).join("|")}`;
  function addOutline(h: Hotspot, pos: number[], sig: string): string {
    const geometry = new LineGeometry();
    geometry.setPositions(pos);
    const material = new LineMaterial({ color: familyColor(h.familyId), linewidth: 1.5, worldUnits: false });
    material.resolution.set(...resolution());
    const line = new Line2(geometry, material);
    line.computeLineDistances();
    line.renderOrder = 2;
    line.name = `hotspot-outline-${h.id}`;
    line.userData.sig = sig;
    ground.scene.add(line);
    // a cluster of several rings: the first under its id, the rest under "<id>#n"
    let key = h.id, n = 1;
    while (outlines.has(key)) key = `${h.id}#${n++}`;
    outlines.set(key, line);
    return key;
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
    styleOutlines();
    renderCard();
  });
  ground.canvas.addEventListener(GROUND_CLICK, (ev) => {
    if (closing) { closing = false; return; } // the click that closed a panel opened from the list: the list comes back as it was
    fromList = null;
    const p = (ev as CustomEvent<GroundPoint | null>).detail;
    const h = p && view.result ? hotspotAt(view.result, p.x, p.y) : null;
    select(h?.id ?? null);
  });

  // ── the Hotspots window: its button and ▁ (70's windows) and the drawing's card minimise it; the menus leave it be ──
  /** A leaderboard row: select the cluster, open its top proposal's panel (the map click's own path), and fly there. */
  function openFromList(id: string) {
    const h = view.result?.hotspots.find((x) => x.id === id);
    if (!h) return;
    fromList = { id, scroll: ground.rail.scrollTop, open: true };
    select(id);
    flyTo(h);
    opts.selectDrawing?.(h.topId);
  }
  /** Frame a cluster: its box's centre, a distance from its extent, the heading kept (the pitch follows the distance). */
  function flyTo(h: Hotspot) {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const ring of h.outline) for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
    if (!Number.isFinite(w)) { w = e = h.center[0]; s = n = h.center[1]; }
    const extent = Math.max(e - w, n - s);
    ground.rig.goTo({ x: (w + e) / 2, y: (s + n) / 2, headingDeg: ground.rig.target.headingDeg, distance: Math.min(600, Math.max(70, 2.4 * extent)) }, true);
  }
  // Closing the drawing's panel brings the leaderboard back where it was, the row still on.
  app.on("submission-selected", (id) => {
    if (id || !fromList?.open) return;
    fromList.open = false; // once: a later panel closing is not this one
    const { id: row, scroll } = fromList;
    // a click on empty ground closes the panel first and is then dispatched as a ground click: let that one pass
    closing = true;
    setTimeout(() => { closing = false; }, 0);
    if (selectedId !== row) select(row);
    requestAnimationFrame(() => { ground.rail.scrollTop = scroll; card.querySelector<HTMLElement>(`#hotspot-row-${CSS.escape(row)}`)?.scrollIntoView({ block: "nearest" }); });
  });

  function renderCard() {
    const res = view.result;
    const sel = view.selected;
    // the list, always (Eric, 2026-11-04: the one-cluster view with its "Back: All hotspots" is gone); a cluster lifted
    // or picked on the map only has its row marked `on` and its outline thicker
    void sel;
    const rows = ranked().slice(0, TOP_K);
    // where the chrome keeps the one panel, this card is its Hotspots view, drawn in the panes' system (the chrome says
    // so: this step does not read the area itself)
    if (ground.controls.panel) {
      renderKeepingFocus(card, hotspotsPaneHtml({ hotspots: res?.hotspots.length ?? 0, proposals: subs.length, sort, apiBase: API_BASE, describeFor: selectedId && fromList?.id === selectedId ? selectedId : null,
        rows: rows.map((h) => ({ id: h.id, rank: h.rank, typeId: h.typeId, label: labelOf(h.typeId), color: familyColor(h.familyId), net: h.topNet, extra: Math.max(0, h.allocatedIds.length - h.memberIds.length), people: h.people, contested: divisiveness(h) >= 0.3, on: h.id === selectedId })),
        emptyWords: pair.others ? "Nothing here yet. Place something and vote: places where proposals agree appear here." : "Turn Others' on (Menu, On the map) to see where the proposals agree." }));
      card.querySelectorAll<HTMLElement>(".hotspot-row[data-id]").forEach((r) => r.addEventListener("click", () => openFromList(r.dataset.id!)));
      bindSortAndExport();
      return;
    }
    renderKeepingFocus(card, `
      ${hotspotHeadHtml({ eyebrow: `Hotspots${res ? ` · ${res.hotspots.length} from ${subs.length} drawings` : ""}`, name: "Where the drawings agree", sort })}
      ${rows.length ? `<div class="rows list">${rows.map((h) => rowHtml(h)).join("")}</div>` : `<p class="empty">${pair.others ? "Draw and vote; hotspots appear here. In Select, point at a cluster to see its votes." : "Turn Others' on to see the hotspots"}</p>`}
      ${hotspotFootHtml(API_BASE)}`);
    card.querySelectorAll<HTMLElement>(".row[data-id]").forEach((r) => {
      const open = () => openFromList(r.dataset.id!);
      r.addEventListener("click", open);
      r.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    bindSortAndExport();
  }
  /** The sort's two buttons and the hotspots' export: the same on the card of before and in the pane. */
  function bindSortAndExport() {
    card.querySelector("#sort-support")?.addEventListener("click", () => setSort("support"));
    card.querySelector("#sort-divisive")?.addEventListener("click", () => setSort("divisive"));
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
      <span class="n">${people(h.people)}</span></div>${h.id === selectedId && fromList?.id === h.id ? `<div id="describe-slot"></div>` : ""}`;
  }
  /** A lifted cluster: its family and tallies, every drawing allocated to it grouped by type with its votes, the notes, and (selected) the description. */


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

  // ── the View window's Proposals list: every drawing on the map by net votes, each hideable for this viewer ──
  const listSlot = ground.controls.viewSlots.proposals, keySlot = ground.controls.viewSlots.key;
  /** A row was clicked: when the drawing's panel closes, the View window opens again where it was. */
  let fromView: { id: string; scroll: number } | null = null;
  const authorOf = (s: Submission) => (opts.me && s.authorId === opts.me.authorId ? "you" : s.authorName?.trim() || "someone");
  function renderProposals() {
    const hidden = opts.hidden;
    const mineHidden = new Set((opts.hiddenOfMine?.() ?? []).map((s) => s.id));
    const have = new Set(listed.map((s) => s.id));
    const may = opts.eligibleRows ? new Set(opts.eligibleRows().map((s) => s.id)) : null;
    const every = [...(may ? listed.filter((s) => may.has(s.id)) : listed), ...(opts.hiddenOfMine?.() ?? []).filter((s) => !have.has(s.id)) as typeof listed];
    // in the window, the list every proposal can be picked from is in Select's order (84: votes for minus votes against, then as placed)
    const rows = ground.controls.panel ? rankSelectProposals(every) : byVotes(every);
    const nHidden = rows.filter((s) => hidden?.has(s.id) || mineHidden.has(s.id)).length;
    const toggleEye = (id: string) => { if (mineHidden.has(id)) { void opts.showAgain?.(id); return; } if (!hidden) return; if (hidden.has(id)) hidden.show(id); else hidden.hide(id); };
    // where the chrome keeps the one panel, the list is a section of Top proposals (86 stands the slot there), in the panes' system
    if (ground.controls.panel) {
      renderKeepingFocus(listSlot, proposalsPaneHtml(rows.map((s) => ({ id: s.id, typeId: s.typeId, name: nameOf(s), author: authorOf(s), net: netVotes(s), color: typeColor(s.typeId), hidden: !!hidden?.has(s.id) || mineHidden.has(s.id), on: s.id === app.state.selectedSubmissionId }))));
      listSlot.querySelectorAll<HTMLElement>(".proposal-open[data-id]").forEach((r) => r.addEventListener("click", () => openProposal(r.dataset.id!)));
      listSlot.querySelectorAll<HTMLElement>(".eye[data-id]").forEach((b) => b.addEventListener("click", () => toggleEye(b.dataset.id!)));
      listSlot.querySelector("#show-all-proposals")?.addEventListener("click", () => hidden?.showAll());
      return;
    }
    renderKeepingFocus(listSlot, proposalsHeadHtml(rows.length, nHidden)
      + (rows.length ? `<div class="rows list">${rows.map((s) => proposalRowHtml({ id: s.id, name: nameOf(s), author: authorOf(s), net: netVotes(s), color: typeColor(s.typeId),
        hidden: !!hidden?.has(s.id) || mineHidden.has(s.id), on: s.id === app.state.selectedSubmissionId })).join("")}</div>` : `<p class="empty">Nothing on the map yet.</p>`));
    listSlot.querySelectorAll<HTMLElement>(".row.proposal[data-id]").forEach((r) => {
      const id = r.dataset.id!;
      r.querySelector(".open")!.addEventListener("click", () => openProposal(id));
      r.querySelector(".eye")!.addEventListener("click", () => { if (mineHidden.has(id)) { void opts.showAgain?.(id); return; } if (!hidden) return; if (hidden.has(id)) hidden.show(id); else hidden.hide(id); });
    });
    listSlot.querySelector("#show-all-proposals")?.addEventListener("click", () => hidden?.showAll());
  }
  /** A Proposals row: select the drawing (the View window closes, as for any selection) and fly to it. */
  function openProposal(id: string) {
    const s = listed.find((x) => x.id === id);
    if (!s) return;
    // (in the panel the list is in Top proposals and the way back is the history's: nothing is reopened)
    fromView = ground.controls.panel ? null : { id, scroll: listSlot.closest<HTMLElement>(".popover")?.scrollTop ?? 0 };
    opts.selectDrawing?.(id);
    let w = Infinity, so = Infinity, e = -Infinity, n = -Infinity;
    for (const [x, y] of s.coords) { w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y); }
    const extent = Math.max(e - w, n - so) + s.widthM;
    ground.rig.goTo({ x: (w + e) / 2, y: (so + n) / 2, headingDeg: ground.rig.target.headingDeg, distance: Math.min(600, Math.max(70, 2.4 * extent)) }, true);
  }
  // Closing the drawing's panel opens the View window again, its scroll kept; another selection lets it go.
  app.on("submission-selected", (id) => {
    if (!fromView) return;
    if (id) { if (id !== fromView.id) fromView = null; return; }
    const { scroll } = fromView;
    fromView = null;
    // a tick later: Escape deselects and then closes every menu in the same handler
    setTimeout(() => {
      if (app.state.selectedSubmissionId || app.state.menu) return;
      app.setMenu("layers");
      requestAnimationFrame(() => { const box = listSlot.closest<HTMLElement>(".popover"); if (box) box.scrollTop = scroll; });
    }, 0);
  });
  app.on("submission-selected", () => renderProposals());
  /** The colour key under Colours: the families on the map (74), rebuilt with the drawings. */
  function renderKey(next: readonly Submission[]) {
    keySlot.replaceChildren(familyKey(familiesInUse(next)));
  }

  renderCard();
  renderProposals();
  app.on("submissions", (next) => { void update([...next]); });
  return view;
}
