// The front door of 45-choose-the-top-map: which proposals the map shows. Proposals compete for space; the most
// voted that fit together win, phase by phase, and a joint vote counts once a fellow member is in (plan section 5,
// contract section 5). Pure: no DOM, and the same answer for any input order.
//
//   import { chooseTopMap, topInputOf, OverlapTable } from "@choose-the-top-map/00-choose-the-top-map";
//   const overlaps = new OverlapTable();                       // keep it: later runs measure only what changed
//   const { proposals, votes, ghosts } = topInputOf(submissions, joints);
//   const top = chooseTopMap(proposals, votes, ghosts, { ...switches, overlaps });

import type { ResolvedOptions, TopGhost, TopOptions, TopProposal, TopResult, TopVote } from "./05-define-the-contract";
import { DEFAULT_TOP_OPTIONS } from "./05-define-the-contract";
import { conflicts, OverlapTable } from "./10-measure-the-overlaps";
import { VoteBook } from "./20-count-the-votes";
import { chooseOnGraph } from "./30-place-the-proposals";
import { changeOf } from "../40-vote-on-proposals/20-describe-a-submission";

export type { TopGhost, TopOptions, TopProposal, TopResult, TopVote } from "./05-define-the-contract";
export { DEFAULT_TOP_OPTIONS } from "./05-define-the-contract";
export { OverlapTable } from "./10-measure-the-overlaps";

/** The table runs share when the caller keeps none. */
const shared = new OverlapTable();

export function chooseTopMap(
  proposals: readonly TopProposal[],
  votes: readonly TopVote[],
  ghosts: readonly TopGhost[],
  opts: TopOptions = {},
): TopResult {
  const o: ResolvedOptions = {
    theta: opts.theta ?? DEFAULT_TOP_OPTIONS.theta,
    phaseVotes: opts.phaseVotes ?? DEFAULT_TOP_OPTIONS.phaseVotes,
    ghosts: opts.ghosts ?? DEFAULT_TOP_OPTIONS.ghosts,
    phases: opts.phases ?? DEFAULT_TOP_OPTIONS.phases,
    budget: opts.budget ?? DEFAULT_TOP_OPTIONS.budget,
    split: opts.split ?? DEFAULT_TOP_OPTIONS.split,
  };
  const table = opts.overlaps ?? shared;

  // one copy per id (the newest), in canonical order: createdAt, then id
  const byId = new Map<string, TopProposal>();
  for (const p of proposals) {
    const had = byId.get(p.id);
    if (!had || p.createdAt > had.createdAt || (p.createdAt === had.createdAt && p.geometryKey > had.geometryKey)) byId.set(p.id, p);
  }
  const list = [...byId.values()];
  const before = (a: TopProposal, b: TopProposal) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // the feed arrives ordered by created_at (45-keep-the-votes.py), so usually there is nothing to sort
  let sorted = true;
  for (let i = 1; i < list.length && sorted; i++) if (before(list[i - 1]!, list[i]!) > 0) sorted = false;
  if (!sorted) list.sort(before);
  const ids = list.map((p) => p.id);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const phaseOf = list.map((p) => (typeof p.phase === "number" && p.phase >= 1 ? Math.floor(p.phase) : 1));

  table.sync(list);
  const graph: number[][] = list.map(() => []);
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.removal) continue;
    const ai = table.area(ids[i]!);
    for (const [q, m2] of table.neighbours(ids[i]!)) {
      const k = index.get(q);
      if (k === undefined || k <= i || list[k]!.removal) continue;
      if (conflicts(m2, ai, table.area(q), o.theta)) (graph[i]!.push(k), graph[k]!.push(i));
    }
  }
  for (const g of graph) g.sort((a, b) => a - b);

  const book = new VoteBook(ids, votes, ghosts, index);
  let maxPhase = 1;
  let wanted = 1;
  for (let i = 0; i < list.length; i++) {
    if (phaseOf[i]! > maxPhase) maxPhase = phaseOf[i]!;
    if (phaseOf[i]! > wanted && book.someoneIsFor(i)) wanted = phaseOf[i]!;
  }
  const k = opts.phase !== undefined && Number.isFinite(opts.phase) ? Math.max(1, Math.floor(opts.phase)) : wanted;

  const placed = chooseOnGraph(graph, book, phaseOf, k, o);
  const inS = new Uint8Array(list.length);
  for (const i of placed.selected) inS[i] = 1;
  const scores: Record<string, number> = {};
  const inherited: Record<string, number> = {};
  for (let i = 0; i < list.length; i++) {
    if (phaseOf[i]! > k) continue;
    const s = book.score(i, inS, k, o.phaseVotes, o.ghosts);
    scores[ids[i]!] = s.score;
    inherited[ids[i]!] = s.inherited;
  }
  return {
    selected: placed.selected.map((i) => ids[i]!),
    scores,
    inherited,
    approximate: placed.approximate,
    branchPoints: placed.branchPoints,
    phase: k,
    maxPhase,
  };
}

type XYZ = readonly [number, number, number];

/** What the adapter reads of a Submission (40-vote-on-proposals/20-describe-a-submission.ts); the real type fits. */
export interface FeedSubmission {
  id: string;
  kind: "point" | "line";
  typeId: string;
  shape?: "circle" | "square";
  widthM: number;
  lengthM?: number;
  rotationDeg?: number;
  coords: readonly XYZ[];
  createdAt: number;
  phase?: number | null;
  votes: readonly { voterId: string; dir: number; phase?: number | null }[];
}

/** What the adapter reads of a Joint (GET /api/joints). */
export interface FeedJoint {
  id: string;
  members: readonly string[];
  votes: readonly { voterId: string; submissionId: string; phase?: number | null }[];
}

const phaseOr1 = (ph: number | null | undefined) => (typeof ph === "number" && ph >= 1 ? Math.floor(ph) : 1);

/** The adapter (pure): the feed and the joints to the algorithm's input. A missing phase reads as 1; userId is the
 *  vote's voterId; removal is changeOf(typeId)?.action === "remove"; hidden drawings (no + left) are still passed in,
 *  scoring ≤ 0. */
export function topInputOf(
  subs: readonly FeedSubmission[],
  joints: readonly FeedJoint[],
): { proposals: TopProposal[]; votes: TopVote[]; ghosts: TopGhost[] } {
  const proposals: TopProposal[] = [];
  const votes: TopVote[] = [];
  for (const s of subs) {
    proposals.push({
      id: s.id,
      createdAt: s.createdAt,
      phase: phaseOr1(s.phase),
      kind: s.kind,
      shape: s.shape,
      widthM: s.widthM,
      lengthM: s.lengthM,
      rotationDeg: s.rotationDeg,
      coords: s.coords,
      removal: changeOf(s.typeId)?.action === "remove",
      geometryKey: geometryKeyOf(s),
    });
    for (const v of s.votes) if (v.dir === 1 || v.dir === -1) votes.push({ userId: v.voterId, proposalId: s.id, dir: v.dir, phase: phaseOr1(v.phase) });
  }
  const ghosts: TopGhost[] = [];
  for (const j of joints) {
    for (const v of j.votes) ghosts.push({ userId: v.voterId, proposalId: v.submissionId, jointId: j.id, members: j.members, phase: phaseOr1(v.phase) });
  }
  return { proposals, votes, ghosts };
}

const keys = new WeakMap<object, { s: FeedSubmission; key: string }>();

/** Everything the footprint depends on, and nothing else (not the height, not the votes). Remembered per submission
 *  object while its geometry fields stay the same objects. */
export function geometryKeyOf(s: FeedSubmission): string {
  const had = keys.get(s);
  if (had && had.s.coords === s.coords && had.s.widthM === s.widthM && had.s.lengthM === s.lengthM && had.s.rotationDeg === s.rotationDeg && had.s.shape === s.shape && had.s.kind === s.kind) return had.key;
  const key = computeGeometryKey(s);
  keys.set(s, { s: { ...s }, key });
  return key;
}

function computeGeometryKey(s: Pick<FeedSubmission, "kind" | "shape" | "widthM" | "lengthM" | "rotationDeg" | "coords">): string {
  let k = `${s.kind}|${s.shape ?? ""}|${s.widthM}|${s.lengthM ?? ""}|${s.rotationDeg ?? 0}|`;
  for (const c of s.kind === "point" ? s.coords.slice(0, 1) : s.coords) k += `${c[0]},${c[1]};`;
  return k;
}
