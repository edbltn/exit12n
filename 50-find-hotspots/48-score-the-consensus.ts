// Score each cluster for emerging consensus: where many people are active and few disagree.
// A cluster's activity is the number of distinct voters across the drawings allocated to it;
// its conflict is 1 − (votes for its dominant type ÷ all its votes), so a vote against
// anything there, or a vote for another type, counts against. (A withdrawn vote leaves no row,
// and a drawing whose last + was withdrawn never reaches the finder.) A cluster is emerging
// consensus when activity ≥ max(1, 10 % of the map's voters) and conflict ≤ 0.35: one vote is
// enough on a small map (the lead, 2026-11-04), and the bar rises once more than ten people vote.

/** The thresholds: at least `minVoters` voters, or `voterShare` of everyone voting on the map once
 *  that is more, and at most `maxConflict` of the cluster's votes off its dominant type. */
export const CONSENSUS = { minVoters: 1, voterShare: 0.1, maxConflict: 0.35 } as const;

export interface VotedRow {
  typeId: string;
  votes: readonly { voterId: string; dir: number }[];
}

export interface ConsensusScore {
  /** Distinct voters across the cluster's drawings. */
  activity: number;
  /** 1 − votes for the dominant type ÷ all votes (1 when nobody voted). */
  conflict: number;
  emerging: boolean;
}

/** Distinct voters across every drawing on the map. */
export function votersOnTheMap(rows: readonly VotedRow[]): number {
  const who = new Set<string>();
  for (const r of rows) for (const v of r.votes) who.add(v.voterId);
  return who.size;
}

/** The activity a cluster needs: 1 on a small map, 10 % of the map's voters once that is more. */
export function activityFloor(mapVoters: number): number {
  return Math.max(CONSENSUS.minVoters, Math.ceil(CONSENSUS.voterShare * mapVoters - 1e-9));
}

/** Score one cluster: its dominant type, the drawings allocated to it, and the map's voter count. */
export function scoreTheConsensus(dominantTypeId: string, rows: readonly VotedRow[], mapVoters: number): ConsensusScore {
  const who = new Set<string>();
  let all = 0, forDominant = 0;
  for (const r of rows) {
    for (const v of r.votes) {
      if (v.dir !== 1 && v.dir !== -1) continue;
      who.add(v.voterId);
      all++;
      if (v.dir === 1 && r.typeId === dominantTypeId) forDominant++;
    }
  }
  const conflict = all > 0 ? 1 - forDominant / all : 1;
  const activity = who.size;
  return { activity, conflict, emerging: activity >= activityFloor(mapVoters) && conflict <= CONSENSUS.maxConflict + 1e-9 };
}
