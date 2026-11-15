// What a drawing becomes once it has a type: a Submission (the contract shared
// with 50-find-hotspots), plus the store that keeps them and their votes.
import { z } from "zod";
import type { Kind, Shape } from "./10-define-proposal-types";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";

export type { Kind, Shape, XYZ };

export interface Vote {
  voterId: string;
  dir: 1 | -1;
  /** What to call the voter (filled in by 35-name-the-voter.ts's NamedStore; absent from the API). */
  name?: string;
}

/** The kinds of things already on the board that a proposal can be about (30-draw-proposals/65-pick-what-is-there.ts
 *  finds them): the scanned and census trees, the courts (tennis, basketball, pitches), playgrounds, plazas, the
 *  walk paths (OpenStreetMap's footways) and the roads (its driveable ways, which are closed to cars, never moved), and
 *  the buildings inside a park area (its comfort stations, Parks buildings and monuments: removed, never moved). */
export const EXISTING_KINDS = ["tree", "court", "playground", "plaza", "path", "road", "building"] as const;
export type ExistingKind = (typeof EXISTING_KINDS)[number];
export type XY = [number, number];

/** Where a thing that is there stands: its centre and the radius of a circle of its area (what the heat stamps), and
 *  its real outline when it has one: an area's ring, or a walk path's line (its radius is then half its width). Open to a
 *  third shape (a turned rectangle) when the courts need it. */
export interface ExistingFootprint { x: number; y: number; radiusM: number; ring?: XY[]; path?: XY[] }
/** A thing already on the board, as a change proposal carries it: what it is, a stable id, and where it stands. */
export interface Existing { kind: ExistingKind; id: string; footprint: ExistingFootprint }

export interface Submission {
  id: string;
  kind: Kind;
  typeId: string;
  widthM: number;          // line width, or point diameter/side (a rectangle's X extent, across its turned frame)
  /** A rectangle: a square's length along its turned Y axis (absent, or equal to widthM, is a square; a circle ignores it). */
  lengthM?: number;
  shape?: Shape;           // points only
  color: string;
  coords: XYZ[];           // point: one; line: the densified surface path, local metres (z = surface height)
  waypoints?: XYZ[];       // line: the clicked dots
  authorId: string;
  /** What to call the author: their chosen name or the anonymous default (35-name-the-voter.ts). */
  authorName?: string;
  votes: Vote[];
  createdAt: number;
  /** The author's annotation ("shade for the bus stop", "cafe here"). */
  note?: string | null;
  /** Points: how far the shape and its object are turned, degrees clockwise from north. */
  rotationDeg?: number;
  /** A "create your own" proposal's name ("Reading garden"). */
  label?: string | null;
  /** Someone besides its author has voted on it: the API says so by device (absent from older APIs and the memory
   *  store; see othersVoted). The author may still change it. */
  othersVoted?: boolean;
  /** The drawing this one was made from: someone else's, changed by this one's author and saved as theirs (a fork). */
  forkedFrom?: string;
  /** A change to what's there (`remove-<kind>`, `move-<kind>`): the thing it is about. A removal's coords are the thing's;
   *  a move's coords are where the thing would go. */
  existing?: Existing;
  /** A move: where the thing stands today (the centre of its footprint, with the surface height). */
  from?: XYZ;
}

/** What a change proposal's type says: the action and the kind of thing, or null for every other type. */
export function changeOf(typeId: string): { action: "remove" | "move"; kind: ExistingKind } | null {
  const m = /^(remove|move)-([a-z]+)$/.exec(typeId);
  if (!m || !(EXISTING_KINDS as readonly string[]).includes(m[2]!)) return null;
  if (m[1] === "move" && (m[2] === "road" || m[2] === "building")) return null; // a road is closed to cars (remove-road), a building removed: neither is moved
  return { action: m[1] as "remove" | "move", kind: m[2] as ExistingKind };
}
/** Whether a drawing is a change to what's there (by its type: the `existing` block must then be with it). */
export function isChange(s: { typeId: string }): boolean { return changeOf(s.typeId) !== null; }

const xyz = z.tuple([z.number(), z.number(), z.number()]);
const xy = z.tuple([z.number(), z.number()]);
const absent = <T>(v: T | null | undefined): T | undefined => v ?? undefined;
export const existingSchema: z.ZodType<Existing, z.ZodTypeDef, unknown> = z.object({
  kind: z.enum(EXISTING_KINDS),
  id: z.string().min(1),
  footprint: z.object({ x: z.number(), y: z.number(), radiusM: z.number().positive(), ring: z.array(xy).nullish().transform(absent), path: z.array(xy).nullish().transform(absent) })
    .transform((f) => ({ x: f.x, y: f.y, radiusM: f.radiusM, ...(f.ring ? { ring: f.ring } : {}), ...(f.path ? { path: f.path } : {}) })),
});
/** A Submission as the votes API sends it (50-serve-the-votes.py's SubmissionOut): nulls for the
 *  absent shape, waypoints, note, rotation, name, existing thing and from, and the author's and voters' names when it carries them. Parsing turns the nulls into the optional fields above. */
export const submissionSchema: z.ZodType<Submission, z.ZodTypeDef, unknown> = z.object({
  id: z.string(),
  kind: z.enum(["point", "line"]),
  typeId: z.string(),
  widthM: z.number(),
  lengthM: z.number().positive().nullish().transform((v) => v ?? undefined),
  shape: z.enum(["circle", "square"]).nullish().transform((v) => v ?? undefined),
  color: z.string(),
  coords: z.array(xyz).min(1),
  waypoints: z.array(xyz).nullish().transform((v) => v ?? undefined),
  authorId: z.string(),
  authorName: z.string().nullish().transform((v) => v ?? undefined),
  votes: z.array(z.object({ voterId: z.string(), dir: z.union([z.literal(1), z.literal(-1)]), name: z.string().nullish().transform((v) => v ?? undefined) })),
  createdAt: z.number(),
  note: z.string().nullish(),
  rotationDeg: z.number().nullish().transform((v) => v ?? undefined),
  label: z.string().nullish(),
  othersVoted: z.boolean().nullish().transform((v) => v ?? undefined),
  forkedFrom: z.string().nullish().transform((v) => v ?? undefined),
  existing: existingSchema.nullish().transform(absent),
  from: xyz.nullish().transform(absent),
});

export interface SubmissionStore {
  list(): Promise<Submission[]>;
  /** Save a new drawing, with its author's + in the same write. */
  add(s: Submission): Promise<Submission>;
  update(s: Submission): Promise<Submission>;
  remove(id: string): Promise<void>;
  vote(id: string, voterId: string, dir: 1 | -1 | 0): Promise<Submission>;
}

/** A place's extent along its turned Y axis: a square's lengthM (a rectangle), else its width (a circle, a square). */
export function lengthOf(s: { widthM: number; lengthM?: number; shape?: Shape }): number {
  return s.shape === "square" && s.lengthM ? s.lengthM : s.widthM;
}

export function netVotes(s: { readonly votes: readonly { readonly dir: number }[] }): number {
  return s.votes.reduce((n, v) => n + v.dir, 0);
}

/** Whether a drawing stands on the map: someone (at first its author, whose + places it) is for it. A drawing
 *  whose last + is taken back is hidden from the map and the hotspots, but kept (the rail and exports list it). */
export function hasSupport(s: { votes: readonly { dir: number }[] }): boolean {
  return s.votes.some((v) => v.dir === 1);
}

/** Whether someone besides its author has voted on a drawing, either way. The API's word when it gives one; else the
 *  votes' ids against the author's own counting id (the id their own vote carries). */
export function othersVoted(s: Pick<Submission, "votes" | "othersVoted">, authorVoterId: string): boolean {
  return s.othersVoted ?? s.votes.some((v) => v.voterId !== authorVoterId);
}

export function newId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** In-memory store (used until the API store of M4 is wired, and in tests). Like the API it saves a new drawing with
 *  its author's + (here the author's votes carry the author's id). */
export class MemoryStore implements SubmissionStore {
  private subs = new Map<string, Submission>();
  async list() { return [...this.subs.values()]; }
  async add(s: Submission) {
    const next = { ...s, votes: [...s.votes.filter((v) => v.voterId !== s.authorId), { voterId: s.authorId, dir: 1 as const }] };
    this.subs.set(s.id, next);
    return next;
  }
  async update(s: Submission) {
    const had = this.subs.get(s.id);
    if (!had) throw new Error("unknown submission");
    const next = { ...s, votes: had.votes };
    this.subs.set(s.id, next);
    return next;
  }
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
