// The areas of the map that hold proposals, for the suggestions ("go to another part of the map with proposals": 67
// offers it when nothing is in view). 50-find-proposal-areas carves the places proposals gather; this tags each
// proposal with its type's family (and a removal as one), runs the finder over what is on the map, and keeps the answer
// while the proposals and their votes are the same, because the suggestions look at the map several times a second.
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { changeOf, hasSupport } from "@vote-on-proposals/20-describe-a-submission";
import { familyOf } from "@vote-on-proposals/12-group-the-types";
import { findAreas, type Area } from "@find-areas/00-find-areas";

/** What the finder gets: each proposal with its type's family ("other" for an unresolved create-your-own), and a removal
 *  marked as one (the finder weighs it by its remove lead and drops it while keep leads or ties). One with no + (a
 *  removal made by a keep, a drawing whose last + was taken back) is dropped here: nobody is for it. */
export function withFamilies(subs: readonly Submission[]): (Submission & { familyId: string; removal?: true })[] {
  return subs.filter(hasSupport).map((s) => ({ ...s, familyId: familyOf(s.typeId).id, ...(changeOf(s.typeId)?.action === "remove" ? { removal: true as const } : {}) }));
}

/** The area of the map a bounds box covers, as the finder takes it (metres). */
export interface AreaBounds { minX: number; minY: number; maxX: number; maxY: number }

/** What changes an area: the proposals, where, what type, who is for or against each. */
const signatureOf = (subs: readonly Submission[]) =>
  subs.map((s) => `${s.id}|${s.typeId}|${s.coords.length}|${s.widthM}|${s.votes.map((v) => `${v.voterId}${v.dir}`).join(",")}`).join(";");

export class AreasOf {
  private signature: string | null = null;
  private areas: Area[] = [];
  constructor(private readonly bounds: AreaBounds, private readonly cellM = 2) {}

  /** The areas of these proposals, as many as the map holds; the last answer again while nothing that matters changed. */
  of(subs: readonly Submission[]): Area[] {
    const signature = signatureOf(subs);
    if (signature === this.signature) return this.areas;
    this.signature = signature;
    const rows = withFamilies(subs);
    this.areas = rows.length ? findAreas(rows, { cellM: this.cellM, bounds: this.bounds }).areas : [];
    return this.areas;
  }
}
