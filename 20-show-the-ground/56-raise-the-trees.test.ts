import { describe, expect, it } from "vitest";
import { BoxGeometry, Color, CylinderGeometry, DoubleSide, Group, type InstancedMesh, type Material, Matrix4, Mesh, MeshLambertMaterial, MeshStandardMaterial, Quaternion, Vector3 } from "three";
import { TREE_LOD, TREE_SCALE, TREE_TONE, TRUNK_SINK_M, canopyOf, isConifer, levelFor, modelledTrees, treeForm, treeMeshes, treeSize, treeVariant, treesFromTable, type TreeRow, type TreeTone, type TreeVariant } from "./56-raise-the-trees";

describe("treeForm", () => {
  it("draws every tree a little smaller than measured (Eric, 2026-11-01), crown and height together", () => {
    expect(TREE_SCALE).toBeCloseTo(0.85, 6);
    expect(treeSize(12).heightM).toBeCloseTo((2.5 + 0.55 * 12) * TREE_SCALE, 6);
    expect(treeSize(12).crownM).toBeCloseTo(0.32 * (2.5 + 0.55 * 12) * TREE_SCALE, 6);
  });
  it("sizes a tree from the measurement, trunk from dbh", () => {
    const t: TreeRow = [5, 6, 3, 20, 4, 12, "Quercus palustris"];
    const f = treeForm(t, () => 99);
    expect(f.baseZ).toBe(3);
    expect(f.topZ).toBeCloseTo(3 + 20 * TREE_SCALE, 6);
    expect(f.crownR).toBeCloseTo(4 * TREE_SCALE, 6);
    expect(f.trunkD).toBeCloseTo(12 * 0.0254, 6);
    expect(f.conifer).toBe(false);
  });
  it("falls back to the ground for the base and to 0.04 of the height for the trunk", () => {
    const f = treeForm([5, 6, null, 15, 3, null, null], () => 7);
    expect(f.baseZ).toBe(7);
    expect(f.trunkD).toBeCloseTo(0.04 * 15 * TREE_SCALE, 6);
  });
  it("keeps the crown inside the tree's height", () => {
    const f = treeForm([0, 0, 0, 6, 5, null, null], () => 0);
    expect(f.crownBottomZ).toBeGreaterThan(f.baseZ);
    expect(f.crownBottomZ).toBeLessThan(f.topZ);
  });
  it("tells the conifers by genus", () => {
    for (const s of ["Pinus strobus", "Picea abies", "Taxus", "juniperus virginiana"]) expect(isConifer(s)).toBe(true);
    for (const s of ["Quercus rubra", "Unknown", "", null]) expect(isConifer(s)).toBe(false);
  });
});

describe("treesFromTable", () => {
  const table = {
    count: 2, file: "trees.i16", fields: ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"] as ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"],
    scales: [0.1, 0.1, 0.01, 0.01, 0.01, 1, 1] as [number, number, number, number, number, number, 1], noData: -32768, species: [null, "Quercus rubra"],
  };
  it("decodes int16 steps, nulls and species", () => {
    const raw = new Int16Array([5059, 9293, 250, 2492, 268, -32768, 0, -120, -30, -32768, 1500, 300, 14, 1]);
    const rows = treesFromTable(table, raw);
    expect(rows[0]![0]).toBeCloseTo(505.9, 6);
    expect(rows[0]![2]).toBeCloseTo(2.5, 6);
    expect(rows[0]![5]).toBeNull();
    expect(rows[0]![6]).toBeNull();
    expect(rows[1]![2]).toBeNull();
    expect(rows[1]![5]).toBe(14);
    expect(rows[1]![6]).toBe("Quercus rubra");
  });
  it("refuses a buffer of the wrong length", () => {
    expect(() => treesFromTable(table, new Int16Array(13))).toThrow(/expected 2/);
  });
});

describe("modelledTrees", () => {
  const variant = (w: number, h: number): TreeVariant => ({ geometry: new BoxGeometry(w, h, w), width: w, depth: w, height: h, canopy: new Color("#3a6b2a") });
  const levels = (...vs: TreeVariant[]) => ({ full: vs, medium: vs.map((v) => ({ ...v, geometry: new BoxGeometry(v.width, v.height, v.width) })) });
  const instancesOf = (g: Group, level: string) => {
    let n = 0;
    g.traverse((o) => { if (o.name === `tree-${level}`) n += (o as InstancedMesh).count; });
    return n;
  };
  it("stands every deciduous tree in its chunk at every level, conifers left out", () => {
    const trees: TreeRow[] = [[0, 0, 1, 12, 3, null, "Quercus"], [10, 0, 1, 10, 2, null, null], [400, 0, 2, 8, 2, null, null], [5, 5, 1, 15, 3, null, "Pinus strobus"]];
    const g = modelledTrees(trees, [[900, 900, 12]], () => 0, levels(variant(4, 6), variant(5, 7)), 150);
    expect(g.chunks.length).toBe(3);
    expect(instancesOf(g, "full")).toBe(4); // three scanned deciduous trees and one census tree
    expect(instancesOf(g, "medium")).toBe(4);
    expect(g.chunks.reduce((n, c) => n + (c.levels.crowns.children[0] as InstancedMesh).count, 0)).toBe(4);
  });
  it("can use two instanced models for every tree at every distance, including conifers", () => {
    const trees: TreeRow[] = Array.from({ length: 40 }, (_, i) => [i * 3.7, i * 1.3, 0, 10, 2, null, i === 0 ? "Pinus strobus" : null]);
    const g = modelledTrees(trees, [], () => 0, levels(variant(4, 6), variant(5, 7)), 1e4, undefined, { allModels: true });
    expect(instancesOf(g, "full")).toBe(40);
    expect(g.chunks[0]!.levels.full.children.length).toBe(2);
    g.update(new Vector3(0, 50, 0));
    g.update(new Vector3(5000, 50, 0));
    expect(g.chunks[0]!.levels.full.visible).toBe(true);
    expect(g.chunks[0]!.levels.crowns.children).toHaveLength(0);
  });
  it("shades the low-poly models with facets while leaving the regular models unchanged", () => {
    const trees: TreeRow[] = [[0, 0, 0, 10, 2, null, null]];
    const regular = modelledTrees(trees, [], () => 0, levels(variant(4, 6)), 150);
    const low = modelledTrees(trees, [], () => 0, levels(variant(4, 6)), 150, undefined, { allModels: true });
    const material = (g: typeof regular) => (g.chunks[0]!.levels.full.children[0] as InstancedMesh).material as MeshLambertMaterial;
    expect(material(regular).flatShading).toBe(false);
    expect(material(low).flatShading).toBe(true);
  });
  it("shows each chunk at the level its distance calls for, and holds it until it is well past the line", () => {
    const g = modelledTrees([[0, 0, 0, 10, 2, null, null], [1000, 0, 0, 10, 2, null, null]], [], () => 0, levels(variant(4, 6)), 150);
    const near = g.chunks.find((c) => c.box.min.x < 100)!, far = g.chunks.find((c) => c.box.min.x > 100)!;
    expect(g.update(new Vector3(0, 50, 0))).toBe(true);
    expect([near.level, far.level]).toEqual(["full", "crowns"]);
    expect(near.levels.full.visible && !near.levels.medium.visible && !near.levels.crowns.visible).toBe(true);
    expect(levelFor(TREE_LOD.fullM * 1.05, "full")).toBe("full"); // just past the line: no change
    expect(levelFor(TREE_LOD.fullM * 1.05, "medium")).toBe("medium");
    expect(levelFor(TREE_LOD.fullM * 1.2, "full")).toBe("medium");
    expect(levelFor(TREE_LOD.mediumM * 0.95, "crowns")).toBe("crowns");
    expect(levelFor(TREE_LOD.mediumM * 0.85, "crowns")).toBe("medium");
    expect(g.update(new Vector3(0, 50, 0))).toBe(false); // nothing moved: nothing to change
  });
  it("scales a model to the measured height and crown, keeping it within a plausible shape", () => {
    const g = modelledTrees([[0, 0, 2, 12, 3, null, null]], [], () => 0, levels(variant(4, 6)), 150);
    const m = g.chunks[0]!.levels.full.children[0] as InstancedMesh;
    const mat = new Matrix4(), pos = new Vector3(), q = new Quaternion(), sc = new Vector3();
    m.getMatrixAt(0, mat); mat.decompose(pos, q, sc);
    expect(TRUNK_SINK_M).toBe(0.2);
    expect(pos.y).toBeCloseTo(2 - TRUNK_SINK_M, 6); // its foot sunk into the measured ground
    expect(sc.y).toBeCloseTo((12 * TREE_SCALE + TRUNK_SINK_M) / 6, 6); // 12 m measured, drawn TREE_SCALE of that, from a 6 m model
    expect(sc.x).toBeCloseTo(1.5 * TREE_SCALE, 6); // a 6 m crown (drawn smaller) from a 4 m model
  });
  it("draws both sides of every face, as City Edit does (the models' materials are double-sided)", () => {
    const g = modelledTrees([[0, 0, 2, 12, 3, null, null]], [], () => 0, levels(variant(4, 6)), 150);
    expect(((g.chunks[0]!.levels.full.children[0] as InstancedMesh).material as Material).side).toBe(DoubleSide);
  });
  it("gives a tree the same variant and turn on every load (seeded by its position)", () => {
    const trees: TreeRow[] = Array.from({ length: 40 }, (_, i) => [i * 3.7, i * 1.3, 0, 10, 2, null, null]);
    const twice = [0, 1].map(() => modelledTrees(trees, [], () => 0, levels(variant(4, 6), variant(5, 7), variant(3, 5)), 1e4)
      .chunks[0]!.levels.full.children.map((m) => { const mat = new Matrix4(); (m as InstancedMesh).getMatrixAt(0, mat); return [(m as InstancedMesh).count, ...mat.elements.map((e) => e.toFixed(6))].join(","); }));
    expect(twice[0]).toEqual(twice[1]);
    expect(twice[0]!.length).toBe(3); // every variant used
  });
});

describe("treeVariant", () => {
  it("bakes a model's parts into one geometry coloured by material, its trunk's foot at the origin", () => {
    const root = new Group();
    const trunk = new Mesh(new BoxGeometry(0.4, 4, 0.4), new MeshStandardMaterial({ color: new Color(0.07, 0.025, 0.002) }));
    trunk.position.set(2, 2, 1); // its foot at (2, 0, 1)
    const crown = new Mesh(new BoxGeometry(3, 3, 3), new MeshStandardMaterial({ color: new Color(0.03, 0.11, 0.03) }));
    crown.position.set(2, 5, 1);
    root.add(trunk, crown);
    const v = treeVariant(root, 1, UNTONED);
    expect(v.height).toBeCloseTo(6.5, 6);
    expect(v.width).toBeCloseTo(3, 6);
    v.geometry.computeBoundingBox();
    expect(v.geometry.boundingBox!.min.y).toBeCloseTo(0, 6);
    expect((v.geometry.boundingBox!.min.x + v.geometry.boundingBox!.max.x) / 2).toBeCloseTo(0, 6);
    expect(v.geometry.getAttribute("color").count).toBe(v.geometry.getAttribute("position").count);
    expect(v.canopy.g).toBeCloseTo(0.11, 6); // the canopy is the green part, not the trunk
    expect(canopyOf([v, { ...v, canopy: new Color(0.05, 0.13, 0.05) }]).g).toBeCloseTo(0.12, 6);
  });
  it("quiets the canopy toward sage and the trunk toward a warm grey-brown", () => {
    const leaf = new Color(0.03, 0.11, 0.03), bark = new Color(0.07, 0.025, 0.002);
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(0.4, 4, 0.4), new MeshStandardMaterial({ color: bark })), new Mesh(new BoxGeometry(3, 3, 3), new MeshStandardMaterial({ color: leaf })));
    const v = treeVariant(root, 1, { ...UNTONED, canopyMix: 0.5, trunkMix: 0.5 });
    expect(v.canopy.r).toBeCloseTo((leaf.r + UNTONED.sage.r) / 2, 6);
    expect(v.canopy.g).toBeCloseTo((leaf.g + UNTONED.sage.g) / 2, 6);
    const colours = v.geometry.getAttribute("color");
    const reds = new Set(Array.from({ length: colours.count }, (_, i) => colours.getX(i).toFixed(5)));
    expect(reds.has(((bark.r + UNTONED.trunk.r) / 2).toFixed(5))).toBe(true);
  });
});

/** The models' colours as they are. */
const UNTONED: TreeTone = { ...TREE_TONE, canopyMix: 0, trunkMix: 0 };

/** How many triangles wind against their own vertex normals (a flipped face). */
function flippedFaces(geo: import("three").BufferGeometry): number {
  const pos = geo.getAttribute("position"), nor = geo.getAttribute("normal"), idx = geo.index!;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
  let flipped = 0;
  for (let t = 0; t < idx.count; t += 3) {
    const [i, j, k] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, j); c.fromBufferAttribute(pos, k);
    const face = b.sub(a).cross(c.sub(a));
    n.fromBufferAttribute(nor, i).add(new Vector3().fromBufferAttribute(nor, j)).add(new Vector3().fromBufferAttribute(nor, k));
    if (face.dot(n) < 0) flipped++;
  }
  return flipped;
}

describe("treeVariant's trunk", () => {
  it("turns back the faces the decimated models wind inside out (their normals say which way is out)", () => {
    const box = new BoxGeometry(0.4, 4, 0.4);
    const idx = box.index!;
    // flip every other triangle, as City Edit's -low and -medium trunks have about a third of theirs
    for (let t = 0; t < idx.count; t += 6) { const j = idx.getX(t + 1); idx.setX(t + 1, idx.getX(t + 2)); idx.setX(t + 2, j); }
    expect(flippedFaces(box)).toBeGreaterThan(0);
    const root = new Group();
    root.add(new Mesh(box, new MeshStandardMaterial({ color: new Color(0.07, 0.025, 0.002) })));
    expect(flippedFaces(treeVariant(root, 1).geometry)).toBe(0);
  });
});

describe("treeMeshes' trunks", () => {
  it("are closed cylinders sunk into the ground", () => {
    const [trunk] = treeMeshes([[0, 0, 3, 12, 3, 10, null]], [], () => 0);
    const geo = trunk!.geometry as CylinderGeometry;
    expect(geo.parameters.openEnded).toBe(false);
    expect(geo.parameters.radialSegments).toBeGreaterThanOrEqual(6);
    const mat = new Matrix4(), pos = new Vector3(), q = new Quaternion(), sc = new Vector3();
    trunk!.getMatrixAt(0, mat); mat.decompose(pos, q, sc);
    expect(pos.y - sc.y / 2).toBeCloseTo(3 - TRUNK_SINK_M, 6); // its foot under the measured ground
  });
});
