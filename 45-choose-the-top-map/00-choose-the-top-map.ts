// The front door of 45-choose-the-top-map: which proposals the map shows. Proposals compete for space; the most
// voted that fit together win, phase by phase, and a joint vote counts once a fellow member is in (plan section 5,
// contract section 5). Pure: no DOM, and the same answer for any input order.
//
//   import { chooseTopMap, topInputOf, OverlapTable } from "@choose-the-top-map/00-choose-the-top-map";
//   const overlaps = new OverlapTable();                       // keep it: later runs measure only what changed
//   const { proposals, votes, ghosts } = topInputOf(submissions, joints);
//   const top = chooseTopMap(proposals, votes, ghosts, { ...switches, overlaps });

import type { ResolvedOptions, TopGhost, TopOptions, TopProposal, TopResult, TopVote } from "./05-define-the-contract";
import { DEFAULT_TOP_OPTIONS, conflictRulesOf } from "./05-define-the-contract";
import { OverlapTable } from "./10-measure-the-overlaps";
import { VoteBook } from "./20-count-the-votes";
import { chooseOnGraph } from "./30-place-the-proposals";
import { changeOf } from "../40-vote-on-proposals/20-describe-a-submission";
import { nameOf } from "../40-vote-on-proposals/10-define-proposal-types";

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
    removalsExempt: opts.removalsExempt ?? DEFAULT_TOP_OPTIONS.removalsExempt,
    pathsAndObjectsCompete: opts.pathsAndObjectsCompete ?? DEFAULT_TOP_OPTIONS.pathsAndObjectsCompete,
    removalsOnlyAmongThemselves: opts.removalsOnlyAmongThemselves ?? DEFAULT_TOP_OPTIONS.removalsOnlyAmongThemselves,
    sameNamesCompete: opts.sameNamesCompete ?? DEFAULT_TOP_OPTIONS.sameNamesCompete,
    downvotedBlock: opts.downvotedBlock ?? DEFAULT_TOP_OPTIONS.downvotedBlock,
  };
  const table = opts.overlaps ?? shared;

  // one copy per id, in canonical order: createdAt, then id
  const byId = new Map<string, TopProposal>();
  // (callers pass one copy per id; should one arrive twice, the newer createdAt wins, then the one given later)
  for (const p of proposals) {
    const had = byId.get(p.id);
    if (!had || p.createdAt >= had.createdAt) byId.set(p.id, p);
  }
  const viewer = opts.viewerId !== undefined;
  const all = [...byId.values()];
  let end = 0;
  for (const p of all) end = Math.max(end, (p.phase ?? 0) + 1);
  for (const v of votes) end = Math.max(end, v.phase);
  for (const g of ghosts) end = Math.max(end, g.phase);
  const viewed = Math.max(0, Math.floor(opts.phase ?? end));
  const list = viewer ? all.filter(p => p.authorId === opts.viewerId || opts.viewerOwnIds?.includes(p.id) || (p.phase ?? 0) < viewed) : all;
  if (viewer) { o.phases = "pool"; o.phaseVotes = "upto"; }
  const before = (a: TopProposal, b: TopProposal) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // the feed arrives ordered by created_at (45-keep-the-votes.py), so usually there is nothing to sort
  let sorted = true;
  for (let i = 1; i < list.length && sorted; i++) if (before(list[i - 1]!, list[i]!) > 0) sorted = false;
  if (!sorted) list.sort(before);
  const ids = list.map((p) => p.id);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const phaseOf = list.map((p) => viewer ? Math.min(viewed, Math.max(0, p.phase ?? 0)) : (typeof p.phase === "number" && p.phase >= 0 ? Math.floor(p.phase) : 1));

  const graph = table.conflictGraph(list, index, o.theta, conflictRulesOf(o));

  const book = new VoteBook(ids, votes, ghosts, index);
  let maxPhase = 1;
  let wanted = 1;
  // the viewer's turn sets both the phase shown and the last one (below): nothing here to look for
  if (!viewer) for (let i = 0; i < list.length; i++) {
    if (phaseOf[i]! > maxPhase) maxPhase = phaseOf[i]!;
    if (phaseOf[i]! > wanted && book.someoneIsFor(i)) wanted = phaseOf[i]!;
  }
  // A vote's phase is its voter's phase when cast, so the last phase there is reaches as far as the latest vote (plain or joint)
  // on a proposal that is there: a vote past every proposal's phase counts from its own phase on, and the map must reach it.
  const phaseOfVote = (v: { proposalId: string; phase: number }) => (typeof v.phase === "number" && v.phase >= 1 ? Math.floor(v.phase) : 1);
  if (!viewer) for (const v of votes) if (index.has(v.proposalId) && phaseOfVote(v) > maxPhase) maxPhase = phaseOfVote(v);
  if (!viewer) for (const g of ghosts) if (index.has(g.proposalId) && phaseOfVote(g) > maxPhase) maxPhase = phaseOfVote(g);
  // A phase past the last holds the same proposals, so only the label would differ: stop at maxPhase.
  const k = viewer ? viewed : Math.min(maxPhase, opts.phase !== undefined && Number.isFinite(opts.phase) ? Math.max(0, Math.floor(opts.phase)) : wanted);
  if (viewer) maxPhase = Math.max(end, viewed);

  const placed = chooseOnGraph(graph, book, phaseOf, k, o, o.downvotedBlock ? null : downvotedIn(book));
  const inS = new Uint8Array(list.length);
  for (const i of placed.selected) inS[i] = 1;
  const scores: Record<string, number> = {};
  const inherited: Record<string, number> = {};
  for (let i = 0; i < list.length; i++) {
    if (phaseOf[i]! > k) continue;
    const s = book.score(i, inS, k, o.phaseVotes, inS[i] ? "always" : o.ghosts);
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

/** Which proposals yield (05, DOWNVOTED_PROPOSALS_BLOCK): the downvoted ones. Null when none is. */
function downvotedIn(book: VoteBook): Uint8Array | null {
  let out: Uint8Array | null = null;
  for (let i = 0; i < book.n; i++) if (book.downvoted(i)) (out ??= new Uint8Array(book.n))[i] = 1;
  return out;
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
  authorId?: string;
  phase?: number | null;
  votes: readonly { voterId: string; dir: number; phase?: number | null }[];
}

/** What the adapter reads of a Joint (GET /api/joints). */
export interface FeedJoint {
  id: string;
  members: readonly string[];
  votes: readonly { voterId: string; submissionId: string; phase?: number | null }[];
}

const phaseOr1 = (ph: number | null | undefined) => (typeof ph === "number" && ph >= 0 ? Math.floor(ph) : 0);

/** The adapter (pure): the feed and the joints to the algorithm's input. A missing phase reads as 0; userId is the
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
      authorId: s.authorId,
      createdAt: s.createdAt,
      phase: phaseOr1(s.phase),
      kind: s.kind,
      shape: s.shape,
      widthM: s.widthM,
      lengthM: s.lengthM,
      rotationDeg: s.rotationDeg,
      coords: s.coords,
      name: nameOf(s).toLowerCase(),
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

/** Everything the footprint depends on, and nothing else (not the height, not the votes). Built each time: a path
 *  edited in place must not keep its old key. */
export function geometryKeyOf(s: Pick<FeedSubmission, "kind" | "shape" | "widthM" | "lengthM" | "rotationDeg" | "coords">): string {
  let k = `${s.kind}|${s.shape ?? ""}|${s.widthM}|${s.lengthM ?? ""}|${s.rotationDeg ?? 0}|`;
  for (const c of s.kind === "point" ? s.coords.slice(0, 1) : s.coords) k += `${c[0]},${c[1]};`;
  return k;
}
