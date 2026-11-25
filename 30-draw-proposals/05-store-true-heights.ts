// The heights a drawing is stored with are the measured ones; the page draws the ground stretched (20-show-the-ground/
// 19-exaggerate-the-heights). Every height a drawing carries (its coords, its waypoints, a move's `from`) is moved by
// what the stretch moved the ground there as it comes from the store, and back as it goes to it, so the database, the
// exports and a page drawn at another stretch (Riverside's, or an older build) agree, and a path over a deck stays on
// it. `lift` is that move at a local point, a function of x and y only, so the two directions undo each other exactly.
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import type { InsteadPair, Submission, SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";

export type Lift = (x: number, y: number) => number;

const moved = (p: XYZ, lift: Lift, sign: 1 | -1): XYZ => [p[0], p[1], p[2] + sign * lift(p[0], p[1])];

/** A drawing with each of its heights moved by `sign` · lift. */
export function liftTheDrawing(s: Submission, lift: Lift, sign: 1 | -1): Submission {
  const out: Submission = { ...s, coords: s.coords.map((p) => moved(p, lift, sign)) };
  if (s.waypoints) out.waypoints = s.waypoints.map((p) => moved(p, lift, sign));
  if (s.from) out.from = moved(s.from, lift, sign);
  return out;
}

/** The store as the page sees it: drawn heights in, measured heights out. The store itself when nothing is lifted. */
export function storeTrueHeights(store: SubmissionStore, lift: Lift | null): SubmissionStore {
  if (!lift) return store;
  const shown = (s: Submission) => liftTheDrawing(s, lift, 1), stored = (s: Submission) => liftTheDrawing(s, lift, -1);
  const pair = (p: InsteadPair): InsteadPair => ({ ...p, mine: shown(p.mine), target: shown(p.target) });
  const out: SubmissionStore = {
    joints: () => store.joints(),
    saveJoint: (members) => store.saveJoint(members),
    voteJoint: (jointId, ids, dir) => store.voteJoint(jointId, ids, dir),
    instead: (mine, target) => store.instead(mine, target).then(pair),
    undoInstead: (mine, target) => store.undoInstead(mine, target).then(pair),
    me: () => store.me(),
    list: () => store.list().then((l) => l.map(shown)),
    add: (s) => store.add(stored(s)).then(shown),
    update: (s) => store.update(stored(s)).then(shown),
    remove: (id) => store.remove(id),
    vote: (id, voterId, dir) => store.vote(id, voterId, dir).then(shown),
    adminDelete: (id) => store.adminDelete(id),
    adminRestore: (id) => store.adminRestore(id).then(shown),
  };
  if (store.placement) { const placement = store.placement.bind(store); out.placement = (id, active) => placement(id, active).then((r) => ({ ...r, submission: shown(r.submission) })); }
  if (store.link) { const link = store.link.bind(store); out.link = (mine, target) => link(mine, target).then((r) => ({ ...r, mine: shown(r.mine), target: shown(r.target) })); }
  return out;
}
