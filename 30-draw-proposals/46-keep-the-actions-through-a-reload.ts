// The undo and redo stacks through a reload (Eric, 2026-11-21: "now I can't undo"). An entry of 45's history is two
// closures, which cannot be written down; so each entry also says what it is made of, as a `Recipe` (plain data: the
// rows it acts on by id, and the little it needs of the state before), and the tool builds the closures again from
// the recipe (40's `perform`, the one code that replays both a live entry and one that was read back). This file is the
// pure half: the recipes' shapes, writing the stacks down, reading them back strictly, and dropping the entries whose
// rows are gone. Read back is never trusted: an entry that is not shaped as it should be is left out, and so is an
// entry the tab cannot make again; the rest keep their order.
import type { ActionKind, Action, FadeHow, History } from "./45-remember-the-actions";

type Dir = -1 | 0 | 1;
/** What was selected before an action, so a replay can select it again (a thing on the board is not kept: after a
 *  reload an Undo that comes back to one selects nothing). */
export interface SavedSel { id: string | null }
/** The fields of a drawing an edit changed, as they were or as they became (a field left out was not there). */
export type Fields = Partial<Record<(typeof EDIT_FIELDS)[number], unknown>>;
/** The drawing's fields that an edit can change (40's list). */
export const EDIT_FIELDS = ["typeId", "widthM", "lengthM", "shape", "color", "coords", "waypoints", "rotationDeg", "label", "note"] as const;
/** A thing already on the board, as much of it as a vote on it needs (65's `Thing`). */
export interface SavedThing { kind: string; id: string; label: string; x: number; y: number; radiusM: number; [more: string]: unknown }

export type Recipe =
  /** A placement landed: undo takes my + back (or withdraws it), redo puts it back. */
  | { t: "place"; id: string; typeId: string; before: SavedSel }
  /** My + taken back from a drawing (`dir` −1: replaced by my −): undo shows it again. */
  | { t: "withdraw"; id: string; dir: 0 | -1; before: SavedSel }
  /** My + cast on a drawing again, or a fork of someone else's: undo takes it back. */
  | { t: "show"; id: string; before: SavedSel }
  | { t: "edit"; id: string; was: Fields; saved: Fields; before: SavedSel }
  | { t: "vote"; id: string; was: Dir; dir: Dir }
  | { t: "note"; id: string; was: string | null; note: string | null; before: SavedSel }
  | { t: "thing"; thing: SavedThing; was: Dir; dir: Dir; before: SavedSel }
  | { t: "link"; mineId: string; targetId: string; jointId: string; had: string[]; before: number[] }
  | { t: "joint"; jointId: string; ids: string[]; changed: string[]; dir: 1 | 0 }
  | { t: "take"; mineId: string; targetId: string };

/** The rows of the store an entry acts on: when one is gone the entry is dropped. */
export function rowsOf(r: Recipe): string[] {
  switch (r.t) {
    case "place": case "withdraw": case "show": case "edit": case "vote": case "note": return [r.id];
    case "link": case "take": return [r.mineId, r.targetId];
    case "joint": return [...r.ids];
    case "thing": return [];
  }
}

export interface SavedAction { label: string; kind?: ActionKind; ids?: string[]; fade?: { id: string; undo: FadeHow; redo: FadeHow }; recipe: Recipe }
export interface SavedActions { done: SavedAction[]; undone: SavedAction[] }
/** What is written at most (characters of JSON); the oldest entries go first. */
export const MAX_SAVED_BYTES = 120_000;

const KINDS: readonly string[] = ["vote", "joint-vote", "place", "take", "edit", "note"];
const FADES: readonly string[] = ["in", "out"];

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
const isDir = (x: unknown): x is Dir => x === -1 || x === 0 || x === 1;
const isTexts = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 100 && x.every(isText);
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const maybeText = (x: unknown): x is string | null => x === null || (typeof x === "string" && x.length <= 2000);

function readSel(x: unknown): SavedSel | null {
  if (!isRecord(x)) return null;
  return x.id === null || isText(x.id) ? { id: x.id } : null;
}
function readFields(x: unknown): Fields | null {
  if (!isRecord(x)) return null;
  const out: Fields = {};
  for (const [k, v] of Object.entries(x)) {
    if (!(EDIT_FIELDS as readonly string[]).includes(k)) return null;
    out[k as keyof Fields] = v;
  }
  return out;
}
function readThing(x: unknown): SavedThing | null {
  if (!isRecord(x) || !isText(x.kind) || !isText(x.id) || !isText(x.label) || !isNumber(x.x) || !isNumber(x.y) || !isNumber(x.radiusM)) return null;
  return x as SavedThing;
}

/** One recipe, or null when it is not shaped as a recipe of the tool's. */
export function readRecipe(x: unknown): Recipe | null {
  if (!isRecord(x)) return null;
  const before = readSel(x.before);
  switch (x.t) {
    case "place": return isText(x.id) && isText(x.typeId) && before ? { t: "place", id: x.id, typeId: x.typeId, before } : null;
    case "withdraw": return isText(x.id) && (x.dir === 0 || x.dir === -1) && before ? { t: "withdraw", id: x.id, dir: x.dir, before } : null;
    case "show": return isText(x.id) && before ? { t: "show", id: x.id, before } : null;
    case "edit": {
      const was = readFields(x.was), saved = readFields(x.saved);
      return isText(x.id) && was && saved && before ? { t: "edit", id: x.id, was, saved, before } : null;
    }
    case "vote": return isText(x.id) && isDir(x.was) && isDir(x.dir) ? { t: "vote", id: x.id, was: x.was, dir: x.dir } : null;
    case "note": return isText(x.id) && maybeText(x.was) && maybeText(x.note) && before ? { t: "note", id: x.id, was: x.was, note: x.note, before } : null;
    case "thing": {
      const thing = readThing(x.thing);
      return thing && isDir(x.was) && isDir(x.dir) && before ? { t: "thing", thing, was: x.was, dir: x.dir, before } : null;
    }
    case "link":
      return isText(x.mineId) && isText(x.targetId) && isText(x.jointId) && isTexts(x.had) && Array.isArray(x.before) && x.before.length === 2 && x.before.every((n) => n === -1 || n === 0 || n === 1)
        ? { t: "link", mineId: x.mineId, targetId: x.targetId, jointId: x.jointId, had: x.had, before: [...x.before] as number[] } : null;
    case "joint":
      return isText(x.jointId) && isTexts(x.ids) && isTexts(x.changed) && (x.dir === 1 || x.dir === 0) ? { t: "joint", jointId: x.jointId, ids: x.ids, changed: x.changed, dir: x.dir } : null;
    case "take": return isText(x.mineId) && isText(x.targetId) ? { t: "take", mineId: x.mineId, targetId: x.targetId } : null;
    default: return null;
  }
}

function readAction(x: unknown): SavedAction | null {
  if (!isRecord(x) || !isText(x.label)) return null;
  const recipe = readRecipe(x.recipe);
  if (!recipe) return null;
  const out: SavedAction = { label: x.label, recipe };
  if (x.kind !== undefined) { if (typeof x.kind !== "string" || !KINDS.includes(x.kind)) return null; out.kind = x.kind as ActionKind; }
  if (x.ids !== undefined) { if (!isTexts(x.ids)) return null; out.ids = x.ids; }
  if (x.fade !== undefined) {
    const f = x.fade;
    if (!isRecord(f) || !isText(f.id) || !FADES.includes(f.undo as string) || !FADES.includes(f.redo as string)) return null;
    out.fade = { id: f.id, undo: f.undo as FadeHow, redo: f.redo as FadeHow };
  }
  return out;
}

/** What was written, read back: the entries that are shaped as saved ones are, in order; nothing from anything else. */
export function readActions(raw: unknown): SavedActions {
  const list = (x: unknown): SavedAction[] => (Array.isArray(x) ? x.map(readAction).filter((a): a is SavedAction => a !== null) : []);
  return isRecord(raw) ? { done: list(raw.done), undone: list(raw.undone) } : { done: [], undone: [] };
}

/** The stacks written down: only the entries that can be made again, the newest ones that fit `MAX_SAVED_BYTES`. */
export function saveActions(h: History): SavedActions {
  const { done, undone } = h.stacks();
  const one = (a: Action): SavedAction | null => {
    const recipe = a.recipe?.() as Recipe | null | undefined;
    if (!recipe) return null;
    return { label: a.label, ...(a.kind ? { kind: a.kind } : {}), ...(a.ids ? { ids: [...a.ids] } : {}), ...(a.fade ? { fade: { ...a.fade } } : {}), recipe };
  };
  const all = (list: readonly Action[]) => list.map(one).filter((a): a is SavedAction => a !== null);
  const saved: SavedActions = { done: all(done), undone: all(undone) };
  // too big: the oldest go first, from whichever stack is longer, so the newest of both stay
  while (JSON.stringify(saved).length > MAX_SAVED_BYTES && (saved.done.length || saved.undone.length)) (saved.done.length >= saved.undone.length ? saved.done : saved.undone).shift();
  return saved;
}

/** Without the entries whose rows are no longer there (someone else removed the drawing), the rest in their order. */
export function keepLiving(saved: SavedActions, rowExists: (id: string) => boolean): SavedActions {
  const alive = (a: SavedAction) => rowsOf(a.recipe).every(rowExists);
  return { done: saved.done.filter(alive), undone: saved.undone.filter(alive) };
}
