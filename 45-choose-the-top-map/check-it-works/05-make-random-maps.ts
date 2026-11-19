// Random but repeatable inputs for the tests and the timing check: a seeded generator and a street of random squares,
// circles and paths with votes, joint (ghost) votes and phases, in chooseTopMap's input shape.

import type { TopGhost, TopProposal, TopVote } from "../05-define-the-contract";

/** mulberry32: a small seeded generator in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RandomMapOptions {
  /** Direct votes in all (default 3 per proposal). */
  votes?: number;
  /** Ghost votes in all (default 1 per proposal). */
  ghosts?: number;
  users?: number;
  /** The side of the square the proposals fall in (default 12 m × √N: a busy street). */
  extentM?: number;
  phases?: number;
}

export function randomMap(seed: number, n: number, o: RandomMapOptions = {}): { proposals: TopProposal[]; votes: TopVote[]; ghosts: TopGhost[] } {
  const r = rng(seed);
  const extent = o.extentM ?? Math.sqrt(n) * 12;
  const phases = o.phases ?? 4;
  const proposals: TopProposal[] = [];
  for (let i = 0; i < n; i++) {
    const x = r() * extent, y = r() * extent, kind = r();
    // createdAt: a month of millisecond timestamps
    const base = { id: `p${i}`, createdAt: 1_795_000_000_000 + Math.floor(r() * 30 * 86_400_000), phase: 1 + Math.floor(r() * phases), removal: r() < 0.05 };
    let p: Omit<TopProposal, "geometryKey">;
    if (kind < 0.45) {
      p = { ...base, kind: "point", shape: "square", widthM: 1 + r() * 5, rotationDeg: r() * 180, coords: [[x, y, 0]] };
      if (r() < 0.5) p.lengthM = 1 + r() * 6;
    } else if (kind < 0.85) p = { ...base, kind: "point", shape: "circle", widthM: 1 + r() * 6, coords: [[x, y, 0]] };
    else {
      const pts: [number, number, number][] = [[x, y, 0]];
      for (let k = 0; k < 4; k++) pts.push([pts[k]![0] + (r() - 0.5) * 20, pts[k]![1] + (r() - 0.5) * 20, 0]);
      p = { ...base, kind: "line", widthM: 1 + r() * 3, coords: pts };
    }
    proposals.push({ ...p, geometryKey: JSON.stringify([p.kind, p.shape, p.widthM, p.lengthM, p.rotationDeg, p.coords]) });
  }
  const users = o.users ?? Math.max(10, Math.floor(n / 2));
  const votes: TopVote[] = [];
  for (let k = 0; k < (o.votes ?? n * 3); k++) {
    votes.push({ userId: `u${Math.floor(r() * users)}`, proposalId: `p${Math.floor(r() * n)}`, dir: r() < 0.85 ? 1 : -1, phase: 1 + Math.floor(r() * phases) });
  }
  const ghosts: TopGhost[] = [];
  let left = o.ghosts ?? n;
  for (let k = 0; left > 0; k++) {
    const size = 2 + Math.floor(r() * 3);
    const members = Array.from({ length: size }, () => `p${Math.floor(r() * n)}`).filter((m, i, a) => a.indexOf(m) === i);
    for (let u = 0; u < 1 + Math.floor(r() * 3) && left > 0; u++) {
      const userId = `u${Math.floor(r() * users)}`, phase = 1 + Math.floor(r() * phases);
      for (const m of members) if (left > 0) (ghosts.push({ userId, proposalId: m, jointId: `j${k}`, members, phase }), left--);
    }
  }
  return { proposals, votes, ghosts };
}
