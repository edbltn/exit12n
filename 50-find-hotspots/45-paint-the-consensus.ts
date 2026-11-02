// Paint the heat as consensus, not mass. In each stamped cell the heat is summed per family;
// with s the dominant family's share and q its leading type's share of that family,
//   consensus = s² × total × (1 + typeBonus × q²)
// so one strong family at a spot glows, five families at once stay dim (s² = 0.04), and a
// family that also agrees on the type glows a quarter more. The cell's hue is its cluster's
// family (a family field beside the intensity), and `agreement` (s) lets the painter blend a
// mixed cell toward grey.
//
// The painter colours a cell by its dominant proposal (the drawing with the most votes
// covering it; a tie goes to the cell's cluster type, then the earliest drawing), so this
// pass also keeps that proposal's type and votes per cell, and the width fade there (the
// strongest among the drawings of that type covering it, so a narrower one reads on top).
//
// The exposed value borrows borderline's exposure (The Drawn World, weighAll): consensus is
// raised to `exposureGamma` (one drawing should still show beside a crowd), scaled so the
// `exposurePercentile` busiest cell reaches darkness `exposure`, and stacked as optical depth,
// 1 − exp(−k·C^γ). Adding more submissions never turns the map solid.

import type { HeatGrid, HotspotOptions } from "./05-define-the-contract";
import type { Item } from "./10-weigh-submissions";
import type { Stamps } from "./20-stamp-footprints";
import type { Carving } from "./40-carve-the-clusters";

/** The value at fraction q of the non-zero cells (quickselect on a copy). */
export function percentileOfNonZero(a: Float32Array, q: number): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i]! > 0) n++;
  if (n === 0) return 0;
  const v = new Float32Array(n);
  n = 0;
  for (let i = 0; i < a.length; i++) if (a[i]! > 0) v[n++] = a[i]!;
  const k = Math.min(n - 1, Math.floor(q * (n - 1)));
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const pivot = v[(lo + hi) >> 1]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (v[i]! < pivot) i++;
      while (v[j]! > pivot) j--;
      if (i <= j) {
        const t = v[i]!;
        v[i] = v[j]!;
        v[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return v[k]!;
}

/** A drawing's fade (1 unless it is ramping in). */
function fadeOf(it: Item, o: HotspotOptions): number {
  const f = o.fade?.[it.sub.id];
  return f === undefined ? 1 : Math.max(0, f);
}

/** Consensus of one cell from its per-family and per-type heat: s² × total × (1 + bonus × q²). */
export function consensusOf(total: number, familyMax: number, leadTypeInFamily: number, typeBonus: number): number {
  if (total <= 0 || familyMax <= 0) return 0;
  const s = familyMax / total;
  const q = leadTypeInFamily / familyMax;
  return s * s * total * (1 + typeBonus * q * q);
}

/** `widthFade` per item (canonical index): 49-fade-the-wider's strength, 1 when not given. */
export function paintConsensus(items: Item[], st: Stamps, carving: Carving, o: HotspotOptions, widthFade?: Float32Array): HeatGrid {
  const f = st.frame;
  const n = f.width * f.height;
  // Small integer ids for the families and types present.
  const familyIds: string[] = [];
  const familyIndex = new Map<string, number>();
  const typeIndex = new Map<string, number>();
  const typeIds: string[] = [];
  const itemFamily = new Int32Array(items.length);
  const itemType = new Int32Array(items.length);
  for (const it of items) {
    let fi = familyIndex.get(it.familyId);
    if (fi === undefined) familyIndex.set(it.familyId, (fi = familyIds.push(it.familyId) - 1));
    let ti = typeIndex.get(it.sub.typeId);
    if (ti === undefined) typeIndex.set(it.sub.typeId, (ti = typeIds.push(it.sub.typeId) - 1));
    itemFamily[it.idx] = fi;
    itemType[it.idx] = ti;
  }
  const famSum = new Float64Array(familyIds.length);
  const typeSum = new Float64Array(typeIndex.size);
  const typeFamily = new Int32Array(typeIndex.size);
  for (const it of items) typeFamily[itemType[it.idx]!] = itemFamily[it.idx]!;
  const consensus = new Float32Array(n);
  const agreement = new Float32Array(n);
  const dominant = new Int32Array(n).fill(-1);
  const dominantVotes = new Float32Array(n);
  const dominantFade = new Float32Array(n);
  const votesOf = items.map((it) => Math.max(1, it.net) * Math.min(1, fadeOf(it, o)));
  const clusterType = carving.clusters.map((c) => typeIndex.get(c.typeId)!);
  let maxVotes = 0;
  for (let i = 0; i < n; i++) {
    const a = st.cellStart[i]!;
    const b = st.cellStart[i + 1]!;
    if (a === b) continue;
    let total = 0;
    for (let e = a; e < b; e++) {
      const k = st.entryItem[e]!;
      const h = st.entryHeat[e]!;
      total += h;
      famSum[itemFamily[k]!]! += h;
      typeSum[itemType[k]!]! += h;
    }
    // the dominant family (lowest index on a tie), then its leading type
    let bestF = -1;
    let bestFSum = 0;
    let leadType = 0;
    for (let e = a; e < b; e++) {
      const k = st.entryItem[e]!;
      const fi = itemFamily[k]!;
      const fs = famSum[fi]!;
      if (fs > bestFSum || (fs === bestFSum && fi < bestF)) {
        bestF = fi;
        bestFSum = fs;
        leadType = 0;
      }
      if (fi === bestF) {
        const ts = typeSum[itemType[k]!]!;
        if (ts > leadType) leadType = ts;
      }
    }
    consensus[i] = consensusOf(total, bestFSum, leadType, o.typeBonus);
    // the dominant proposal: entries are in canonical item order, so the first best is the earliest
    const own = carving.label[i]! >= 0 ? clusterType[carving.label[i]!]! : -1;
    let dk = -1;
    let dv = -1;
    for (let e = a; e < b; e++) {
      const k = st.entryItem[e]!;
      const v = votesOf[k]!;
      if (v > dv || (v === dv && itemType[k] === own && itemType[dk]! !== own)) {
        dk = k;
        dv = v;
      }
    }
    dominant[i] = itemType[dk]!;
    dominantVotes[i] = dv;
    // the narrowest of the dominant type here reads on top: the strongest fade among them
    let fade = 0;
    if (widthFade) { for (let e = a; e < b; e++) { const k = st.entryItem[e]!; if (itemType[k] === itemType[dk] && widthFade[k]! > fade) fade = widthFade[k]!; } } else fade = 1;
    dominantFade[i] = fade;
    if (dv > maxVotes) maxVotes = dv;
    agreement[i] = total > 0 ? bestFSum / total : 0;
    for (let e = a; e < b; e++) {
      const k = st.entryItem[e]!;
      famSum[itemFamily[k]!] = 0;
      typeSum[itemType[k]!] = 0;
    }
  }
  const gamma = o.exposureGamma;
  const depth = -Math.log(1 - o.exposure);
  const scaleOf = (layer: Float32Array) => {
    const p = percentileOfNonZero(layer, o.exposurePercentile);
    return p > 0 ? depth / Math.pow(p, gamma) : 0;
  };
  const consensusScale = scaleOf(consensus);
  const combined = new Float32Array(n);
  const MAX_BELOW_ONE = 0.9999999;
  for (let i = 0; i < n; i++) {
    const c = consensus[i]!;
    if (c > 0) combined[i] = Math.min(MAX_BELOW_ONE, 1 - Math.exp(-consensusScale * Math.pow(c, gamma)));
  }
  // The hue field: each cell takes its cluster's family.
  const family = new Uint8Array(n).fill(255);
  const clusterFamily = carving.clusters.map((c) => familyIndex.get(c.familyId) ?? 255);
  for (let i = 0; i < n; i++) {
    const c = carving.label[i]!;
    if (c >= 0) family[i] = Math.min(255, clusterFamily[c]!);
  }
  return {
    ...f,
    point: st.point,
    line: st.line,
    combined,
    pointScale: scaleOf(st.point),
    lineScale: scaleOf(st.line),
    consensusScale,
    exposureGamma: gamma,
    consensus,
    agreement,
    family,
    familyIds,
    dominant,
    dominantVotes,
    dominantFade,
    typeIds,
    maxVotes,
    cluster: carving.label,
  };
}
