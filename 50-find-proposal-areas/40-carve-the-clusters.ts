// Carve each patch into clusters, one per type, most voted type first. Within a patch the
// types are ranked by their drawings' total weight (votes); the top type's cluster is the
// union of its drawings' footprints, then the next type takes what is still free, and so on
// until every stamped cell of the patch belongs to one cluster. Five tree pits and one bush,
// all Greening, give the trees' cluster first and the bush's uncovered cells second.
//
// Types of equal rank share a turn: a cell both of them cover goes to the nearer drawing
// (to a dot's centre, a path's line), the Voronoi rule, and never beyond a footprint. A type
// left with no free cell has no cluster; its drawings are still allocated to the clusters
// they reach into. Clusters are numbered in patch order, then rank order: deterministic.

import { hyp, nearestOnPolyline } from "./07-measure-geometry";
import type { Item } from "./10-weigh-submissions";
import type { Stamps } from "./20-stamp-footprints";
import type { Patches } from "./30-join-the-footprints";

export interface Cluster {
  patch: number;
  typeId: string;
  familyId: string;
  /** The drawings of this type in the patch (canonical order). */
  members: Item[];
  /** The member with the most net votes (then the earliest, then the smallest id): the label. */
  top: Item;
  /** Cluster-grid cells that are this cluster's. */
  cells: number;
  /** Every item with a stamped cell in this cluster, canonical order. */
  allocated: Item[];
}

export interface Carving {
  clusters: Cluster[];
  /** Per cell: the cluster index, −1 where nothing is stamped. */
  label: Int32Array;
}

/** Plan distance from a point to a drawing: a dot's centre, or a path's nearest point. */
export function distanceTo(it: Item, x: number, y: number): number {
  return it.painted ? nearestOnPolyline(x, y, it.painted).d : hyp(x - it.x, y - it.y);
}

const EPS = 1e-9;

export function carveClusters(items: Item[], st: Stamps, patches: Patches): Carving {
  const { originX, originY, cellM, width } = st.frame;
  const label = new Int32Array(width * st.frame.height).fill(-1);
  const byPatch: Item[][] = Array.from({ length: patches.count }, () => []);
  for (let k = 0; k < items.length; k++) {
    const p = patches.itemPatch[k]!;
    if (p >= 0) byPatch[p]!.push(items[k]!);
  }
  const clusters: Cluster[] = [];
  const typeRank = new Map<string, number>();
  for (let p = 0; p < patches.count; p++) {
    const byType = new Map<string, Item[]>();
    for (const it of byPatch[p]!) {
      const list = byType.get(it.sub.typeId);
      if (list) list.push(it);
      else byType.set(it.sub.typeId, [it]);
    }
    const types = [...byType].map(([typeId, members]) => ({ typeId, members, total: members.reduce((a, m) => a + m.weight, 0) }));
    types.sort((a, b) => b.total - a.total || b.members.length - a.members.length || (a.typeId < b.typeId ? -1 : a.typeId > b.typeId ? 1 : 0));
    typeRank.clear();
    types.forEach((t, r) => typeRank.set(t.typeId, r));
    for (let g = 0; g < types.length; ) {
      // a turn: every type with the same total as the first of it
      let end = g + 1;
      while (end < types.length && Math.abs(types[end]!.total - types[g]!.total) <= EPS * Math.max(1, types[g]!.total)) end++;
      const turn = types.slice(g, end);
      const inTurn = (it: Item) => {
        const r = typeRank.get(it.sub.typeId)!;
        return r >= g && r < end && patches.itemPatch[it.idx] === p;
      };
      const clusterOf = new Map<string, number>();
      const claim = (typeId: string, cell: number) => {
        let c = clusterOf.get(typeId);
        if (c === undefined) {
          const t = turn.find((x) => x.typeId === typeId)!;
          c = clusters.length;
          clusters.push({ patch: p, typeId, familyId: t.members[0]!.familyId, members: t.members, top: topOf(t.members), cells: 0, allocated: [] });
          clusterOf.set(typeId, c);
        }
        label[cell] = c;
        clusters[c]!.cells++;
      };
      for (const t of turn) {
        for (const it of t.members) {
          for (let e = st.itemStart[it.idx]!; e < st.itemStart[it.idx + 1]!; e++) {
            const cell = st.cellOf[e]!;
            if (label[cell] !== -1) continue;
            if (turn.length === 1) {
              claim(t.typeId, cell);
              continue;
            }
            // Voronoi: the nearest drawing of this turn that covers the cell decides
            const cx = originX + ((cell % width) + 0.5) * cellM;
            const cy = originY + (((cell / width) | 0) + 0.5) * cellM;
            let best: Item | null = null;
            let bestD = Infinity;
            for (let q = st.cellStart[cell]!; q < st.cellStart[cell + 1]!; q++) {
              const other = items[st.entryItem[q]!]!;
              if (!inTurn(other)) continue;
              const d = distanceTo(other, cx, cy);
              if (d < bestD - EPS || (Math.abs(d - bestD) <= EPS && best && typeRank.get(other.sub.typeId)! < typeRank.get(best.sub.typeId)!)) {
                best = other;
                bestD = d;
              }
            }
            claim(best!.sub.typeId, cell);
          }
        }
      }
      g = end;
    }
  }
  // Allocate: every item with a stamped cell inside a cluster counts there.
  const seen = new Int32Array(clusters.length).fill(-1);
  for (let k = 0; k < items.length; k++) {
    for (let e = st.itemStart[k]!; e < st.itemStart[k + 1]!; e++) {
      const c = label[st.cellOf[e]!]!;
      if (c < 0 || seen[c] === k) continue;
      seen[c] = k;
      clusters[c]!.allocated.push(items[k]!);
    }
  }
  return { clusters, label };
}

/** The member with the most net votes, then the earliest, then the smallest id. */
export function topOf(members: Item[]): Item {
  return members.reduce((a, b) =>
    b.net > a.net || (b.net === a.net && (b.sub.createdAt < a.sub.createdAt || (b.sub.createdAt === a.sub.createdAt && b.sub.id < a.sub.id))) ? b : a,
  );
}
