// The presets as one tree for the Add menu, by the neighbour each helps (Eric, 2026-11-23: "the Add menu should be grouped the
// same way: dog walker, cyclist, climber"): the six persona groups (Getting around, Daily regulars, Players, ...) each in its
// colour, the people in a group (Dog walker, Cyclist, Climber ...), and under a person each type they are served first by
// at this site, the objects and the paths together in the place menu's order (13-serve-by-persona.ts says who serves what).
// A search that flattens the tree to the types whose name matches and then to those a matching person uses, each with its
// trail; it ends with what was typed, in quotes, as an object and as a path, unless a preset is exactly that; the small grey
// create-your-own those two arm; and the keyboard's walk over the tree (up and down among siblings, Right opens a group and
// enters it, Left closes and goes back up), keeping one group open at each level. No create-your-own in the tree: since
// 2026-11-04 a search offers what was typed instead. Area-neutral: a menu for another area (Harlem Esplanade's) is a call of
// `presetTree` with its own types and its own `Serving`.
import { CUSTOM_TYPE_ID, MENU_IS_LIMITED, PATH_PRESETS, PLACE_PRESETS, typesOfKind, type Kind, type ProposalType, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { OTHER_COLOUR } from "@vote-on-proposals/12-group-the-types";
import { serving as thisSite, type Serving } from "@vote-on-proposals/13-serve-by-persona";

/** A row of the tree: a group (level 1), a person (level 2) or a type (a leaf, `typeId` set). A search's suggestion is a
 *  leaf outside the tree: create-your-own as `suggest` (an object or a path) with the typed name as `named`. */
export interface PresetNode { key: string; label: string; level: 1 | 2 | 3; parent: string | null; colour?: string; typeId?: string; kind?: Kind; suggest?: Kind; named?: string; children: PresetNode[] }

/** The tree of some types: groups in the data's order, in each the people who serve at least one of them, in each the types
 *  they serve first at this site, in the order given. */
function groupTree(types: ProposalType[], serve: Serving): PresetNode[] {
  const rest = types.filter((t) => t.id !== CUSTOM_TYPE_ID);
  const mine = (personaId: string) => rest.filter((t) => serve.personaOf(t.id)?.id === personaId);
  const out: PresetNode[] = [];
  for (const g of serve.groups) {
    const gk = `g:${g.id}`;
    const node: PresetNode = { key: gk, label: g.label, level: 1, parent: null, colour: g.colour, children: [] };
    for (const p of serve.personas.filter((x) => x.group === g.id)) {
      const held = mine(p.id);
      if (!held.length) continue;
      const pk = `p:${p.id}`;
      node.children.push({ key: pk, label: p.name, level: 2, parent: gk, colour: g.colour,
        children: held.map((t) => ({ key: `t:${t.id}`, label: t.label, level: 3, parent: pk, typeId: t.id, kind: t.kind, children: [] })) });
    }
    if (node.children.length) out.push(node);
  }
  return out;
}

/** The groups of the placeable objects and the route types: all of them, or, where the area limits the menu to a list of its
 *  own, the paths it names (`paths`; none on Riverside's). */
export function presetTree(limited: boolean = MENU_IS_LIMITED, objects: ProposalType[] = PLACE_PRESETS, serve: Serving = thisSite,
  paths: ProposalType[] = limited ? (MENU_IS_LIMITED ? PATH_PRESETS : []) : typesOfKind("line")): PresetNode[] {
  return groupTree([...objects, ...paths], serve);
}

/** The people of the tree who hold a type of one kind, with only those types (the card's type list: an object's type is
 *  changed to another object's, a path's to another path's). */
export function presetsOfKind(tree: PresetNode[], kind: Kind): PresetNode[] {
  return tree.flatMap((g) => g.children).flatMap((p) => {
    const kids = p.children.filter((t) => t.kind === kind);
    return kids.length ? [{ ...p, children: kids }] : [];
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
 *  finds the Dog walker's), across the tree, each with its trail ("Getting around › Cyclist"; a person's own types the person
 *  did not come first for, the person's name); then, unless one is exactly the query (case and a leading "Add" aside), the
 *  query itself in quotes as an object and as a path (trimmed, at most 60 characters), alone when nothing matches. */
export function searchPresets(tree: PresetNode[], query: string, limited: boolean = MENU_IS_LIMITED, serve: Serving = thisSite): { node: PresetNode; trail: string }[] {
  const named = query.trim().slice(0, NAME_MAX);
  const q = named.toLowerCase();
  if (!q) return [];
  const out: { node: PresetNode; trail: string }[] = [];
  const leaves: { node: PresetNode; trail: string[] }[] = [];
  const walk = (nodes: PresetNode[], trail: string[]) => {
    for (const n of nodes) { if (n.typeId) leaves.push({ node: n, trail }); else walk(n.children, [...trail, n.label]); }
  };
  walk(tree, []);
  for (const l of leaves) if (l.node.label.toLowerCase().includes(q)) out.push({ node: l.node, trail: l.trail.join(" › ") });
  for (const p of serve.personasMatching(q)) {
    const uses = new Set(p.kinds);
    for (const l of leaves) if (uses.has(l.node.typeId!) && !out.some((h) => h.node === l.node)) out.push({ node: l.node, trail: p.name });
  }
  if (limited || out.some((h) => h.node.label.toLowerCase() === q || bare(h.node.label) === bare(q))) return out; // a limited menu offers no types of one's own
  for (const [kind, as] of [["point", "object"], ["line", "path"]] as const) {
    out.push({ node: { key: `s:${as}`, label: `“${named}”`, level: 3, parent: null, typeId: CUSTOM_TYPE_ID, suggest: kind, named, children: [] }, trail: `Add as ${as}` });
  }
  return out;
}

export type PresetKey = "ArrowDown" | "ArrowUp" | "ArrowRight" | "ArrowLeft";

/** One key over the tree from the row `active` with the groups `open` (a path, branch first): the row reached and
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
