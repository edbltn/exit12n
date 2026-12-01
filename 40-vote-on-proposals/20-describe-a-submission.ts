// What a drawing becomes once it has a type: a Submission (the contract shared
// with 50-find-proposal-areas), plus the store that keeps them and their votes.
import { z } from "zod";
import type { Kind, Shape } from "./10-define-proposal-types";
import { typeColor } from "./12-group-the-types";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";

export type { Kind, Shape, XYZ };

export interface Vote {
  /** Explicit non-human support, stored separately from residents’ votes. */
  systemSeed?: { source: string };
  voterId: string;
  dir: 1 | -1;
  phase?: number;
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
  /** Linked support remains a proposal even before any of these votes are cast. */
  conditionalVotes?: number;
  phase?: number;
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
  conditionalVotes: z.number().int().nonnegative().optional(),
  votes: z.array(z.object({ systemSeed: z.object({ source: z.string().url() }).nullish().transform(absent), voterId: z.string(), dir: z.union([z.literal(1), z.literal(-1)]), phase: z.number().int().nullish().transform(absent), name: z.string().nullish().transform((v) => v ?? undefined) })),
  phase: z.number().int().nullish().transform(absent),
  createdAt: z.number(),
  note: z.string().nullish(),
  rotationDeg: z.number().nullish().transform((v) => v ?? undefined),
  label: z.string().nullish(),
  othersVoted: z.boolean().nullish().transform((v) => v ?? undefined),
  forkedFrom: z.string().nullish().transform((v) => v ?? undefined),
  existing: existingSchema.nullish().transform(absent),
  from: xyz.nullish().transform(absent),
}).transform((s) => ({ ...s, color: typeColor(s.typeId) })); // a row saved under the families' colours is drawn in its group's (2026-11-23)

export interface JointVote { voterId: string; submissionId: string; phase?: number }
export interface Joint { id: string; members: string[]; votes: JointVote[] }
/** Who I am to the API. `admin`: the server takes me for an admin (a signed-in account whose verified Google address is
 *  on its list); `email`: my own kept address, if any; `votes`: the proposals I have a live + or − on, direct or joint. */
export interface Me { placementIds?: string[]; authorId: string; countingId: string; userId: string; phase: number; placements: number; signedIn: boolean; name: string | null; admin: boolean; email: string | null; votes: number }
export interface InsteadPair { mine: Submission; target: Submission }
export const jointSchema: z.ZodType<Joint, z.ZodTypeDef, unknown> = z.object({
  id: z.string(), members: z.array(z.string()), votes: z.array(z.object({
    voterId: z.string(), submissionId: z.string(), phase: z.number().int().nullish().transform(absent),
  })),
});
export const meSchema: z.ZodType<Me, z.ZodTypeDef, unknown> = z.object({
  placementIds: z.array(z.string()).optional(),
  authorId: z.string(), countingId: z.string(), userId: z.string(), phase: z.number().int(),
  placements: z.number().int(), signedIn: z.boolean(), name: z.string().nullable(),
  // admin mode (contract 2): an API from before it says none of these, and that is nobody's admin
  admin: z.boolean().default(false), email: z.string().nullable().default(null), votes: z.number().int().default(0),
});
/** The joint whose members are exactly these ids (any order), or null. */
export function jointOf(joints: readonly Joint[], ids: readonly string[]): Joint | null {
  const members = [...new Set(ids)].sort();
  return joints.find(j => j.members.length === members.length && [...j.members].sort().every((id, i) => id === members[i])) ?? null;
}

export interface SubmissionStore {
  joints(): Promise<Joint[]>;
  saveJoint(members: readonly string[]): Promise<Joint>;
  placement?(id: string, active: boolean): Promise<{ submission: Submission; phase: number }>;
  link?(mineId: string, targetId: string): Promise<InsteadPair & { joint: Joint }>;
  voteJoint(jointId: string, submissionIds: readonly string[], dir: 1 | 0): Promise<Joint>;
  instead(mineId: string, targetId: string): Promise<InsteadPair>;
  undoInstead(mineId: string, targetId: string): Promise<InsteadPair>;
  me(): Promise<Me>;
  list(): Promise<Submission[]>;
  /** Save a new drawing, with its author's + in the same write. */
  add(s: Submission): Promise<Submission>;
  update(s: Submission): Promise<Submission>;
  remove(id: string): Promise<void>;
  vote(id: string, voterId: string, dir: 1 | -1 | 0): Promise<Submission>;
  /** Admin mode: remove anyone's proposal with its votes (the server keeps a copy). 403 for everyone but an admin. */
  adminDelete(id: string): Promise<void>;
  /** Admin mode: put back what `adminDelete` took, with every vote as it was. 409 when the id exists, 404 with no copy. */
  adminRestore(id: string): Promise<Submission>;
}

/** A place's extent along its turned Y axis: a square's lengthM (a rectangle), else its width (a circle, a square). */
export function lengthOf(s: { widthM: number; lengthM?: number; shape?: Shape }): number {
  return s.shape === "square" && s.lengthM ? s.lengthM : s.widthM;
}

export function netVotes(s: { readonly votes: readonly { readonly dir: number }[] }): number {
  return s.votes.reduce((n, v) => n + v.dir, 0);
}

/** Whether a drawing stands on the map: someone (at first its author, whose + places it) is for it. A drawing
 *  whose last + is taken back is hidden from the map, but kept (the rail and exports list it). */
export function hasSupport(s: { conditionalVotes?: number; votes: readonly { dir: number }[] }): boolean {
  return (s.conditionalVotes ?? 0) > 0 || s.votes.some((v) => v.dir === 1);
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
  private groups = new Map<string, Joint>();
  private counts = new Map<string, number>();
  private placed = new Map<string, Map<string, number>>();
  private originals = new Map<string, string>();
  private takes = new Map<string, { targetId: string; phase: number; previous?: Vote; active: boolean }>();
  /** What an admin removed, kept for restore: the proposal, the drawing its create is known by, who placed it at which
   *  phase, and the joint votes on it. */
  private removed = new Map<string, { sub: Submission; original?: string; placed: [user: string, phase: number][]; joint: [jointId: string, vote: Joint["votes"][number]][] }>();
  /** Whether this store's user is an admin (the API decides it by the account; here a test or a local page sets it). */
  admin = false;
  constructor(private userId?: string) {}
  private fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
  private phase(user: string) { return this.counts.get(user) ?? 0; }
  private row(id: string) { return this.subs.get(id) ?? this.fail(404, "unknown submission"); }
  private placements(user: string) {
    let rows = this.placed.get(user);
    if (!rows) { rows = new Map(); this.placed.set(user, rows); }
    return rows;
  }
  private drawing(s: Submission): string {
    // Server-owned properties never make a create retry a different drawing.
    const { conditionalVotes: _linked, votes: _votes, phase: _phase, othersVoted: _others, authorName: _name, createdAt: _createdAt, ...rest } = s;
    return JSON.stringify(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));
  }
  private undonePlacements = new Map<string, Vote | undefined>();
  async placement(id: string, active: boolean) {
    const user = this.userId ?? "memory", s = this.row(id);
    if (!this.placements(user).has(id)) this.fail(409, "not your placement");
    const undone = this.undonePlacements.has(id);
    if (active && undone) {
      const phase = this.phase(user), old = this.undonePlacements.get(id);
      this.undonePlacements.delete(id);
      this.counts.set(user, phase + 1);
      this.placements(user).set(id, phase);
      this.subs.set(id, { ...s, phase });
      this.cast(id, user, old?.dir ?? 0, phase);
    } else if (!active && !undone) {
      this.undonePlacements.set(id, s.votes.find(v => v.voterId === user));
      this.counts.set(user, Math.max(0, this.phase(user) - 1));
      this.cast(id, user, 0, this.phase(user));
    }
    return { submission: this.row(id), phase: this.phase(user) };
  }
  async me(): Promise<Me> {
    const id = this.userId ?? "memory";
    const voted = new Set([...this.subs.values()].filter(s => s.votes.some(v => v.voterId === id)).map(s => s.id));
    for (const j of this.groups.values()) for (const v of j.votes) if (v.voterId === id && this.subs.has(v.submissionId)) voted.add(v.submissionId);
    return { authorId: id, countingId: id, userId: id, phase: this.phase(id), placements: this.counts.get(id) ?? 0, placementIds: [...this.placements(id).keys()].filter(id => !this.undonePlacements.has(id)), signedIn: false, name: null, admin: this.admin, email: null, votes: voted.size };
  }
  async list() { return [...this.subs.values()]; }
  async add(s: Submission) {
    this.userId ??= s.authorId;
    const had = this.subs.get(s.id);
    if (had) {
      if (had.authorId === s.authorId && this.originals.get(s.id) === this.drawing(s)) return had;
      return this.fail(409, "submission id already used");
    }
    const phase = this.phase(s.authorId);
    const next = { ...s, phase, votes: [...s.votes.filter(v => v.voterId !== s.authorId), { voterId: s.authorId, dir: 1 as const, phase }] };
    if (changeOf(s.typeId)?.action !== "remove") {
      this.placements(s.authorId).set(s.id, phase);
      this.counts.set(s.authorId, phase + 1);
    }
    this.originals.set(s.id, this.drawing(s));
    this.subs.set(s.id, next);
    return next;
  }
  async update(s: Submission) {
    const had = this.row(s.id);
    if (had.authorId !== this.userId) this.fail(403, "not yours");
    const next = { ...s, votes: had.votes, phase: had.phase, authorId: had.authorId, createdAt: had.createdAt };
    this.subs.set(s.id, next);
    return next;
  }
  async remove(id: string) {
    if (this.row(id).authorId !== this.userId) this.fail(403, "not yours");
    this.subs.delete(id); this.originals.delete(id);
    for (const rows of this.placed.values()) rows.delete(id);
    for (const [jid, j] of this.groups) this.groups.set(jid, { ...j, votes: j.votes.filter(v => v.submissionId !== id) });
  }
  async adminDelete(id: string) {
    if (!this.admin) this.fail(403, "admins only");
    const sub = this.row(id), original = this.originals.get(id);
    const placed: [string, number][] = [...this.placed].flatMap(([user, rows]) => rows.has(id) ? [[user, rows.get(id)!] as [string, number]] : []);
    const joint: [string, Joint["votes"][number]][] = [...this.groups].flatMap(([jid, j]) => j.votes.filter(v => v.submissionId === id).map(v => [jid, v] as [string, Joint["votes"][number]]));
    this.removed.set(id, { sub, original, placed, joint });
    this.subs.delete(id); this.originals.delete(id);
    for (const rows of this.placed.values()) rows.delete(id);
    for (const [jid, j] of this.groups) this.groups.set(jid, { ...j, votes: j.votes.filter(v => v.submissionId !== id) });
  }
  async adminRestore(id: string) {
    if (!this.admin) this.fail(403, "admins only");
    if (this.subs.has(id)) this.fail(409, "a proposal with this id exists");
    const kept = this.removed.get(id) ?? this.fail(404, "nothing was removed under this id");
    this.removed.delete(id);
    this.subs.set(id, kept.sub);
    if (kept.original !== undefined) this.originals.set(id, kept.original);
    for (const [user, phase] of kept.placed) this.placements(user).set(id, phase);
    for (const [jid, vote] of kept.joint) { const j = this.groups.get(jid); if (j) this.groups.set(jid, { ...j, votes: [...j.votes, vote] }); }
    return kept.sub;
  }
  private cast(id: string, voterId: string, dir: 1 | -1 | 0, phase: number): Submission {
    const s = this.row(id), votes = s.votes.filter(v => v.voterId !== voterId);
    if (dir !== 0) votes.push({ voterId, dir, phase });
    const next = { ...s, votes }; this.subs.set(id, next); return next;
  }
  async vote(id: string, voterId: string, dir: 1 | -1 | 0) { return this.cast(id, voterId, dir, this.phase(voterId)); }
  async joints() { return [...this.groups.values()]; }
  async saveJoint(ids: readonly string[]): Promise<Joint> {
    const members = [...new Set(ids)].sort();
    if (members.length < 2 || members.length > 50 || members.some(id => !this.subs.has(id))) this.fail(400, "a joint needs 2 to 50 existing members");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(members.join("\n")));
    const id = "j" + [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    // Check again after the asynchronous digest (another caller or a deletion may have run).
    if (members.some(sid => !this.subs.has(sid))) this.fail(400, "unknown member");
    const joint = this.groups.get(id) ?? { id, members, votes: [] };
    this.groups.set(id, joint); return joint;
  }
  async voteJoint(jointId: string, ids: readonly string[], dir: 1 | 0): Promise<Joint> {
    const joint = this.groups.get(jointId) ?? this.fail(404, "unknown joint");
    if (ids.some(id => !joint.members.includes(id) || !this.subs.has(id))) this.fail(400, "unknown joint member");
    const userId = this.userId ?? "memory", votes = [...joint.votes];
    for (const id of new Set(ids)) {
      const index = votes.findIndex(v => v.voterId === userId && v.submissionId === id);
      if (dir === 0 && index >= 0) votes.splice(index, 1);
      else if (dir === 1 && index < 0) votes.push({ voterId: userId, submissionId: id, phase: this.phase(userId) });
    }
    const next = { ...joint, votes }; this.groups.set(jointId, next);
    for (const id of ids) {
      const users = new Set([...this.groups.values()].flatMap(j => j.votes.filter(v => v.submissionId === id).map(v => v.voterId)));
      this.subs.set(id, { ...this.row(id), conditionalVotes: users.size });
    }
    return next;
  }
  async link(mineId: string, targetId: string): Promise<InsteadPair & { joint: Joint }> {
    const { mine } = this.pair(mineId, targetId), user = this.userId ?? "memory";
    if (mineId === targetId) this.fail(400, "choose another proposal");
    if (mine.authorId !== user) this.fail(409, "only your own proposal can be linked this way");
    const joint = await this.saveJoint([mineId, targetId]);
    const voted = await this.voteJoint(joint.id, joint.members, 1);
    for (const id of joint.members) this.cast(id, user, 0, this.phase(user));
    for (const id of joint.members) {
      const users = new Set([...this.groups.values()].flatMap(j => j.votes.filter(v => v.submissionId === id).map(v => v.voterId)));
      this.subs.set(id, { ...this.row(id), conditionalVotes: users.size });
    }
    return { ...this.pair(mineId, targetId), joint: voted };
  }
  private pair(mineId: string, targetId: string): InsteadPair { return { mine: this.row(mineId), target: this.row(targetId) }; }
  private recompute(id: string) {
    const s = this.row(id), phases = [...this.placed.values()].flatMap(rows => rows.has(id) ? [rows.get(id)!] : []);
    if (phases.length) this.subs.set(id, { ...s, phase: Math.min(...phases) });
  }
  async instead(mineId: string, targetId: string): Promise<InsteadPair> {
    const { mine, target } = this.pair(mineId, targetId), user = this.userId ?? "memory";
    const take = this.takes.get(mineId);
    if (take?.active && take.targetId === targetId) return { mine, target };
    if (mine.authorId !== user || target.authorId === user || mine.votes.some(v => v.voterId !== user) || Date.now() - mine.createdAt > 600_000 || this.placements(user).has(targetId)) this.fail(409, "cannot take this proposal instead");
    if (mine.typeId !== target.typeId) this.fail(400, "types differ");
    const phase = this.placements(user).get(mineId);
    if (phase === undefined || this.undonePlacements.has(mineId)) this.fail(409, "no active placement to move");
    this.takes.set(mineId, { targetId, phase, previous: target.votes.find(v => v.voterId === user), active: true });
    this.placements(user).delete(mineId); this.placements(user).set(targetId, phase);
    this.cast(mineId, user, 0, this.phase(user)); this.cast(targetId, user, 1, this.phase(user));
    return this.pair(mineId, targetId);
  }
  async undoInstead(mineId: string, targetId: string): Promise<InsteadPair> {
    const pair = this.pair(mineId, targetId), user = this.userId ?? "memory", take = this.takes.get(mineId);
    if (pair.mine.authorId !== user) this.fail(409, "not your placement");
    if (!take?.active || take.targetId !== targetId) return pair;
    this.placements(user).delete(targetId); this.placements(user).set(mineId, take.phase);
    this.cast(mineId, user, 1, this.phase(user));
    const next = this.cast(targetId, user, 0, this.phase(user));
    if (take.previous) this.subs.set(targetId, { ...next, votes: [...next.votes, { ...take.previous, phase: this.phase(user) }] });
    take.active = false;
    return this.pair(mineId, targetId);
  }
}
