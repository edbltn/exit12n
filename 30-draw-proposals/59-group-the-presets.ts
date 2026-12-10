// The presets as one tree for the Add menu, by the neighbour each helps (Eric, 2026-11-23: "the Add menu should be grouped the
// same way: dog walker, cyclist, climber"), at most two levels (Eric, 2026-11-24: "Replace the fixed persona hierarchy with a
// dynamic one. At most two levels: personas > objects/paths ... If a persona has fewer than 3 items, show them directly in the
// first level menu. Riverside's simple mode (only 12 input modes) should end up with a single level"): the people (Dog
// walker, Cyclist, Climber ...) in the data's order, each in its group's colour, under a person each type they are served
// first by at this site; a person with fewer than three types puts them in the first level where the person would stand,
// and a menu of twelve types or fewer is all first level. Every type row knows its person and whether it is an object or a
// path (the menu draws the icon). `presetTree` can put the people an answer chose first (the coming "what brings you here"
// question; unused yet). A search that flattens the tree to the types whose name matches and then to those a matching
// person uses, each with its trail (the person); it ends with what was typed, in quotes, as an object and as a path, unless
// a preset is exactly that; the small grey create-your-own those two arm; and the keyboard's walk over the tree (up and down
// among siblings, Right opens a person and enters it, Left closes and goes back up). No create-your-own in the tree: since
// 2026-11-04 a search offers what was typed instead. Area-neutral: a menu for another area (Harlem Esplanade's) is a call of
// `presetTree` with its own types and its own `Serving`.
import { CUSTOM_TYPE_ID, MENU_IS_LIMITED, NO_OWN_TYPES, PLACE_PRESETS, typesOfKind, type Kind, type ProposalType, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { tacticalMenu } from "@vote-on-proposals/14-keep-it-tactical";
import { OTHER_COLOUR } from "@vote-on-proposals/12-group-the-types";
import { serving as thisSite, type Serving } from "@vote-on-proposals/13-serve-by-persona";

/** A row of the tree: a person (level 1) or a type (a leaf, `typeId` set: level 1 on its own, level 2 under its person). A
 *  search's suggestion is a leaf outside the tree: create-your-own as `suggest` (an object or a path) with the typed name as
 *  `named`. A type row's `persona` is the name of the person who serves it, its `colour` that person's group's. */
export interface PresetNode { key: string; label: string; level: 1 | 2; parent: string | null; colour?: string; typeId?: string; kind?: Kind; persona?: string; suggest?: Kind; named?: string; children: PresetNode[] }

/** A person opens to their types only with this many or more; fewer stand in the first level. */
export const OPEN_FROM = 3;
/** A menu of this many types or fewer is all first level (Riverside's twelve). */
export const FLAT_AT = 12;

/** The people an answer chose first, the rest after, each part in the order given (the onboarding question's groups, once
 *  read as people; nothing is dropped). */
export function personasFirst<P extends { id: string }>(people: readonly P[], chosen: readonly string[] | null | undefined): P[] {
  if (!chosen?.length) return [...people];
  const picked = new Set(chosen);
  return [...people.filter((p) => picked.has(p.id)), ...people.filter((p) => !picked.has(p.id))];
}

function personTree(types: ProposalType[], serve: Serving, chosen: readonly string[] | null | undefined): PresetNode[] {
  const rest = types.filter((t) => t.id !== CUSTOM_TYPE_ID);
  const flat = rest.length <= FLAT_AT;
  const out: PresetNode[] = [];
  for (const p of personasFirst(serve.personas, chosen)) {
    const held = rest.filter((t) => serve.personaOf(t.id)?.id === p.id);
    if (!held.length) continue;
    const colour = serve.colourOf(held[0]!.id) ?? undefined;
    const open = !flat && held.length >= OPEN_FROM;
    const pk = `p:${p.id}`;
    const leaf = (t: ProposalType): PresetNode => ({ key: `t:${t.id}`, label: t.label, level: open ? 2 : 1, parent: open ? pk : null, colour, typeId: t.id, kind: t.kind, persona: p.name, children: [] });
    if (open) out.push({ key: pk, label: p.name, level: 1, parent: null, colour, children: held.map(leaf) });
    else out.push(...held.map(leaf));
  }
  return out;
}

/** The placeable objects and (unless the area limits the menu to a list of its own) the route types, as the tree; `chosen`
 *  (people's ids) puts those people first. */
export function presetTree(limited: boolean = MENU_IS_LIMITED, objects: ProposalType[] = PLACE_PRESETS, serve: Serving = thisSite, chosen: readonly string[] | null = null): PresetNode[] {
  // an area that lists what can be placed has objects only: no paths
  return personTree(limited ? objects : [...objects, ...tacticalMenu(typesOfKind("line"))], serve, chosen);   // Exit 12N Tactical: its paths only (40/14)
}

/** The rows of the tree that hold a type of one kind: a type of it, or a person with only those types (the card's type
 *  list: an object's type is changed to another object's, a path's to another path's). */
export function presetsOfKind(tree: PresetNode[], kind: Kind): PresetNode[] {
  return tree.flatMap((n) => {
    if (n.typeId) return n.kind === kind ? [n] : [];
    const kids = n.children.filter((t) => t.kind === kind);
    return kids.length ? [{ ...n, children: kids }] : [];
  });
}

export function findNode(tree: PresetNode[], key: string): PresetNode | null {
  for (const n of tree) {
    if (n.key === key) return n;
    const found = findNode(n.children, key);
    if (found) return found;
  }
  return null;
}

/** The keys from the branch down to `key`. */
export function pathTo(tree: PresetNode[], key: string): string[] {
  const out: string[] = [];
  for (let n = findNode(tree, key); n; n = n.parent ? findNode(tree, n.parent) : null) out.unshift(n.key);
  return out;
}

/** The longest name a drawing keeps (the API's `label`). */
export const NAME_MAX = 60;
/** A suggestion's size: a 2 m radius circle for an object (widthM is the diameter), a 1.5 m wide path. */
export const SUGGESTED_SIZE: Record<Kind, { widthM: number; shape: Shape }> = { point: { widthM: 4, shape: "circle" }, line: { widthM: 1.5, shape: "circle" } };

/** What a suggestion arms: create-your-own of its kind, in the Other family's grey, small, named as typed. */
export function suggestedStyle(kind: Kind, named: string): { typeId: string; widthM: number; shape: Shape; color: string; label: string } {
  const { widthM, shape } = SUGGESTED_SIZE[kind];
  return { typeId: CUSTOM_TYPE_ID, widthM, shape, color: OTHER_COLOUR, label: named };
}

const bare = (label: string) => label.toLowerCase().replace(/^add (an? )?/, "").trim();

/** The types whose name holds the query (case aside), then those a person whose name holds it uses (people's names: "dog"
 *  finds the Dog walker's), across the tree, each with its trail (the person who serves it: "Cyclist"; a person's own types
 *  the person did not come first for, the matching person's name); then, unless one is exactly the query (case and a leading "Add" aside), the
 *  query itself in quotes as an object and as a path (trimmed, at most 60 characters), alone when nothing matches. */
export function searchPresets(tree: PresetNode[], query: string, limited: boolean = NO_OWN_TYPES, serve: Serving = thisSite): { node: PresetNode; trail: string }[] {
  const named = query.trim().slice(0, NAME_MAX);
  const q = named.toLowerCase();
  if (!q) return [];
  const out: { node: PresetNode; trail: string }[] = [];
  const leaves = tree.flatMap((n) => (n.typeId ? [n] : n.children)).map((node) => ({ node }));
  for (const l of leaves) if (l.node.label.toLowerCase().includes(q)) out.push({ node: l.node, trail: l.node.persona ?? "" });
  for (const p of serve.personasMatching(q)) {
    const uses = new Set(p.kinds);
    for (const l of leaves) if (uses.has(l.node.typeId!) && !out.some((h) => h.node === l.node)) out.push({ node: l.node, trail: p.name });
  }
  if (limited || out.some((h) => h.node.label.toLowerCase() === q || bare(h.node.label) === bare(q))) return out; // a limited menu offers no types of one's own
  for (const [kind, as] of [["point", "object"], ["line", "path"]] as const) {
    out.push({ node: { key: `s:${as}`, label: `“${named}”`, level: 1, parent: null, typeId: CUSTOM_TYPE_ID, suggest: kind, named, children: [] }, trail: `Add as ${as}` });
  }
  return out;
}

export type PresetKey = "ArrowDown" | "ArrowUp" | "ArrowRight" | "ArrowLeft";

/** One key over the tree from the row `active` with the persons `open` (a path, branch first): the row reached and
 *  the groups open after it. Nothing reached yet: Down starts at the first branch, Up at the last. */
export function stepPresets(tree: PresetNode[], active: string | null, open: string[], key: PresetKey): { active: string | null; open: string[] } {
  const node = active ? findNode(tree, active) : null;
  if (!node) return { active: (key === "ArrowUp" ? tree.at(-1) : tree[0])?.key ?? null, open };
  const siblings = node.parent ? findNode(tree, node.parent)!.children : tree;
  const at = siblings.indexOf(node);
  if (key === "ArrowDown" || key === "ArrowUp") {
    const next = siblings[Math.max(0, Math.min(siblings.length - 1, at + (key === "ArrowDown" ? 1 : -1)))]!;
    return { active: next.key, open };
  }
  if (key === "ArrowRight") {
    if (node.typeId) return { active: node.key, open };
    return { active: node.children[0]?.key ?? node.key, open: pathTo(tree, node.key) };
  }
  // Left: an open group closes; otherwise back up to the parent, which closes
  if (open.includes(node.key)) return { active: node.key, open: pathTo(tree, node.key).slice(0, -1) };
  if (!node.parent) return { active: node.key, open };
  return { active: node.parent, open: pathTo(tree, node.parent).slice(0, -1) };
}
