// The entry point: weigh → stamp the footprints → join them into patches → carve each patch
// into clusters by type → fade the wider overlapping drawings → paint the consensus heat → score and rank the clusters → trace their
// outlines, and score each for emerging consensus. A cluster ranks by consensus: its members' people score (support − oppose)
// times how much the heat on its cells agrees (s² × type bonus, heat-weighted), so a crowd
// asking for one thing outranks the same crowd split across families. Pure and deterministic: the same submissions in any order give byte-identical
// output, and the cluster grid in the heat answers "which hotspot is here" in O(1).

import type { Hotspot, HotspotOptions, HotspotResult, Submission, XYZ } from "./05-define-the-contract";
import { DEFAULT_OPTIONS } from "./05-define-the-contract";
import { hashId, hyp } from "./07-measure-geometry";
import { type Item, weighSubmissions } from "./10-weigh-submissions";
import { stampAll } from "./20-stamp-footprints";
import { joinFootprints } from "./30-join-the-footprints";
import { type Cluster, carveClusters } from "./40-carve-the-clusters";
import { paintConsensus } from "./45-paint-the-consensus";
import { rankFairly, scoreOf, tally } from "./50-rank-fairly";
import { scoreTheConsensus, votersOnTheMap } from "./48-score-the-consensus";
import { fadeTheWider } from "./49-fade-the-wider";
import { traceOutlines } from "./55-trace-the-outlines";

/** The earliest member (createdAt, then id) anchors the hotspot's identity. */
function anchorOf(members: Item[]): Item {
  return members.reduce((a, b) => (b.sub.createdAt < a.sub.createdAt || (b.sub.createdAt === a.sub.createdAt && b.sub.id < a.sub.id) ? b : a));
}

/** Arc-length midpoint of a polyline. */
function midpoint(p: XYZ[]): XYZ {
  if (p.length === 1) return [p[0]![0], p[0]![1], p[0]![2]];
  const lens = [0];
  for (let i = 1; i < p.length; i++) lens.push(lens[i - 1]! + hyp(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  const half = lens[lens.length - 1]! / 2;
  let i = 1;
  while (i < p.length - 1 && lens[i]! < half) i++;
  const seg = lens[i]! - lens[i - 1]!;
  const f = seg > 0 ? (half - lens[i - 1]!) / seg : 0;
  const a = p[i - 1]!;
  const b = p[i]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export function findHotspots(subs: Submission[], opts: Partial<HotspotOptions> = {}): HotspotResult {
  const o: HotspotOptions = { ...DEFAULT_OPTIONS, ...opts };
  const { items, skippedIds, duplicateIds } = weighSubmissions(subs, o);
  const stamps = stampAll(items, o);
  const patches = joinFootprints(stamps);
  const carving = carveClusters(items, stamps, patches);
  // two drawings overlap where they share a stamped cell: join each to the first of its type there
  const typeOf = new Map<string, number>();
  const itemType = Int32Array.from(items, (it) => { let t = typeOf.get(it.sub.typeId); if (t === undefined) typeOf.set(it.sub.typeId, (t = typeOf.size)); return t; });
  // only types drawn at more than one width can fade
  const lo = new Float64Array(typeOf.size).fill(Infinity), hi = new Float64Array(typeOf.size).fill(-Infinity);
  items.forEach((it, k) => { const t = itemType[k]!; lo[t] = Math.min(lo[t]!, it.widthM); hi[t] = Math.max(hi[t]!, it.widthM); });
  const varies = Uint8Array.from(lo, (l, t) => (hi[t]! - l > 0.05 ? 1 : 0));
  const fades = varies.some((v) => v) ? fadeTheWider(items.map((it) => it.sub), (join) => {
    const seenIn = new Int32Array(typeOf.size).fill(-1), first = new Int32Array(typeOf.size);
    for (let c = 0; c < stamps.cellStart.length - 1; c++) {
      const a = stamps.cellStart[c]!, b = stamps.cellStart[c + 1]!;
      if (b - a < 2) continue;
      for (let e = a; e < b; e++) {
        const k = stamps.entryItem[e]!, t = itemType[k]!;
        if (!varies[t]) continue;
        if (seenIn[t] !== c) { seenIn[t] = c; first[t] = k; } else join(first[t]!, k);
      }
    }
  }) : new Map<string, number>();
  const heat = paintConsensus(items, stamps, carving, o, Float32Array.from(items, (it) => fades.get(it.sub.id) ?? 1));

  // How much each cluster's people agree: its cells' consensus over their plain heat (s² × type bonus, heat-weighted).
  const held = new Float64Array(carving.clusters.length);
  const mass = new Float64Array(carving.clusters.length);
  for (let i = 0; i < carving.label.length; i++) {
    const c = carving.label[i]!;
    if (c < 0) continue;
    held[c]! += heat.consensus[i]!;
    mass[c]! += heat.point[i]! + heat.line[i]!;
  }

  const mapVoters = votersOnTheMap(items.map((it) => it.sub));
  type Draft = Omit<Hotspot, "rank" | "outline" | "footprint"> & { members: number; cluster: number };
  const drafts: Draft[] = [];
  carving.clusters.forEach((c: Cluster, ci) => {
    const t = tally(c.allocated, c.typeId);
    if (t.people < o.minPeople || c.cells === 0) return;
    const anchor = anchorOf(c.members);
    const score = scoreOf(tally(c.members), o);
    const top = c.top;
    const coords = top.samples ?? [[top.x, top.y, top.z] as XYZ];
    drafts.push({
      id: `hs-c-${hashId(anchor.sub.id)}`,
      kind: top.sub.kind,
      typeId: c.typeId,
      familyId: c.familyId,
      score,
      consensus: score * (mass[ci]! > 0 ? held[ci]! / mass[ci]! : 0),
      kindNormalizedScore: 0,
      anchorId: anchor.sub.id,
      topId: top.sub.id,
      topNet: top.net,
      representative: { coords, widthM: top.widthM, ...(top.sub.kind === "point" ? { shape: top.sub.shape === "square" ? "square" : "circle" } : {}) },
      center: top.sub.kind === "point" ? [top.x, top.y, top.z] : midpoint(coords),
      cells: c.cells,
      memberIds: c.members.map((m) => m.sub.id).sort(),
      allocatedIds: c.allocated.map((m) => m.sub.id).sort(),
      typeTally: t.types,
      people: t.people,
      support: t.support,
      oppose: t.oppose,
      both: t.both,
      ...scoreTheConsensus(c.typeId, c.allocated.map((m) => m.sub), mapVoters),
      members: c.members.length,
      cluster: ci,
    });
  });
  const shares = { point: 0, line: 0 };
  for (const it of items) shares[it.sub.kind]++;
  const ranked = rankFairly(drafts, shares, o).slice(0, o.limit);

  // The label grid now names hotspots: cluster index → position in the ranked list (−1 when dropped).
  const toHotspot = new Int32Array(carving.clusters.length).fill(-1);
  ranked.forEach((d, i) => { toHotspot[d.cluster] = i; });
  const label = heat.cluster;
  for (let i = 0; i < label.length; i++) if (label[i]! >= 0) label[i] = toHotspot[label[i]!]!;

  const outlines = traceOutlines(label, stamps.frame, ranked.length);
  const hotspots: Hotspot[] = ranked.map(({ members: _members, cluster: _cluster, ...d }, i) => {
    const outline = outlines[i]!;
    return { ...d, rank: i + 1, outline, footprint: outline[0] ?? [] };
  });
  return { hotspots, heat, skippedIds, duplicateIds };
}
