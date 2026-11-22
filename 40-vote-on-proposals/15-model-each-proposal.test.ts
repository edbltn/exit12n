import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Box3, BoxGeometry, Group, type InstancedMesh, type LOD, Matrix4, Mesh, MeshLambertMaterial, type Object3D, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { describe, expect, it } from "vitest";
import { PROPOSAL_TYPES, asShown, isOneSize, placeable, sizeLimitsOf, withinLimits } from "./10-define-proposal-types";
import { DRAPED, DRAPE_LIFT_M, MODELS, ModelKit, PAD_ORDER, cityTree, streetTrees, WHITE_GHOST, drapeOrder, laneStrip, lanePaint, normalise, pointObject, restyle, softGround, stackDraped } from "./15-model-each-proposal";
import { STREETS_ORDER } from "@show-the-ground/44-lay-the-streets";

const dir = fileURLToPath(new URL("./models/", import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".glb"));

async function parse(file: string): Promise<{ scene: Object3D; json: { materials?: unknown[]; images?: unknown[]; textures?: unknown[] } }> {
  const buf = readFileSync(dir + file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  await MeshoptDecoder.ready;
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, "");
  return { scene: gltf.scene, json: gltf.parser.json };
}
function meshes(o: Object3D): Mesh[] {
  const out: Mesh[] = [];
  o.traverse((c) => { if ((c as Mesh).isMesh) out.push(c as Mesh); });
  return out;
}

describe("the vendored models", () => {
  it("are exactly the catalogue's, besides City Edit's tree", () => {
    expect(files.map((f) => f.replace(/\.glb$/, "")).sort()).toEqual(Object.keys(MODELS).filter((n) => !n.startsWith("city-tree")).sort());
  });

  it("each stay under 40 KB, and 250 KB in all", () => {
    const sizes = files.map((f) => statSync(dir + f).size);
    for (const [i, s] of sizes.entries()) expect(s, files[i]).toBeLessThan(40 * 1024);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(250 * 1024);
  });

  it("include the parkitecture of 2026-11-01", () => {
    for (const name of ["ring-trek", "fitness-rig", "boulder", "chess-table", "raised-bed", "grill", "kiosk", "repair-stand", "drinking-fountain", "wayfinding-sign", "comfort-station", "swings", "pickleball-net", "volleyball-net"]) {
      expect(files, name).toContain(`${name}.glb`);
    }
  });

  it.each(files)("%s: one material, flat vertex colours, no textures, standing on its centre at its catalogued size", async (file) => {
    const { scene, json } = await parse(file);
    expect(json.materials ?? []).toHaveLength(1);
    expect(json.images ?? []).toHaveLength(0);
    expect(json.textures ?? []).toHaveLength(0);
    for (const m of meshes(scene)) expect(m.geometry.getAttribute("color"), file).toBeTruthy();
    const box = new Box3().setFromObject(scene), size = box.getSize(new Vector3());
    expect(Math.abs(box.min.y)).toBeLessThan(0.01);
    expect(Math.abs((box.min.x + box.max.x) / 2)).toBeLessThan(0.01);
    expect(Math.abs((box.min.z + box.max.z) / 2)).toBeLessThan(0.01);
    // built in metres: the catalogue's size is the model's own, so normalising does not rescale it
    const { sizeM, along } = MODELS[file.replace(/\.glb$/, "") as keyof typeof MODELS];
    const built = along === "height" ? size.y : Math.max(size.x, size.z);
    expect(built / sizeM, file).toBeCloseTo(1, 1);
  });

  it("keep their vertex colours through normalising and restyling, and lose them to a tint", async () => {
    const { scene } = await parse("bench.glb");
    const fitted = normalise(scene, MODELS.bench);
    for (const m of meshes(fitted)) expect((m.material as MeshLambertMaterial).vertexColors).toBe(true);
    const ghost = restyle(fitted.clone(), { opacity: 0.5 });
    for (const m of meshes(ghost)) expect((m.material as MeshLambertMaterial).vertexColors).toBe(true);
    const refused = restyle(fitted.clone(), { opacity: 0.5, tint: "#dc343b" });
    for (const m of meshes(refused)) expect((m.material as MeshLambertMaterial).vertexColors).toBe(false);
  });
});

describe("pointObject", () => {
  it("stands something on the ground for every place type but create-your-own, before any model has loaded", () => {
    const kit = new ModelKit();
    kit.onError = () => {}; // no fetch here: the stand-ins are what is checked
    for (const t of PROPOSAL_TYPES.filter((t) => t.kind === "point")) {
      const obj = pointObject(kit, t.id, t.defaultWidthM, t.shape);
      if (t.id === "create-your-own") continue;
      expect(meshes(obj).length, t.id).toBeGreaterThan(0);
      const box = new Box3().setFromObject(obj);
      expect(box.max.y, t.id).toBeGreaterThan(0);
    }
  });
  it("paves a court's real envelope inside its square footprint, never a square of pavement (the lead's condition, 2026-11-01)", () => {
    const kit = new ModelKit();
    kit.onError = () => {};
    const pad = (id: string, w: number) => { const b = new Box3().setFromObject(pointObject(kit, id, w, "square")); const s = b.getSize(new Vector3()); return [+Math.min(s.x, s.z).toFixed(1), +Math.max(s.x, s.z).toFixed(1)]; };
    expect(pad("pickleball-court", 18.3)).toEqual([9.1, 18.3]); // USA Pickleball's 30 × 60 ft minimum surface
    expect(pad("sand-volleyball-court", 20)).toEqual([12, 20]); // an 8 × 16 m court with a 2 m free zone
    expect(pad("handball-court", 10.4)).toEqual([6.1, 10.4]); // a one-wall court's 20 × 34 ft floor, the 16 ft wall across its end
    // a resized drawing scales the envelope with it, aspect kept
    expect(pad("pickleball-court", 9.2)).toEqual([4.6, 9.2]);
  });
});

describe("a model and its outline agree (Brook 5, 2026-11-20: a building that stopped growing inside its outline)", () => {
  /** The widest an object is on the ground, across either way (stand-ins are the models' sizes, so no model need load). */
  const extent = (id: string, w: number): number => {
    const t = PROPOSAL_TYPES.find((p) => p.id === id)!;
    const size = new Box3().setFromObject(pointObject(new ModelKit(), id, w, t.shape)).getSize(new Vector3());
    return Math.max(size.x, size.z);
  };
  const sized = PROPOSAL_TYPES.filter((t) => placeable(t) && t.id !== "create-your-own" && !isOneSize(t.id));
  it("keeps growing with the drawing from the type's smallest size to its largest, never stopping on the way", () => {
    expect(sized.length).toBeGreaterThan(50);
    for (const t of sized) {
      const { min, max } = sizeLimitsOf(t.id, "point");
      const at = [0, 0.25, 0.5, 0.75, 1].map((k) => extent(t.id, min + (max - min) * k));
      for (let i = 1; i < at.length; i++) expect(at[i]!, `${t.id} at step ${i}: ${at.map((v) => v.toFixed(2)).join(" ")}`).toBeGreaterThanOrEqual(at[i - 1]! - 1e-6);
      // from the default to the largest it is visibly bigger (a quarter of the way there is not yet, for one café set)
      if (max > t.defaultWidthM * 1.2) expect(extent(t.id, max), `${t.id} at its largest`).toBeGreaterThan(extent(t.id, t.defaultWidthM) * 1.1);
    }
  });
  it("fills a third of its outline or more at every size it may be given: never a small thing lost in a big square", () => {
    // (the least is one café set in the seating's 5 m circle, as it always was; a stand-in parasol is narrower than the model)
    for (const t of sized) {
      const { min, max } = sizeLimitsOf(t.id, "point");
      for (const w of [min, t.defaultWidthM, max]) expect(extent(t.id, w) / w, `${t.id} at ${w} m`).toBeGreaterThan(0.3);
    }
  });
  it("looks at its default size as it did before the limits (the catalogue's real sizes)", () => {
    const kit = new ModelKit();
    const scaleOf = (id: string, w: number) => { const g = pointObject(kit, id, w, "square"); let s = 1; g.traverse((o) => { if (o.userData.standIn) s = Math.max(new Box3().setFromObject(o).getSize(new Vector3()).x, new Box3().setFromObject(o).getSize(new Vector3()).z); }); return s; };
    // a stand-in is its model's size times its scale: the kiosk 4.04 m, the comfort station 8.8 m, the play structure 8 m, the truck 6.62 m
    expect(scaleOf("cafe-kiosk", 5)).toBeCloseTo(4.04, 2);
    expect(scaleOf("comfort-station", 10)).toBeCloseTo(8.8, 2);
    expect(scaleOf("playground", 15)).toBeCloseTo(8, 2);
    expect(scaleOf("food-truck", 7)).toBeCloseTo(6.62, 2);
    // and at its largest the comfort station is one and a half of that, not the same building in a bigger square
    expect(scaleOf("comfort-station", 15)).toBeCloseTo(13.2, 2);
  });
  it("does not jump where a rectangle's short side passes the type's smallest size (the drawing is within its limits by its longer side)", () => {
    const kit = new ModelKit();
    const long = (w: number, within?: boolean) => { const size = new Box3().setFromObject(pointObject(kit, "playground", w, "square", within)).getSize(new Vector3()); return Math.max(size.x, size.z); };
    // a playground 20 m by 7.9 m, then by 8.0 m: its structure is sized to the short side either way
    expect(long(7.9, true)).toBeCloseTo((8 * 7.9) / 15, 2);
    expect(long(8.0, true)).toBeCloseTo((8 * 8.0) / 15, 2);
    // told nothing, a size outside the row is a stored proposal from before the limits
    expect(long(7.9)).toBeCloseTo((8 * 7.9) / 9, 2);
  });
  it("drawn within its limits (the switch on), a stored 32.8 m food truck is a 9 m truck and a 35 m comfort station a 15 m one", () => {
    const kit = new ModelKit();
    const long = (typeId: string, widthM: number) => {
      const s = asShown({ kind: "point" as const, typeId, widthM, lengthM: widthM }, true);
      const size = new Box3().setFromObject(pointObject(kit, typeId, Math.min(s.widthM, s.lengthM), "square", withinLimits(s))).getSize(new Vector3());
      return Math.max(size.x, size.z);
    };
    expect(long("food-truck", 32.8477)).toBeCloseTo((6.62 * 9) / 7, 2);
    expect(long("comfort-station", 35.3163)).toBeCloseTo(8.8 * 1.5, 2);
    expect(long("add-tree", 40)).toBeCloseTo(20, 1);
  });
  it("leaves a stored proposal beyond its type's limits looking as it did (nothing saved is redrawn bigger or smaller)", () => {
    const kit = new ModelKit();
    const long = (id: string, w: number) => { const size = new Box3().setFromObject(pointObject(kit, id, w, "square")).getSize(new Vector3()); return Math.max(size.x, size.z); };
    expect(long("comfort-station", 35.3)).toBeCloseTo(8.8, 2);   // production's, 2026-11-20: its real size, as before
    expect(long("food-truck", 32.8)).toBeCloseTo(6.62 * 3, 2);    // three times the model, as before
    expect(long("add-bench", 7.6)).toBeCloseTo(1.8 * 3, 2);
    expect(long("public-art", 40)).toBeCloseTo(3, 2);
    expect(long("add-tree", 40)).toBeCloseTo(40, 1);              // a tree's crown always spanned its drawing
  });
});

describe("draped surfaces: one wins, the same from every side (Brook 1 and 2, 2026-11-20)", () => {
  type P = [number, number, number];
  /** A path through corners, a point every `step` metres (a routed line's coords), on flat ground. */
  const path = (corners: [number, number][], step = 0.5): P[] => {
    const out: P[] = [];
    for (let i = 1; i < corners.length; i++) {
      const [ax, ay] = corners[i - 1]!, [bx, by] = corners[i]!, n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, 0]);
    }
    return out;
  };
  /** The strip's triangles in plan (x east, z south), each with the way it faces (the y of its normal). */
  const triangles = (coords: P[], w: number) => {
    const mesh = laneStrip(new ModelKit(), coords, w, "widen-sidewalk", "#cfc98f").children[0] as Mesh;
    const pos = mesh.geometry.getAttribute("position"), idx = mesh.geometry.index!;
    const out: { a: [number, number]; b: [number, number]; c: [number, number]; up: number }[] = [];
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [pos.getX(idx.getX(t + k)), pos.getZ(idx.getX(t + k))] as [number, number]);
      // (b − a) × (c − a), its y: positive when the triangle faces up
      out.push({ a: a!, b: b!, c: c!, up: (b![1] - a![1]) * (c![0] - a![0]) - (b![0] - a![0]) * (c![1] - a![1]) });
    }
    return { mesh, tris: out };
  };
  /** How many of the triangles lie over a point. */
  const cover = (tris: ReturnType<typeof triangles>["tris"], x: number, z: number) => tris.filter(({ a, b, c }) => {
    const s = (p: [number, number], q: [number, number]) => (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
    return (d1 > 1e-9 && d2 > 1e-9 && d3 > 1e-9) || (d1 < -1e-9 && d2 < -1e-9 && d3 < -1e-9);
  }).length;
  const turns: [string, P[], number][] = [
    ["a right angle", path([[0, 0], [60, 0], [60, 50]]), 14],
    ["a sharper turn", path([[0, 0], [60, 0], [35, 45]]), 14],
    ["a right angle through its three waypoints alone", [[0, 0, 0], [60, 0, 0], [60, 50, 0]], 14],
    ["two turns close together", path([[0, 0], [40, 0], [40, 12], [80, 12]]), 10],
  ];
  it("a wide strip does not fold over itself at a turn: every triangle faces up, and no spot is covered twice", () => {
    for (const [name, coords, w] of turns) {
      const { tris } = triangles(coords, w);
      expect(tris.length, name).toBeGreaterThan(1);
      for (const t of tris) expect(t.up, `${name}: a triangle facing down`).toBeGreaterThan(0);
      let twice = 0, covered = 0;
      for (let x = -10.37; x < 95; x += 0.9) for (let z = -60.21; z < 15; z += 0.9) { const n = cover(tris, x, z); if (n) covered++; if (n > 1) twice++; }
      expect(covered, name).toBeGreaterThan(500);
      expect(twice, `${name}: spots under two layers of the one strip`).toBe(0);
    }
  });
  it("faces up through a hairpin too, where its two legs lie over one another", () => {
    for (const t of triangles(path([[0, 0], [60, 0], [5, 8]]), 14).tris) expect(t.up).toBeGreaterThan(0);
  });
  it("is still the whole strip: a straight one and a gentle curve cover their width times their length", () => {
    const area = (tris: ReturnType<typeof triangles>["tris"]) => tris.reduce((s, t) => s + t.up / 2, 0);
    expect(area(triangles(path([[0, 0], [100, 0]]), 6).tris)).toBeCloseTo(600, 3);
    const arc: P[] = Array.from({ length: 121 }, (_, i) => [40 * Math.cos(i / 80), 40 * Math.sin(i / 80), 0]); // 60 m of a 40 m circle
    expect(area(triangles(arc, 6).tris) / (6 * 60)).toBeCloseTo(1, 2);
  });
  it("writes no depth, so two of them at one height cannot fight, and is drawn over the streets and under the highlights", () => {
    const strip = triangles(path([[0, 0], [30, 0]]), 3).mesh, ground = softGround(12, "circle", "#a5b787");
    for (const m of [strip, ground]) {
      expect((m.material as MeshLambertMaterial).depthWrite).toBe(false);
      expect((m.material as MeshLambertMaterial).depthTest).toBe(true);
      expect(m.renderOrder).toBeGreaterThan(STREETS_ORDER.markings);
      expect(m.renderOrder).toBeLessThan(3); // 30-draw-proposals/50's highlights
    }
  });
  it("orders them the same whatever the camera: a path over an area, the narrower over the wider, the same size by id", () => {
    expect(drapeOrder("line", 30)).toBeGreaterThan(drapeOrder("area", 0.5));
    expect(drapeOrder("line", 2)).toBeGreaterThan(drapeOrder("line", 6));
    expect(drapeOrder("area", 12)).toBeGreaterThan(drapeOrder("area", 20));
    expect(drapeOrder("area", 12, "a")).not.toBe(drapeOrder("area", 12, "b"));
    expect(drapeOrder("area", 12, "a")).toBe(drapeOrder("area", 12, "a"));
    // the id only settles a tie: it never lifts a wider one over a narrower
    expect(drapeOrder("area", 12, "zzzz")).toBeGreaterThan(drapeOrder("area", 12.5, "a"));
    // a built object's draped parts take their drawing's id
    const lawn = pointObject(new ModelKit(), "lawn", 12, "circle"), other = pointObject(new ModelKit(), "lawn", 12, "circle");
    stackDraped(lawn, "one"); stackDraped(other, "two");
    expect((lawn.children[0] as Mesh).renderOrder).not.toBe((other.children[0] as Mesh).renderOrder);
  });
  it("lets the one selected, then the one under the pointer, lie over the others of its kind, and never over the other kind or the highlights (Morwenna, 2026-11-20: too much overlap to decipher)", () => {
    for (const kind of ["area", "line"] as const) {
      const widest = drapeOrder(kind, 1000), narrowest = drapeOrder(kind, 0, "zzzz");
      const hovered = drapeOrder(kind, 1000, "a", "hovered"), selected = drapeOrder(kind, 1000, "a", "selected");
      expect(hovered, kind).toBeGreaterThan(narrowest); // over every other, wide or narrow, whatever the ids
      expect(selected, kind).toBeGreaterThan(hovered);
      expect(widest).toBeLessThan(hovered);
      expect(drapeOrder(kind, 1000, "a", "selected")).toBe(drapeOrder(kind, 0.1, "a", "selected")); // size no longer counts, so two selected tie only by id
      expect(drapeOrder(kind, 5, "a", "selected")).not.toBe(drapeOrder(kind, 5, "b", "selected"));
    }
    expect(drapeOrder("area", 1000, "a", "selected")).toBeLessThan(drapeOrder("line", 1000, "a")); // a path still shows across the selected lawn
    expect(drapeOrder("line", 1000, "a", "selected")).toBeLessThan(3); // 30-draw-proposals/50's highlights
    // a built object's draped parts take the place they are given
    const lawn = pointObject(new ModelKit(), "lawn", 12, "circle");
    stackDraped(lawn, "one");
    const rest = (lawn.children[0] as Mesh).renderOrder;
    stackDraped(lawn, "one", "selected");
    expect((lawn.children[0] as Mesh).renderOrder).toBeGreaterThan(rest);
    stackDraped(lawn, "one");
    expect((lawn.children[0] as Mesh).renderOrder).toBe(rest);
  });
  it("lies over everything the streets lay on the ground there: the sidewalks' and medians' tops (18 cm), the curbs (15), the markings (8): Brook 1 and 2, 2026-11-19", () => {
    // 20-show-the-ground/44 and 15-scan-the-structures/70-lay-the-streets.py: LIFT sidewalk = median = 0.18, a curb's top 0.15, a marking 0.03 + 0.05
    expect(DRAPE_LIFT_M).toBeGreaterThan(0.18);
    const flat: P[] = [[0, 0, 0], [10, 0, 0], [20, 0, 0]];
    const strip = laneStrip(new ModelKit(), flat, 3, "add-bike-lane", "#00a650").children[0] as Mesh;
    strip.geometry.computeBoundingBox();
    expect(strip.geometry.boundingBox!.min.y).toBeCloseTo(DRAPE_LIFT_M, 6);
    const ground = softGround(12, "circle", "#a5b787");
    ground.geometry.computeBoundingBox();
    expect(ground.geometry.boundingBox!.min.y).toBeCloseTo(DRAPE_LIFT_M, 6);
  });
  it("draws a pad after every draped surface and before the highlights: a court or a plaza shows over a lawn or a path, not under it", () => {
    for (const kind of ["area", "line"] as const) expect(PAD_ORDER).toBeGreaterThan(drapeOrder(kind, 0, "zzzz", "selected"));
    expect(PAD_ORDER).toBeLessThan(3); // 30-draw-proposals/50's highlights
  });
  it("keeps a ghost of one writing no depth either", () => {
    const g = softGround(12, "circle", "#a5b787"), holder = new Group().add(g);
    restyle(holder, { tint: "#ffffff", opacity: 1 });
    expect((g.material as MeshLambertMaterial).depthWrite).toBe(false);
  });
});

describe("lane paint", () => {
  it("paints every route type, the new ones with a pattern of their own", () => {
    for (const t of PROPOSAL_TYPES.filter((t) => t.kind === "line")) expect(lanePaint(t.id, t.color).fill, t.id).toMatch(/^#/);
    expect(lanePaint("add-stairs", "#000000").steps).toBe(true);
    expect(lanePaint("boardwalk", "#000000").planks).toBe(true);
    expect(lanePaint("jogging-loop", "#000000").track).toBe(true);
  });
});

describe("restyle, ghost-white (another person's placement under way)", () => {
  it("drops the type's colour, its map and its vertex colours for one translucent white, casting no depth", () => {
    const obj = new Group().add(
      new Mesh(new BoxGeometry(), new MeshLambertMaterial({ color: "#00a650", map: new Texture(), vertexColors: true })),
      new Mesh(new BoxGeometry(), [new MeshLambertMaterial({ color: "#dc343b" }), new MeshLambertMaterial({ color: "#3a6fd8" })]),
    );
    restyle(obj, WHITE_GHOST);
    const mats = meshes(obj).flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material])) as MeshLambertMaterial[];
    expect(mats).toHaveLength(3);
    for (const m of mats) {
      expect(m.color.getHexString()).toBe("ffffff");
      expect(m.map).toBeNull();
      expect(m.vertexColors).toBe(false);
      expect(m.transparent).toBe(true);
      expect(m.opacity).toBeCloseTo(0.45, 6);
      expect(m.depthWrite).toBe(false);
    }
    expect(new Set(mats).size).toBe(1); // one shared copy, whatever the type's colours were
  });
});

describe("soft areas drape the ground (Eric, 2026-11-01: the meadow should be warped to fit, not cut the hill)", () => {
  it("flags the soft, flat, ground-coloured areas and not the courts, pads, stages or paving", () => {
    for (const id of ["lawn", "pollinator-meadow", "community-garden", "rain-garden", "picnic-area", "barbecue-area", "dog-run"]) expect(DRAPED.has(id), id).toBe(true);
    for (const id of ["tennis-court", "basketball-court", "sand-volleyball-court", "mini-pitch", "skate-park", "performance-stage", "scenic-overlook", "add-pedestrian-plaza", "spray-shower", "add-bench"]) expect(DRAPED.has(id), id).toBe(false);
    for (const id of DRAPED) expect(PROPOSAL_TYPES.some((t) => t.id === id), id).toBe(true);
  });
  it("builds a soft area's ground as a subdivided surface to drape, marked for 55, and a court's pad as before", () => {
    const kit = new ModelKit();
    kit.onError = () => {};
    const meadow = pointObject(kit, "pollinator-meadow", 24, "circle");
    expect(meadow.userData.drapes).toBe(true);
    const ground = meshes(meadow).filter((m) => m.userData.drape);
    expect(ground).toHaveLength(1);
    const tris = ground[0]!.geometry.index!.count / 3;
    expect(tris).toBeGreaterThan(500); // about 1 m cells over 452 m²
    const court = pointObject(kit, "tennis-court", 30, "square");
    expect(court.userData.drapes).toBeFalsy();
    expect(meshes(court).some((m) => m.userData.drape)).toBe(false);
    // a dog run's gravel and a rain garden's ground drape too; a picnic area has no ground of its own but its tables stand apart
    expect(meshes(pointObject(kit, "dog-run", 12, "square")).filter((m) => m.userData.drape)).toHaveLength(1);
    expect(meshes(pointObject(kit, "rain-garden", 6, "square")).filter((m) => m.userData.drape)).toHaveLength(1);
    expect(pointObject(kit, "picnic-area", 12, "circle").userData.drapes).toBe(true);
  });
});

describe("clay courts (2026-11-16)", () => {
  it("a tennis court on clay is a clay court, the hard ones stay blue", async () => {
    const m = await import("./15-model-each-proposal");
    expect(m.courtKindOfSport("tennis", "Clay")).toBe("clay");
    expect(m.courtKindOfSport("tennis", "clay")).toBe("clay");
    expect(m.courtKindOfSport("tennis", "Asphalt")).toBe("tennis");
    expect(m.courtKindOfSport("tennis")).toBe("tennis");
    expect(m.courtKindOfSport("basketball", "clay")).toBe("basketball");
    expect(m.COURTS.clay.surface).not.toBe(m.COURTS.tennis.surface);
    expect(m.COURTS.tennis.surface).toBe("#447eaf");
    expect(m.COURTS.clay.lines).toEqual(m.COURTS.tennis.lines); // the same court
  });
});

describe("City Edit's tree in a proposal, at the map's own levels of detail", () => {
  // a kit whose three tree models have arrived: each a mesh named for its level
  const kitWithTrees = () => {
    const kit = new ModelKit();
    kit.onError = () => {};
    const made = (name: string) => { const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial()); m.name = name; const g = new Group(); g.add(m); return g; };
    const real = kit.get.bind(kit);
    kit.get = (name) => (name === "city-tree" ? made("full") : name === "city-tree-medium" ? made("medium") : name === "city-tree-low" ? made("low") : real(name));
    return kit;
  };
  const levelsOf = (o: Object3D) => { const out: { distance: number; name: string }[][] = []; o.traverse((c) => { if ((c as LOD).isLOD) out.push((c as LOD).levels.map((l) => ({ distance: l.distance, name: l.object.children[0]!.name }))); }); return out; };
  it("a tree-lined street's trees: the original nearer than 100 m, the medium model to 300 m, the low one beyond", () => {
    const coords: [number, number, number][] = [[0, 0, 10], [10, 0, 10], [20, 0, 10], [30, 0, 10]];
    const lods = levelsOf(laneStrip(kitWithTrees(), coords, 1.5, "add-tree-lined-street", "#3a7"));
    expect(lods.length).toBe(1); // a 30 m street is one chunk of its trees (below)
    for (const l of lods) expect(l).toEqual([{ distance: 0, name: "full" }, { distance: 100, name: "medium" }, { distance: 300, name: "low" }]);
  });
  it("a tree on its own, the same", () => {
    expect(levelsOf(pointObject(kitWithTrees(), "add-tree", 6, "circle"))).toEqual([[{ distance: 0, name: "full" }, { distance: 100, name: "medium" }, { distance: 300, name: "low" }]]);
  });
  it("stands in a box while any of the three is still loading", () => {
    const kit = new ModelKit(); kit.onError = () => {};
    const g = pointObject(kit, "add-tree", 6, "circle");
    let standIn = false; g.traverse((o) => { if (o.userData.standIn) standIn = true; });
    expect(standIn).toBe(true);
    expect(levelsOf(g)).toEqual([]);
  });
});

describe("City Edit's decimated tree levels, made sound", () => {
  it("wind every face of a level the way its normals point, and draw it from both sides, as the map's own trees", async () => {
    const { prepareTreeLevel } = await import("./15-model-each-proposal");
    // one triangle wound against its normals (they point up, the winding points down)
    const geo = new BoxGeometry(1, 1, 1).toNonIndexed();
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), nor = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const tri = new (await import("three")).BufferGeometry();
    tri.setAttribute("position", new (await import("three")).BufferAttribute(pos, 3));
    tri.setAttribute("normal", new (await import("three")).BufferAttribute(nor, 3));
    tri.setIndex([0, 1, 2]);
    const mesh = new Mesh(tri, new MeshLambertMaterial()), g = new Group(); g.add(mesh);
    prepareTreeLevel(g);
    expect(Array.from(tri.index!.array)).toEqual([0, 2, 1]);
    expect(mesh.material.side).toBe(2); // DoubleSide
    void geo;
  });
  it("falls back to the levels that came when one of them failed to load, so a tree is never a box for the session", async () => {
    const { cityTree } = await import("./15-model-each-proposal");
    const kit = new ModelKit(); kit.onError = () => {};
    const made = () => { const g = new Group(); g.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial())); return g; };
    kit.get = (name) => (name === "city-tree" || name === "city-tree-medium" ? made() : null);
    kit.failed = (name) => name === "city-tree-low";
    const t = cityTree(kit) as LOD;
    expect(t.isLOD).toBe(true);
    expect(t.levels.map((l) => l.distance)).toEqual([0, 100]);
    kit.failed = (name) => name !== "city-tree";
    kit.get = (name) => (name === "city-tree" ? made() : null);
    expect((cityTree(kit) as LOD).levels.map((l) => l.distance)).toEqual([0]);
  });
});

describe("a tree-lined street's trees as the map's: instanced in chunks, each chunk at the levels of detail", () => {
  const kitWithTrees = () => {
    const kit = new ModelKit(); kit.onError = () => {};
    const made = (name: string) => { const g = new Group(); const a = new Mesh(new BoxGeometry(1, 2, 1), new MeshLambertMaterial()); a.name = name; a.position.y = 1; const b = new Mesh(new BoxGeometry(0.2, 1, 0.2), new MeshLambertMaterial()); g.add(a, b); return g; };
    const real = kit.get.bind(kit);
    kit.get = (name) => (name === "city-tree" ? made("full") : name === "city-tree-medium" ? made("medium") : name === "city-tree-low" ? made("low") : real(name));
    return kit;
  };
  // a street 400 m long, straight east
  const coords: [number, number, number][] = Array.from({ length: 201 }, (_, i) => [i * 2, 0, 10]);
  it("draws every tree once per chunk and level, two draws a chunk and level here, where each tree was two draws of its own", () => {
    const g = laneStrip(kitWithTrees(), coords, 1.5, "add-tree-lined-street", "#3a7");
    const lods: LOD[] = []; g.traverse((o) => { if ((o as LOD).isLOD) lods.push(o as LOD); });
    expect(lods.length).toBeGreaterThanOrEqual(4); // 400 m in chunks of 75 m
    let trees = 0;
    for (const lod of lods) {
      expect(lod.levels.map((l) => l.distance)).toEqual([0, 100, 300]);
      const counts = lod.levels.map((l) => { const n: number[] = []; l.object.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) n.push((o as InstancedMesh).count); }); return n; });
      for (const c of counts) { expect(c.length).toBe(2); expect(new Set(c).size).toBe(1); }
      trees += counts[0]![0]!;
    }
    expect(trees).toBe(Math.floor((400 - 4) / 9) + 1);
  });
  it("stands each tree where it stood before, at its crown's size", () => {
    const g = laneStrip(kitWithTrees(), coords, 1.5, "add-tree-lined-street", "#3a7");
    g.updateMatrixWorld(true);
    const lod = (() => { let l: LOD | null = null; g.traverse((o) => { if (!l && (o as LOD).isLOD) l = o as LOD; }); return l! })();
    const inst = (() => { let m: InstancedMesh | null = null; lod.levels[0]!.object.traverse((o) => { if (!m && (o as InstancedMesh).isInstancedMesh && o.name === "full") m = o as InstancedMesh; }); return m! })();
    const at = new Matrix4(); inst.getMatrixAt(0, at);
    const p = new Vector3(0, 0, 0).applyMatrix4(at).applyMatrix4(inst.matrixWorld);
    expect(p.x).toBeCloseTo(4, 3); expect(p.z).toBeCloseTo(0, 3); expect(p.y).toBeCloseTo(10 + 5, 3); // 4 m in, the crown mesh a model metre up, scaled to 5 m
  });
});

describe("the tree levels are asked for together", () => {
  it("asks for all three on the first build, not one after another", () => {
    const asked: string[] = [];
    const kit = new ModelKit(); kit.onError = () => {};
    kit.get = (name) => { asked.push(name); return null; };
    expect(cityTree(kit)).toBeNull();
    expect(new Set(asked)).toEqual(new Set(["city-tree", "city-tree-medium", "city-tree-low"]));
    asked.length = 0;
    expect(streetTrees(kit, [[0, 0, 0]], 5)).toBeNull();
    expect(new Set(asked)).toEqual(new Set(["city-tree", "city-tree-medium", "city-tree-low"]));
  });
});
