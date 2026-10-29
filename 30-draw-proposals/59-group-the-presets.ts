// The presets as one tree for the Add menu: Objects (the point presets) and Paths (the route
// types), each by family in the family's colour (40-vote-on-proposals/12-group-the-types), the
// types under them in the place menu's order, create-your-own last in Objects; a search that
// flattens the tree to the matching types, each with its trail; and the keyboard's walk over it
// (up and down among siblings, Right opens a group and enters it, Left closes and goes back up),
// keeping one group open at each level.
import { CUSTOM_TYPE_ID, PLACE_PRESETS, typesOfKind, type ProposalType } from "@vote-on-proposals/10-define-proposal-types";
import { FAMILIES, OTHER_FAMILY, familyColor, familyOf } from "@vote-on-proposals/12-group-the-types";

/** A row of the tree: a branch (level 1), a family (level 2) or a type (a leaf, `typeId` set). */
export interface PresetNode { key: string; label: string; level: 1 | 2 | 3; parent: string | null; colour?: string; typeId?: string; children: PresetNode[] }

function branch(id: "objects" | "paths", label: string, types: ProposalType[]): PresetNode {
  const key = `b:${id}`;
  const node: PresetNode = { key, label, level: 1, parent: null, children: [] };
  const custom = types.find((t) => t.id === CUSTOM_TYPE_ID);
  const rest = types.filter((t) => t !== custom);
  for (const f of [...FAMILIES, OTHER_FAMILY]) {
    const mine = rest.filter((t) => (familyOf(t.id) === OTHER_FAMILY ? OTHER_FAMILY : familyOf(t.id)).id === f.id);
    if (!mine.length) continue;
    const fk = `f:${id}:${f.id}`;
    node.children.push({ key: fk, label: f.label, level: 2, parent: key, colour: familyColor(f.id),
      children: mine.map((t) => ({ key: `t:${id}:${t.id}`, label: t.label, level: 3, parent: fk, typeId: t.id, children: [] })) });
  }
  if (custom) node.children.push({ key: `t:${id}:${custom.id}`, label: custom.label, level: 2, parent: key, typeId: custom.id, children: [] });
  return node;
}

/** Objects and Paths, each by family. */
export function presetTree(): PresetNode[] {
  return [branch("objects", "Objects", PLACE_PRESETS), branch("paths", "Paths", typesOfKind("line"))];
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

/** The types whose name holds the query (case aside), across both branches, with their trail ("Objects › Greening"). */
export function searchPresets(tree: PresetNode[], query: string): { node: PresetNode; trail: string }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: { node: PresetNode; trail: string }[] = [];
  const walk = (nodes: PresetNode[], trail: string[]) => {
    for (const n of nodes) {
      if (n.typeId) { if (n.label.toLowerCase().includes(q)) out.push({ node: n, trail: trail.join(" › ") }); }
      else walk(n.children, [...trail, n.label]);
    }
  };
  walk(tree, []);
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
