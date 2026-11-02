// Turn raw submissions into clean, canonically ordered items: one per usable
// submission, sorted by id, with its net vote per voter, its weight, and the
// geometry the later steps need. Canonical order is what makes every later sum
// (and so every output byte) independent of the order the caller passed.

import type { HotspotOptions, Submission, XYZ } from "./05-define-the-contract";
import { resample, simplify, hyp } from "./07-measure-geometry";

export interface Item {
  sub: Submission;
  /** Position in the canonical (id-sorted) list. */
  idx: number;
  /** Half the brush width (point radius / half-side, or line half-width), metres. */
  half: number;
  widthM: number;
  /** max(heatFloor, 1 + voteWeight · (up − down)), times the submission's fade (1 unless it is ramping in). A removal:
   *  voteWeight · its remove lead (author counted), times the fade, never floored. */
  weight: number;
  /** Net votes with authoring as +1: what the cluster label shows ("Add tree +5"). A removal: its remove lead. */
  net: number;
  /** The submission's family (its typeId when it names none). */
  familyId: string;
  /** Each voter's net direction on this submission (sum of their entries, signed), author excluded. */
  voters: Map<string, 1 | -1>;
  /** Points: the centre. Lines: the first coordinate. */
  x: number;
  y: number;
  z: number;
  /** Lines only: resampled every lineSampleM, and simplified for painting. */
  samples?: XYZ[];
  painted?: XYZ[];
  lengthM?: number;
}

const MIN_WIDTH_M = 0.05;
/** Wider than any street proposal (the app's own limits are 30–40 m); stops one typo from coarsening the heat grid and widening every neighbour search. */
const MAX_WIDTH_M = 100;

function finite(c: XYZ): boolean {
  return Number.isFinite(c[0]) && Number.isFinite(c[1]) && Number.isFinite(c[2] ?? 0);
}

export function netVoters(sub: Submission, withAuthor = false): Map<string, 1 | -1> {
  const net = new Map<string, number>();
  for (const v of sub.votes ?? []) {
    if ((!withAuthor && v.voterId === sub.authorId) || (v.dir !== 1 && v.dir !== -1)) continue;
    net.set(v.voterId, (net.get(v.voterId) ?? 0) + v.dir);
  }
  const out = new Map<string, 1 | -1>();
  for (const [k, n] of [...net].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (n !== 0) out.set(k, n > 0 ? 1 : -1);
  }
  return out;
}

/** Duplicate ids keep the most recent createdAt (then the larger JSON, for a total order) and are listed in duplicateIds.
 *  A removal whose remove lead is not positive is listed in skippedIds. */
export function weighSubmissions(
  subs: Submission[],
  o: HotspotOptions,
): { items: Item[]; skippedIds: string[]; duplicateIds: string[] } {
  const skipped: string[] = [];
  const duplicates = new Set<string>();
  const byId = new Map<string, Submission>();
  for (const s of subs) {
    const prev = byId.get(s.id);
    if (!prev) {
      byId.set(s.id, s);
      continue;
    }
    duplicates.add(s.id);
    const newer = s.createdAt > prev.createdAt || (s.createdAt === prev.createdAt && JSON.stringify(s) > JSON.stringify(prev));
    if (newer) byId.set(s.id, s);
  }
  const ids = [...byId.keys()].sort();
  const items: Item[] = [];
  for (const id of ids) {
    const sub = byId.get(id)!;
    const coords = (sub.coords ?? []).filter(finite).map((c) => [c[0], c[1], c[2] ?? 0] as XYZ);
    const widthM = Number.isFinite(sub.widthM) ? Math.min(MAX_WIDTH_M, Math.max(MIN_WIDTH_M, sub.widthM)) : MIN_WIDTH_M;
    const voters = netVoters(sub);
    let net = 0;
    for (const d of voters.values()) net += d;
    const fade = o.fade?.[id];
    const faded = fade === undefined ? 1 : Math.min(1, Math.max(0, fade));
    // A removal weighs only by its remove lead over every voter (its author too), and is dropped while keep leads or ties.
    let lead = 0;
    if (sub.removal) for (const d of netVoters(sub, true).values()) lead += d;
    if (sub.removal && lead <= 0) {
      skipped.push(id);
      continue;
    }
    const weight = sub.removal ? o.voteWeight * lead * faded : Math.max(o.heatFloor, 1 + o.voteWeight * net) * faded;
    const base = { sub, idx: items.length, half: widthM / 2, widthM, weight, net: sub.removal ? lead : 1 + net, familyId: sub.familyId || sub.typeId, voters };
    if (sub.kind === "point") {
      if (coords.length < 1) {
        skipped.push(id);
        continue;
      }
      const [x, y, z] = coords[0]!;
      items.push({ ...base, x, y, z });
    } else if (sub.kind === "line") {
      const distinct = coords.filter((c, i) => i === 0 || c[0] !== coords[i - 1]![0] || c[1] !== coords[i - 1]![1]);
      if (distinct.length < 2) {
        skipped.push(id);
        continue;
      }
      const samples = resample(distinct, o.lineSampleM);
      // Heat is painted at cell resolution, so detail under half a cell is invisible there.
      const painted = simplify(distinct, o.cellM / 2);
      let lengthM = 0;
      for (let i = 1; i < samples.length; i++) lengthM += hyp(samples[i]![0] - samples[i - 1]![0], samples[i]![1] - samples[i - 1]![1]);
      items.push({ ...base, x: distinct[0]![0], y: distinct[0]![1], z: distinct[0]![2], samples, painted, lengthM });
    } else {
      skipped.push(id);
    }
  }
  return { items, skippedIds: skipped.sort(), duplicateIds: [...duplicates].sort() };
}
