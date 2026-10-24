// What a drawing becomes once it has a type: a Submission (the contract shared
// with 50-find-hotspots), plus the store that keeps them and their votes.
import { z } from "zod";
import type { Kind, Shape } from "./10-define-proposal-types";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";

export type { Kind, Shape, XYZ };

export interface Vote { voterId: string; dir: 1 | -1 }

export interface Submission {
  id: string;
  kind: Kind;
  typeId: string;
  widthM: number;          // line width, or point diameter/side
  shape?: Shape;           // points only
  color: string;
  coords: XYZ[];           // point: one; line: the densified surface path, local metres (z = surface height)
  waypoints?: XYZ[];       // line: the clicked dots
  authorId: string;
  votes: Vote[];
  createdAt: number;
  /** The author's annotation ("shade for the bus stop", "cafe here"). */
  note?: string | null;
  /** Points: how far the shape and its object are turned, degrees clockwise from north. */
  rotationDeg?: number;
  /** A "create your own" proposal's name ("Reading garden"). */
  label?: string | null;
}

const xyz = z.tuple([z.number(), z.number(), z.number()]);
/** A Submission as the votes API sends it (50-serve-the-votes.py's SubmissionOut): nulls for the
 *  absent shape, waypoints, note, rotation and name. Parsing turns the nulls into the optional fields above. */
export const submissionSchema: z.ZodType<Submission, z.ZodTypeDef, unknown> = z.object({
  id: z.string(),
  kind: z.enum(["point", "line"]),
  typeId: z.string(),
  widthM: z.number(),
  shape: z.enum(["circle", "square"]).nullish().transform((v) => v ?? undefined),
  color: z.string(),
  coords: z.array(xyz).min(1),
  waypoints: z.array(xyz).nullish().transform((v) => v ?? undefined),
  authorId: z.string(),
  votes: z.array(z.object({ voterId: z.string(), dir: z.union([z.literal(1), z.literal(-1)]) })),
  createdAt: z.number(),
  note: z.string().nullish(),
  rotationDeg: z.number().nullish().transform((v) => v ?? undefined),
  label: z.string().nullish(),
});

export interface SubmissionStore {
  list(): Promise<Submission[]>;
  add(s: Submission): Promise<Submission>;
  update(s: Submission): Promise<Submission>;
  remove(id: string): Promise<void>;
  vote(id: string, voterId: string, dir: 1 | -1 | 0): Promise<Submission>;
}

export function netVotes(s: Submission): number {
  return s.votes.reduce((n, v) => n + v.dir, 0);
}

/** Whether a drawing stands on the map: someone (at first its author, whose + places it) is for it. A drawing
 *  whose last + is taken back is hidden from the map and the hotspots, but kept (the rail and exports list it). */
export function hasSupport(s: { votes: readonly { dir: number }[] }): boolean {
  return s.votes.some((v) => v.dir === 1);
}

export function newId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** In-memory store (used until the API store of M4 is wired, and in tests). */
export class MemoryStore implements SubmissionStore {
  private subs = new Map<string, Submission>();
  async list() { return [...this.subs.values()]; }
  async add(s: Submission) { this.subs.set(s.id, s); return s; }
  async update(s: Submission) { if (!this.subs.has(s.id)) throw new Error("unknown submission"); this.subs.set(s.id, s); return s; }
  async remove(id: string) { this.subs.delete(id); }
  async vote(id: string, voterId: string, dir: 1 | -1 | 0) {
    const s = this.subs.get(id);
    if (!s) throw new Error("unknown submission");
    const votes = s.votes.filter((v) => v.voterId !== voterId);
    if (dir !== 0) votes.push({ voterId, dir });
    const next = { ...s, votes };
    this.subs.set(id, next);
    return next;
  }
}
