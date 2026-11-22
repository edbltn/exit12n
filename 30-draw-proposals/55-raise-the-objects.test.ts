import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { Box3, BoxGeometry, type BufferGeometry, Group, type InstancedMesh, LOD, Mesh, MeshBasicMaterial, MeshLambertMaterial, type Object3D, Vector3 } from "three";
import { MODELS, ModelKit, PAD_ORDER, normalise, pointObject } from "@vote-on-proposals/15-model-each-proposal";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { PHONE_GROUND_ERROR_M } from "@show-the-ground/31-coarsen-phone-ground";
import { DRAPE_LIFT_M, DrawingObjects, GhostObjectPool, instanceRepeats, MAX_LEAN_DEG, MAX_SINK_M, MAX_SKIRT_M, PAD_CLEAR_M, PAD_M, feetOf, footed, isPad, leanOn, objectSizeOf, padLiftOf, padSkirt, pressPick, pressPicks, settleHeight, solidBaseOf, solidFootprint, standAt, standOn, whiteGhostOf, type RayHit } from "./55-raise-the-objects";

// ground rising half a metre per metre to the north
const bank = (_x: number, y: number) => 0.5 * y;
const square = (r: number): [number, number][] => [[r, r], [r, -r], [-r, r], [-r, -r]];

describe("settleHeight", () => {
  it("stands on flat ground at its height", () => {
    expect(settleHeight(() => 4, 10, 20, square(1.5), 30)).toBe(4);
  });
  it("sinks to the lowest ground under its feet on a slope, however it is turned", () => {
    expect(settleHeight(bank, 0, 0, square(0.5), 0)).toBeCloseTo(-0.25, 6);
    expect(settleHeight(bank, 0, 0, square(0.4), 45)).toBeCloseTo(-0.2 * Math.SQRT2, 6);
  });
  it("turns its feet clockwise from north with the object", () => {
    // one foot 0.5 m east: turned 90° clockwise it stands 0.5 m south
    expect(settleHeight(bank, 0, 0, [[0.5, 0]], 90)).toBeCloseTo(-0.25, 6);
  });
  it("never sinks more than MAX_SINK_M below the ground at its centre (one corner over a dip does not bury it)", () => {
    expect(MAX_SINK_M).toBeCloseTo(0.3, 6);
    expect(settleHeight(bank, 0, 0, square(2), 0)).toBeCloseTo(-MAX_SINK_M, 6);
    const dip = (x: number, y: number) => (x > 2 && y > 2 ? -1 : 0);
    expect(settleHeight(dip, 0, 0, square(2.5), 0)).toBeCloseTo(-MAX_SINK_M, 6);
  });
  it("stands at its centre when it has no feet, and ignores samples off the grid", () => {
    expect(settleHeight(bank, 0, 4, [], 0)).toBeCloseTo(2, 6);
    expect(settleHeight((x) => (x > 0 ? Number.NaN : 2), 0, 0, square(1), 0)).toBe(2);
  });
});

describe("feetOf", () => {
  it("is the extent of what the object stands on, not its whole size", () => {
    // a table: a 2.7 by 1.5 m top 0.76 m up on one pedestal 0.4 m square
    const table = new Group();
    const top = new Mesh(new BoxGeometry(2.7, 0.04, 1.5), new MeshBasicMaterial());
    top.position.y = 0.76;
    const leg = new Mesh(new BoxGeometry(0.4, 0.76, 0.4), new MeshBasicMaterial());
    leg.position.set(0.5, 0.38, -0.2); // north of the centre (three's z points south)
    table.add(top, leg);
    const feet = feetOf(table);
    const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
    expect(Math.min(...xs)).toBeCloseTo(0.3, 6);
    expect(Math.max(...xs)).toBeCloseTo(0.7, 6);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(Math.max(...ys)).toBeCloseTo(0.4, 6);
    expect(feetOf(new Group())).toEqual([]);
  });
});

describe("standOn", () => {
  // parkitecture's probe (2026-11-01): a pickleball court's 18.3 × 9.1 m pad on the bluff at local (−98, −116.9),
  // ground 12.89 m at its centre and 15.27 / 19.33 / 7.95 / 10.42 m under its corners
  const court: [number, number][] = [[-9.15, -4.55], [-9.15, 4.55], [9.15, -4.55], [9.15, 4.55]];
  const bluff = (x: number, y: number) => {
    const dx = x + 98, dy = y + 116.9;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return 12.89;
    return dx < 0 ? (dy < 0 ? 15.27 : 19.33) : (dy < 0 ? 7.95 : 10.42);
  };
  it("tells a pad (a court, a pit, a plaza) from furniture on feet", () => {
    expect(PAD_M).toBe(3);
    expect(isPad(court)).toBe(true);
    expect(isPad([[-0.8, -0.3], [-0.8, 0.3], [0.8, -0.3], [0.8, 0.3]])).toBe(false); // a table's two pedestals
    expect(isPad([])).toBe(false);
  });
  it("stands a pad over the highest ground under it, its skirt down to the lowest, even down a bluff (the court of 2026-11-01: 7.95 m to 19.33 m under its corners)", () => {
    const s = standOn(bluff, -98, -116.9, court, 0);
    expect(s.y).toBeCloseTo(19.33 + PAD_CLEAR_M, 6);
    expect(MAX_SKIRT_M).toBe(12);
    expect(s.skirtM).toBeCloseTo(19.33 + PAD_CLEAR_M - 7.95, 6); // 11.43 m: under the cap, so the wall reaches the ground
    const gentle = standOn((x) => (x > 0 ? 9 : 10), 0, 0, court, 0);
    expect(gentle.y).toBeCloseTo(10 + PAD_CLEAR_M, 6);
    expect(gentle.skirtM).toBeCloseTo(1 + PAD_CLEAR_M, 6);
  });
  it("keeps a pad clear of what the drawn ground may be over the grid's: the phone's coarser mesh is within 5 cm of it", () => {
    expect(PAD_CLEAR_M).toBeGreaterThanOrEqual(PHONE_GROUND_ERROR_M);
  });
  it("stands a pad over the highest ground under it, so no part of it is in the hill (Morwenna, 2026-11-20: \"some things disappear into the hill\")", () => {
    // a gentle slope: the ground rises 0.1 m per metre east; the pad's centre is at 10 m, its east end at 10.915 m
    const rising = (x: number) => 10 + 0.1 * x;
    const s = standOn((x) => rising(x), 0, 0, court, 0);
    expect(s.y).toBeCloseTo(rising(9.15) + PAD_CLEAR_M, 6); // its top at the uphill end's ground, not at the middle's
    expect(s.skirtM).toBeCloseTo(rising(9.15) - rising(-9.15) + PAD_CLEAR_M, 6); // the wall under the downhill end reaches the ground
    // turned a quarter, the same slope runs across its short side
    const turned = standOn((x) => rising(x), 0, 0, court, 90);
    expect(turned.y).toBeCloseTo(rising(4.55) + PAD_CLEAR_M, 6);
  });
  it("finds a rise between its corners too: a hump on one edge is covered", () => {
    const hump = (x: number, y: number) => 5 + (Math.abs(x) < 1 && y > 3 ? 0.8 : 0);
    const s = standOn(hump, 0, 0, court, 0);
    expect(s.y).toBeCloseTo(5.8 + PAD_CLEAR_M, 6);
    expect(s.skirtM).toBeCloseTo(0.8 + PAD_CLEAR_M, 6);
  });
  it("never stands a pad lower than the ground at its centre, nor holds a wall past MAX_SKIRT_M: on a cliff the uphill end still goes in", () => {
    // 3.66 m over the pad's width: the wall reaches the ground, the pad is clear of the hill everywhere
    const steady = standOn((x) => 0.2 * x, 0, 0, court, 0);
    expect(steady.y).toBeCloseTo(0.2 * 9.15 + PAD_CLEAR_M, 6);
    expect(steady.skirtM).toBeCloseTo(0.2 * 18.3 + PAD_CLEAR_M, 6);
    // 14.6 m over its width: the wall stops at MAX_SKIRT_M, the pad stays that far over the lowest ground, the top of its slope goes in
    const cliff = standOn((x) => 0.8 * x, 0, 0, court, 0);
    expect(cliff.skirtM).toBeCloseTo(MAX_SKIRT_M, 6);
    expect(cliff.y).toBeCloseTo(0.8 * -9.15 + MAX_SKIRT_M + PAD_CLEAR_M, 6);
    expect(cliff.y).toBeGreaterThanOrEqual(0);
  });
  it("settles furniture on its feet as before, with no skirt", () => {
    const s = standOn(bank, 0, 0, square(0.5), 0);
    expect(s.y).toBeCloseTo(-0.25, 6);
    expect(s.skirtM).toBe(0);
  });
});

describe("padSkirt", () => {
  it("runs a wall of the pad's own material down from under its footprint", () => {
    const pad = new Group();
    const slab = new Mesh(new BoxGeometry(18.3, 0.66, 9.1), new MeshBasicMaterial({ color: "#8a8f94" }));
    slab.position.y = -0.27; // top 0.06 up, skirt 0.6 down
    pad.add(slab);
    const feet = feetOf(pad);
    expect(isPad(feet)).toBe(true);
    const skirt = padSkirt(pad, feet);
    expect(skirt.name).toBe("skirt");
    expect(skirt.material).toBe(slab.material);
    expect(skirt.scale.x).toBeCloseTo(18.3 - 0.02, 4);
    expect(skirt.scale.z).toBeCloseTo(9.1 - 0.02, 4);
    expect(skirt.position.y).toBe(0);
  });
});

describe("pressPick: what a press takes from a ray's hits", () => {
  const all = () => true;
  const hit = (layer: RayHit["layer"], distance: number, id: string | null = null): RayHit => ({ layer, distance, id });
  it("takes the drawing behind a nearer crown or building: they never block a drawing (the bench under a crown, 2026-11-01)", () => {
    expect(pressPick([hit("trees", 40), hit("drawing", 45, "bench")], all)).toEqual({ id: "bench", distance: 45 });
    expect(pressPick([hit("buildings", 30), hit("drawing", 45, "bench")], all)).toEqual({ id: "bench", distance: 45 });
    expect(pressPick([hit("drawing", 45, "bench"), hit("trees", 40)], all)).toEqual({ id: "bench", distance: 45 }); // in any order
  });
  it("still lets a nearer bridge or pier hide a drawing (the viaduct's deck takes a press)", () => {
    expect(pressPick([hit("bridges", 30), hit("drawing", 45, "lane")], all)).toEqual({ id: null, distance: 30 });
    expect(pressPick([hit("trees", 20), hit("piers", 30), hit("drawing", 45, "lane")], all)).toEqual({ id: null, distance: 30 });
  });
  it("takes the nearest of several drawings, and nothing from a crown or a building alone", () => {
    expect(pressPick([hit("drawing", 50, "far"), hit("drawing", 44, "near"), hit("trees", 40)], all)).toEqual({ id: "near", distance: 44 });
    expect(pressPick([hit("trees", 40), hit("buildings", 60)], all)).toBeNull();
    expect(pressPick([], all)).toBeNull();
  });
  it("does not see a hidden layer at all: its hits neither block nor take", () => {
    const noBridges = (l: string) => l !== "bridges";
    expect(pressPick([hit("bridges", 30), hit("drawing", 45, "lane")], noBridges)).toEqual({ id: "lane", distance: 45 });
    expect(pressPick([hit("bridges", 30)], noBridges)).toBeNull();
  });
});

describe("pressPicks: every drawing a press could mean, for the list where several overlap (overlap-copy, 2026-11-03)", () => {
  const all = () => true;
  const hit = (layer: RayHit["layer"], distance: number, id: string | null = null): RayHit => ({ layer, distance, id });
  it("lists every drawing the ray meets, nearest first, each once, seeing through crowns and buildings", () => {
    expect(pressPicks([hit("drawing", 50, "far"), hit("trees", 40), hit("drawing", 44, "near"), hit("drawing", 46, "near")], all)).toEqual([{ id: "near", distance: 44 }, { id: "far", distance: 50 }]);
    expect(pressPicks([hit("trees", 40)], all)).toEqual([]);
  });
  it("stops at a nearer bridge or pier (shown): nothing behind it", () => {
    expect(pressPicks([hit("drawing", 20, "on-deck"), hit("bridges", 30), hit("drawing", 45, "under")], all)).toEqual([{ id: "on-deck", distance: 20 }]);
    expect(pressPicks([hit("bridges", 30), hit("drawing", 45, "under")], (l) => l !== "bridges")).toEqual([{ id: "under", distance: 45 }]);
  });
});

/** A kit whose models are a green box with vertex colours, there from the start or only once `arrive()` is called. */
function fakeKit(loaded = true) {
  const kit = new ModelKit();
  kit.onError = () => {};
  let ready = loaded;
  kit.get = () => {
    if (!ready) return null;
    const m = new Mesh(new BoxGeometry(1.8, 0.8, 0.6).translate(0, 0.4, 0), new MeshLambertMaterial({ color: "#00a650", vertexColors: true }));
    m.userData.shared = true;
    return new Group().add(m);
  };
  return { kit, arrive: () => { ready = true; kit.onLoad("bench"); } };
}
const materialsOf = (o: Object3D) => {
  const out: MeshLambertMaterial[] = [];
  o.traverse((c) => { const m = c as Mesh; if (m.isMesh) out.push(...((Array.isArray(m.material) ? m.material : [m.material]) as MeshLambertMaterial[])); });
  return out;
};

describe("whiteGhostOf (another person's placement under way)", () => {
  it("builds without a three.js error (an empty add() logs one; seen by check 25 on 2026-11-02)", () => {
    const errors: unknown[] = [];
    const before = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      expect(whiteGhostOf(fakeKit().kit, "add-bench", 1.8, "square")).not.toBeNull();
    } finally { console.error = before; }
    expect(errors).toEqual([]);
  });
  it("stands the type's object in translucent white, with no colour of the type's anywhere and no shadow", () => {
    const obj = whiteGhostOf(fakeKit().kit, "add-bench", 1.8, "square")!;
    expect(obj).not.toBeNull();
    const mats = materialsOf(obj);
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) {
      expect(m.color.getHexString()).toBe("ffffff");
      expect(m.vertexColors).toBe(false);
      expect(m.map ?? null).toBeNull();
      expect(m.opacity).toBeCloseTo(0.45, 6);
    }
    obj.traverse((o) => { expect(o.castShadow).toBe(false); expect(o.receiveShadow).toBe(false); });
    expect(obj.userData.feet).toHaveLength(4);
    expect(obj.userData.heightM).toBeCloseTo(0.8, 5); // how tall it stands, for the plate above it
  });
  it("is nothing while the model loads, for a route, and for create-your-own (the white footprint alone shows)", () => {
    expect(whiteGhostOf(fakeKit(false).kit, "add-bench", 1.8, "square")).toBeNull();
    expect(whiteGhostOf(fakeKit().kit, "add-bike-lane", 1.5, "circle")).toBeNull();
    expect(whiteGhostOf(fakeKit().kit, "create-your-own", 4, "circle")).toBeNull();
  });
});

describe("whiteGhostOf, drawn cheaply", () => {
  it("merges a model of many meshes into one mesh, one draw call, keeping its shape", () => {
    const kit = new ModelKit();
    kit.onError = () => {};
    kit.get = () => {
      const g = new Group();
      for (let i = 0; i < 5; i++) {
        const geo = new BoxGeometry(0.3, 0.8, 0.6).translate(-0.6 + 0.3 * i, 0.4, 0);
        // a mix of indexed and not
        const m = new Mesh(i === 2 ? geo.toNonIndexed() : geo, new MeshLambertMaterial({ color: ["#00a650", "#dc343b", "#3a6fd8", "#eeeeee", "#222222"][i]!, vertexColors: i === 0 }));
        m.userData.shared = true;
        g.add(m);
      }
      return g;
    };
    const obj = whiteGhostOf(kit, "add-bench", 1.8, "square")!;
    const meshes: Mesh[] = [];
    obj.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
    expect(meshes).toHaveLength(1);
    expect(meshes[0]!.userData.shared).toBeFalsy(); // its own merged geometry, freed with it
    const box = new Box3().setFromObject(obj);
    expect(box.max.x - box.min.x).toBeCloseTo(1.5, 5);
    expect(box.max.y).toBeCloseTo(0.8, 5);
  });
});

describe("standAt", () => {
  it("puts an object where it stands, turned clockwise from north", () => {
    const obj = whiteGhostOf(fakeKit().kit, "add-bench", 1.8, "square")!;
    standAt(obj, () => 7, 10, 20, 90);
    expect(obj.position.toArray()).toEqual([10, 7, -20]);
    expect(obj.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
  });
});

describe("GhostObjectPool", () => {
  it("hands out one object per take, takes them back per type and reuses them", () => {
    const pool = new GhostObjectPool(fakeKit().kit, 4);
    const a = pool.take("add-bench", 1.8, "square")!, b = pool.take("add-bench", 1.8, "square")!;
    expect(a).not.toBe(b);
    expect(pool.live).toBe(2);
    pool.give(a);
    expect(pool.live).toBe(1);
    expect(pool.idle).toBe(1);
    expect(pool.take("add-bench", 1.8, "square")).toBe(a); // the same look comes back from the pool
    expect(pool.take("add-tree", 3, "circle")).not.toBe(a); // another type is built for itself
  });
  it("holds at most its capacity, live and idle together", () => {
    const pool = new GhostObjectPool(fakeKit().kit, 3);
    const got = [pool.take("add-bench", 1.8, "square"), pool.take("add-bench", 1.8, "square"), pool.take("add-tree", 3, "circle")];
    expect(pool.take("add-tree", 3, "circle")).toBeNull();
    pool.give(got[0]!);
    expect(pool.take("add-planter-boxes", 1, "square")).not.toBeNull(); // the idle bench makes way
    expect(pool.live + pool.idle).toBeLessThanOrEqual(3);
  });
  it("counts each model's arrival, so what waited for one is built then", () => {
    const { kit, arrive } = fakeKit(false);
    const pool = new GhostObjectPool(kit, 4);
    let told = 0;
    pool.onArrive = () => { told++; };
    expect(pool.take("add-bench", 1.8, "square")).toBeNull();
    const epoch = pool.epoch;
    arrive();
    expect(pool.epoch).toBe(epoch + 1);
    expect(told).toBe(1);
    expect(pool.take("add-bench", 1.8, "square")).not.toBeNull();
  });
});

/** The real models, parsed from their files (quantized, as the browser gets them), in a kit that has them all. */
const REAL = new Map<string, Object3D>();
async function loadReal(name: keyof typeof MODELS, file: string) {
  const buf = readFileSync(fileURLToPath(new URL(file, import.meta.url)));
  await MeshoptDecoder.ready;
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
  REAL.set(name, normalise(gltf.scene, MODELS[name]));
}
function realKit(missing: string[] = []) {
  const kit = new ModelKit();
  kit.onError = () => {};
  kit.get = (name) => (missing.includes(name) ? null : REAL.get(name)?.clone() ?? null);
  return kit;
}
const sizeOf = (o: Object3D) => new Box3().setFromObject(o, true).getSize(new Vector3()); // precise: a turned part's own box overstates it

describe("whiteGhostOf on the real (quantized) models", () => {
  beforeAll(async () => {
    await loadReal("bench", "../40-vote-on-proposals/models/bench.glb");
    await loadReal("food-truck", "../40-vote-on-proposals/models/food-truck.glb");
    await loadReal("pickleball-net", "../40-vote-on-proposals/models/pickleball-net.glb");
    await loadReal("city-tree", "../20-show-the-ground/models/trees/tree5_cityedit.glb");
    await loadReal("city-tree-medium", "../20-show-the-ground/models/trees/lod/tree5_cityedit-medium.glb");
    await loadReal("city-tree-low", "../20-show-the-ground/models/trees/lod/tree5_cityedit-low.glb");
  });
  it("keeps each object's real shape and size when its parts are merged (a model's quantized parts, and a court's slab with its net)", () => {
    for (const [typeId, widthM] of [["add-bench", 1.8], ["food-truck", 7], ["add-tree", 5], ["pickleball-court", 18.3]] as const) {
      const kit = realKit();
      const want = sizeOf(pointObject(kit, typeId, widthM, "square"));
      const obj = whiteGhostOf(kit, typeId, widthM, "square");
      expect(obj, typeId).not.toBeNull();
      const got = sizeOf(obj!);
      for (const k of ["x", "y", "z"] as const) expect(Math.abs(got[k] - want[k]), `${typeId} ${k}`).toBeLessThan(0.02);
      let bodies = 0;
      obj!.traverse((o) => { if (o.name === "white-ghost-body") bodies++; });
      expect(bodies, `${typeId}: one merged body (a tree's nearest level only, not its three superimposed)`).toBe(1);
      obj!.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        expect(m.userData.ghost, `${typeId} ${m.name}`).toBe(true); // the skirt too
        if (m.name !== "white-ghost-body") return;
        const pos = (m.geometry as BufferGeometry).getAttribute("position");
        expect(pos.array, typeId).toBeInstanceOf(Float32Array);
      });
    }
  });
  it("builds a court again once its net's model arrives, never keeping the stand-in net (pooled or live)", () => {
    const kit = realKit(["pickleball-net"]);
    const pool = new GhostObjectPool(kit, 8);
    const early = pool.take("pickleball-court", 18.3, "square");
    if (early) { expect(pool.current(early)).toBe(true); pool.give(early); }
    kit.get = (name) => REAL.get(name)?.clone() ?? null;
    kit.onLoad("pickleball-net");
    if (early) expect(pool.current(early)).toBe(false);
    const later = pool.take("pickleball-court", 18.3, "square")!;
    expect(later).not.toBe(early);
    expect(pool.current(later)).toBe(true);
  });
});

describe("whiteGhostOf, a mirrored part", () => {
  it("keeps its faces outward (the winding turned with the mirror)", () => {
    const kit = new ModelKit();
    kit.onError = () => {};
    kit.get = () => {
      const m = new Mesh(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new MeshLambertMaterial());
      m.scale.x = -1;
      m.userData.shared = true;
      return new Group().add(m);
    };
    const obj = whiteGhostOf(kit, "add-bench", 1.8, "square")!;
    const body = obj.getObjectByName("white-ghost-body") as Mesh;
    const pos = body.geometry.getAttribute("position"), nor = body.geometry.getAttribute("normal");
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
      const face = b.sub(a).cross(c.sub(a));
      expect(face.dot(n.fromBufferAttribute(nor, t))).toBeGreaterThan(0);
    }
  });
});

describe("a soft area on a slope (Eric, 2026-11-01: the meadow \"intersects the hill weirdly\")", () => {
  // the bank again: half a metre up per metre north
  const worldOf = (o: Object3D) => o.getWorldPosition(new Vector3());
  const groundUnder = (w: Vector3) => bank(w.x, -w.z);
  const drapeErrors = (obj: Object3D) => {
    obj.updateMatrixWorld(true);
    const out: number[] = [];
    obj.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || !m.userData.drape) return;
      const p = m.geometry.getAttribute("position"), v = new Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); out.push(Math.abs(v.y - (groundUnder(v) + DRAPE_LIFT_M))); }
    });
    return out;
  };

  it("lays the meadow's ground on the hill wherever it stands and however it is turned, with no skirt", () => {
    const meadow = pointObject(fakeKit().kit, "pollinator-meadow", 24, "circle");
    for (const [x, y, turn] of [[0, 0, 0], [30, -12, 35], [-5, 40, 200]] as const) {
      standAt(meadow, bank, x, y, turn);
      const errs = drapeErrors(meadow);
      expect(errs.length).toBeGreaterThan(300);
      expect(Math.max(...errs)).toBeLessThan(0.001);
    }
    expect(meadow.getObjectByName("skirt")).toBeUndefined();
    expect(meadow.position.y).toBeCloseTo(bank(-5, 40), 6); // its base: the ground at its centre
  });

  it("settles what stands on it (the flowers, the tables, the dog run's bench) at its own feet, not at the centre's height", () => {
    for (const [id, w] of [["pollinator-meadow", 24], ["picnic-area", 14], ["dog-run", 14]] as const) {
      const obj = pointObject(fakeKit().kit, id, w, id === "dog-run" ? "square" : "circle");
      standAt(obj, () => 0, 0, 0, 0);
      obj.updateMatrixWorld(true);
      const rest = new Map<Object3D, number>();
      for (const c of obj.children) if (!c.userData.drape) rest.set(c, worldOf(c).y);
      standAt(obj, bank, 0, 0, 20);
      obj.updateMatrixWorld(true);
      let far = 0;
      for (const [c, y0] of rest) {
        const w = worldOf(c), lift = w.y - groundUnder(w) - y0;
        far = Math.max(far, Math.abs(-w.z));
        // a rider wider than a pad (a fence) stands at the ground at its centre; one on feet settles at most MAX_SINK_M
        expect(lift, `${id}: ${c.name || c.type} at ${w.x.toFixed(1)}, ${(-w.z).toFixed(1)}`).toBeLessThanOrEqual(0.001);
        expect(lift, id).toBeGreaterThanOrEqual(-MAX_SINK_M - 0.001);
      }
      expect(far, id).toBeGreaterThan(3); // some rider stands metres up or down the bank
    }
  });

  it("stands what is on a soft area on its surface, DRAPE_LIFT_M over the ground, not under it", () => {
    for (const [id, w] of [["pollinator-meadow", 24], ["picnic-area", 14], ["dog-run", 14]] as const) {
      const obj = pointObject(fakeKit().kit, id, w, id === "dog-run" ? "square" : "circle");
      const riders = obj.children.filter((c) => !c.userData.drape);
      expect(riders.length, id).toBeGreaterThan(0);
      const rest = new Map(riders.map((c) => [c, c.position.y]));
      standAt(obj, () => 0, 0, 0, 0);
      for (const [c, y0] of rest) expect(c.position.y, `${id}: ${c.name || c.type}`).toBeCloseTo(y0 + DRAPE_LIFT_M, 6);
      standAt(obj, () => 0, 0, 0, 40); // stood again, it does not rise again
      for (const [c, y0] of rest) expect(c.position.y, `${id}: ${c.name || c.type}`).toBeCloseTo(y0 + DRAPE_LIFT_M, 6);
    }
  });

  it("draws a pad's meshes after every draped surface (15's PAD_ORDER), so it shows over a lawn or a path", () => {
    for (const [id, w] of [["basketball-court", 14], ["add-pedestrian-plaza", 12]] as const) {
      const pad = footed(pointObject(fakeKit().kit, id, w, "square"), id, "a-drawing");
      expect(pad.userData.footing, id).toBe("pad");
      let meshes = 0;
      pad.traverse((o) => { if ((o as Mesh).isMesh && !o.userData.draped) { meshes++; expect(o.renderOrder, `${id}: ${o.name || o.type}`).toBe(PAD_ORDER); } });
      expect(meshes, id).toBeGreaterThan(1);
    }
    const bench = footed(pointObject(fakeKit().kit, "add-bench", 1.8, "square"), "add-bench", "b");
    bench.traverse((o) => expect(o.renderOrder).toBe(0)); // furniture is drawn as it was
  });

  it("keeps a court flat on its pad, over the highest ground under it, with its skirt down the bank", () => {
    const court = pointObject(fakeKit().kit, "tennis-court", 30, "square");
    court.userData.feet = feetOf(court);
    court.add(padSkirt(court, court.userData.feet));
    standAt(court, bank, 0, 0, 0);
    expect(drapeErrors(court)).toHaveLength(0);
    expect(court.getObjectByName("skirt")!.visible).toBe(true);
    expect(court.position.y).toBeCloseTo(standOn(bank, 0, 0, court.userData.feet, 0).y, 6);
    expect(court.position.y).toBeGreaterThan(0); // the bank rises to the north: its north edge is clear of the hill, not in it
  });

  it("drapes a live ghost's ground too: kept apart from the merged white body", () => {
    const obj = whiteGhostOf(fakeKit().kit, "pollinator-meadow", 24, "circle")!;
    expect(obj.getObjectByName("skirt")).toBeUndefined();
    standAt(obj, bank, 8, 8, 10);
    const errs = drapeErrors(obj);
    expect(errs.length).toBeGreaterThan(300);
    expect(Math.max(...errs)).toBeLessThan(0.001);
    // and its merged flowers follow the bank, each part as high over the ground under it as it stood on the flat
    const body = obj.getObjectByName("white-ghost-body") as Mesh;
    const p = body.geometry.getAttribute("position"), v = new Vector3();
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(body.matrixWorld); const d = v.y - groundUnder(v); lo = Math.min(lo, d); hi = Math.max(hi, d); }
    expect(lo).toBeGreaterThan(-0.05);
    expect(hi).toBeLessThan(1.2 + DRAPE_LIFT_M); // the tallest flower's top: 0.75 + 0.34 m, on the ground's surface
  });
});

const place = (typeId: string, shape: "square" | "circle", widthM: number): Submission =>
  ({ id: "a", kind: "point", typeId, shape, widthM, rotationDeg: 30, coords: [[10, -5, 0]] } as unknown as Submission);
const built = (feet: [number, number][]) => { const g = new Group(); g.userData.feet = feet; return g; };

/** A kit whose models are plain boxes of the catalogue's real sizes (a 6.62 m truck, a 2.8 m stall), there from the start. */
function sizedKit(): ModelKit {
  const kit = new ModelKit();
  kit.onError = () => {};
  kit.get = (name) => {
    const { sizeM, along } = MODELS[name];
    const [w, h, d] = along === "height" ? [sizeM * 0.3, sizeM, sizeM * 0.3] : [sizeM, sizeM * 0.4, sizeM * 0.35];
    const m = new Mesh(new BoxGeometry(w, h, d).translate(0, h / 2, 0), new MeshLambertMaterial({ color: "#888888" }));
    m.userData.shared = true;
    return new Group().add(m);
  };
  return kit;
}

describe("what is no pad does not stand like one (Morwenna, 2026-11-20: a row of market stalls on a grey wedge, its uphill end in the hill)", () => {
  // a hill rising 20 cm per metre to the east (the park's steeper lawns)
  const hill = (x: number, _y: number) => 0.2 * x;
  const at = (o: Object3D, east: number, north: number) => { o.updateMatrixWorld(true); return new Vector3(east, 0, -north).applyMatrix4(o.matrixWorld); };
  const stood = (id: string, w: number, ground = hill, turn = 0) => { const o = footed(pointObject(sizedKit(), id, w, "square"), id); standAt(o, ground, 0, 0, turn); o.updateMatrixWorld(true); return o; };

  it("says how each kind meets the ground: a slab is a pad, separate things stand apart, one long thing leans", () => {
    const how = (id: string, w: number) => footed(pointObject(sizedKit(), id, w, "square"), id).userData.footing;
    for (const [id, w] of [["tennis-court", 30], ["add-pedestrian-plaza", 20], ["skate-park", 20], ["spray-shower", 8], ["comfort-station", 10], ["performance-stage", 10]] as const) expect(how(id, w), id).toBe("pad");
    for (const [id, w] of [["market-stalls", 12], ["add-seating", 9], ["chess-tables", 8], ["granite-blocks", 6], ["fix-dangerous-intersection", 25], ["daylight-this-corner", 6], ["pollinator-meadow", 12]] as const) expect(how(id, w), id).toBe("apart");
    for (const [id, w] of [["food-truck", 7], ["add-bus-shelter", 4], ["add-citibike-station", 8], ["playground", 15], ["swings", 6], ["fitness-station", 10]] as const) expect(how(id, w), id).toBe("lean");
    for (const [id, w] of [["add-bench", 1.8], ["add-tree", 1.5], ["ping-pong-table", 5], ["drinking-fountain", 1.5]] as const) expect(how(id, w), id).toBe("settle");
  });

  it("stands each market stall on the ground under its own feet, with no skirt under the row", () => {
    const row = stood("market-stalls", 12);
    expect(row.getObjectByName("skirt")).toBeUndefined();
    const stalls = row.children.filter((c) => c.name !== "skirt");
    expect(stalls.length).toBe(4);
    const heights = stalls.map((c) => { const w = c.getWorldPosition(new Vector3()); return { x: w.x, over: w.y - hill(w.x, -w.z) }; });
    // each stall's base is at the ground under its middle or a little into it (its uphill feet), never a pad's half-metre
    for (const h of heights) { expect(h.over, `stall at ${h.x.toFixed(1)} m`).toBeLessThanOrEqual(0.001); expect(h.over).toBeGreaterThanOrEqual(-MAX_SINK_M - 0.001); }
    // the row climbs the hill: its ends are more than a metre apart in height
    const ys = stalls.map((c) => c.getWorldPosition(new Vector3()).y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(1);
  });

  it("leans a food truck with the hill, so neither end is buried or floats, and hangs no skirt under it", () => {
    const truck = stood("food-truck", 7);
    expect(truck.getObjectByName("skirt")).toBeUndefined();
    const feet = truck.userData.feet as [number, number][];
    expect(Math.max(...feet.map((f) => f[0])) - Math.min(...feet.map((f) => f[0]))).toBeGreaterThan(PAD_M);
    for (const [fx, fy] of feet) { const w = at(truck, fx, fy); expect(Math.abs(w.y - hill(w.x, -w.z)), `the foot at ${fx.toFixed(1)}, ${fy.toFixed(1)}`).toBeLessThan(0.03); }
    // the same however it is turned
    const turned = stood("food-truck", 7, hill, 70);
    for (const [fx, fy] of feet) { const w = at(turned, fx, fy); expect(Math.abs(w.y - hill(w.x, -w.z))).toBeLessThan(0.03); }
  });

  it("stands a long thing upright again on flat ground, and never leans it more than MAX_LEAN_DEG", () => {
    const truck = stood("food-truck", 7);
    standAt(truck, () => 3, 0, 0, 0);
    expect(at(truck, 0, 0).y).toBeCloseTo(3, 6);
    expect(new Vector3(0, 1, 0).applyQuaternion(truck.quaternion).y).toBeCloseTo(1, 9);
    const cliff = (x: number) => 1.5 * x;
    standAt(truck, cliff, 0, 0, 0);
    const tilt = Math.acos(new Vector3(0, 1, 0).applyQuaternion(truck.quaternion).y) * 180 / Math.PI;
    expect(tilt).toBeCloseTo(MAX_LEAN_DEG, 3);
    expect(leanOn(hill, 0, 0, [[3, 1], [3, -1], [-3, 1], [-3, -1]], 0)).toMatchObject({ east: expect.closeTo(0.2, 6), north: expect.closeTo(0, 6), y: expect.closeTo(0, 6) });
  });

  it("keeps a court a pad: level over the highest ground under it, its skirt down the hill", () => {
    const court = stood("tennis-court", 30);
    expect(court.getObjectByName("skirt")!.visible).toBe(true);
    expect(new Vector3(0, 1, 0).applyQuaternion(court.quaternion).y).toBeCloseTo(1, 9);
    expect(court.position.y).toBeCloseTo(standOn(hill, 0, 0, court.userData.feet, 0).y, 6);
    expect(court.position.y).toBeGreaterThan(0);
  });

  it("stands a neighbour's live ghost of a row the same way: no skirt, its parts following the ground", () => {
    const ghost = whiteGhostOf(sizedKit(), "market-stalls", 12, "square")!;
    expect(ghost.getObjectByName("skirt")).toBeUndefined();
    const tall = () => { const box = new Box3().setFromObject(ghost.children[0]!); return box.max.y - box.min.y; };
    standAt(ghost, () => 0, 0, 0, 0);
    const flat = tall();
    standAt(ghost, hill, 5, 0, 0);
    expect(tall() - flat).toBeGreaterThan(1.5); // the hill under the row's ends
  });
});

describe("two pads at one height (Brook 2, 2026-11-20: overlapping objects show patchy surfaces)", () => {
  it("lifts each pad a few millimetres by its drawing's id, so one court's surface is always over the other's", () => {
    const a = padLiftOf("3f2c"), b = padLiftOf("9a11");
    expect(a).not.toBe(b);
    for (const v of [a, b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(0.02); }
    expect(padLiftOf("3f2c")).toBe(a);
    const court = footed(pointObject(sizedKit(), "tennis-court", 30, "square"), "tennis-court", "3f2c");
    standAt(court, () => 5, 0, 0, 0);
    expect(court.position.y).toBeCloseTo(5 + PAD_CLEAR_M + a, 9); // on the flat: clear of the ground, then its own lift
    // furniture stands where it stood
    const bench = footed(pointObject(sizedKit(), "add-bench", 1.8, "square"), "add-bench", "3f2c");
    standAt(bench, () => 5, 0, 0, 0);
    expect(bench.position.y).toBe(5);
  });
});

describe("the ground cut out under a placed object", () => {
  it("cuts under a slab, a pad, a deck or a floor, never under furniture on legs, a tree, a soft area or create-your-own", () => {
    for (const t of ["pickleball-court", "tennis-court", "skate-park", "performance-stage", "add-pedestrian-plaza", "cafe-kiosk"]) expect(solidFootprint(t), t).toBe(true);
    for (const t of ["add-bench", "add-seating", "add-tree", "lawn", "pollinator-meadow", "rain-garden", "food-truck", "create-your-own", "add-bike-lane"]) expect(solidFootprint(t), t).toBe(false);
  });
  it("takes the base from the object's feet as built (a court's pad, not the drawing's square), where it stands and turned", () => {
    const b = solidBaseOf(place("pickleball-court", "square", 18.3), built([[-9.15, -4.6], [-9.15, 4.6], [9.15, -4.6], [9.15, 4.6]]));
    expect(b).toEqual({ x: 10, y: -5, rotationDeg: 30, box: [-9.15, -4.6, 9.15, 4.6], radiusM: null });
    expect(solidBaseOf(place("add-pedestrian-plaza", "circle", 20), built([[-10, -10], [10, 10]]))?.radiusM).toBe(10);
  });
  it("has no base for a kind that is not solid, or before the object has feet", () => {
    expect(solidBaseOf(place("add-bench", "square", 1.8), built([[-0.9, -0.3], [0.9, 0.3]]))).toBeNull();
    expect(solidBaseOf(place("tennis-court", "square", 16), new Group())).toBeNull();
  });
});

describe("a rectangle's object (Eric, 2026-11-04: sized to the smallest cross-length and centred on it)", () => {
  const place = (over: Partial<Submission>): Submission => ({ id: "p", kind: "point", typeId: "add-bench", widthM: 4, shape: "square", color: "#000000", coords: [[0, 0, 0]], authorId: "a", votes: [], createdAt: 1, ...over });
  it("takes the smaller of width and length; a square or a circle its width", () => {
    expect(objectSizeOf(place({ lengthM: 8 }))).toBe(4);
    expect(objectSizeOf(place({ widthM: 6, lengthM: 2.5 }))).toBe(2.5);
    expect(objectSizeOf(place({}))).toBe(4);
    expect(objectSizeOf(place({ shape: "circle", lengthM: 1 }))).toBe(4);
  });
});

it("ghosts a tree from its nearest level alone: the triangles of the original, not of its three levels together", async () => {
  await loadReal("city-tree", "../20-show-the-ground/models/trees/tree5_cityedit.glb");
  await loadReal("city-tree-medium", "../20-show-the-ground/models/trees/lod/tree5_cityedit-medium.glb");
  await loadReal("city-tree-low", "../20-show-the-ground/models/trees/lod/tree5_cityedit-low.glb");
  const tris = (o: Object3D) => { let n = 0; o.traverse((c) => { const m = c as Mesh; if (m.isMesh) n += (m.geometry.index?.count ?? m.geometry.getAttribute("position").count) / 3; }); return n; };
  const full = tris(REAL.get("city-tree")!), ghost = tris(whiteGhostOf(realKit(), "add-tree", 5, "circle")!);
  expect(ghost).toBe(full);
});

describe("instanceRepeats: one draw for each repeated piece of an object (a garden's beds, a rain garden's tufts)", () => {
  const piece = (geo: BoxGeometry, mat: MeshLambertMaterial, x: number, z: number, y = 0) => { const m = new Mesh(geo, mat); m.position.set(x, y, z); return m; };
  it("turns the meshes that share a geometry and a material into one instanced mesh, each where it stood", () => {
    const geo = new BoxGeometry(1, 1, 1), mat = new MeshLambertMaterial(), other = new MeshLambertMaterial();
    const obj = new Group(), soft = new Group(); obj.add(soft); obj.position.set(100, 5, -40); obj.rotation.y = 0.3;
    soft.add(piece(geo, mat, 0, 0), piece(geo, mat, 3, 0, 0.4), piece(geo, mat, 0, 2), piece(geo, other, 5, 5));
    const before = new Box3().setFromObject(obj);
    instanceRepeats(obj);
    const meshes: Mesh[] = []; obj.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
    expect(meshes.length).toBe(2);
    const inst = meshes.find((m) => (m as InstancedMesh).isInstancedMesh) as InstancedMesh;
    expect(inst.count).toBe(3);
    const after = new Box3().setFromObject(obj);
    for (const k of ["min", "max"] as const) expect(after[k].distanceTo(before[k])).toBeLessThan(1e-6);
  });
  it("leaves alone what is laid or shaped one by one: a draped ground, a following body, a tree's levels of detail, a skirt", () => {
    const geo = new BoxGeometry(1, 1, 1), mat = new MeshLambertMaterial();
    const obj = new Group();
    const a = piece(geo, mat, 0, 0), b = piece(geo, mat, 2, 0); a.userData.drape = true; b.userData.drape = true;
    const lod = new LOD(); lod.addLevel(piece(geo, mat, 0, 0), 0); lod.addLevel(piece(geo, mat, 0, 0), 100);
    obj.add(a, b, lod);
    instanceRepeats(obj);
    let instanced = 0; obj.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) instanced++; });
    expect(instanced).toBe(0);
  });
});

describe("instanceRepeats, after the second review", () => {
  const piece = (geo: BoxGeometry, mat: MeshLambertMaterial, x: number) => { const m = new Mesh(geo, mat); m.position.x = x; return m; };
  it("leaves a hidden piece hidden (it is not instanced), and keeps a mirrored piece apart from the others", () => {
    const geo = new BoxGeometry(1, 1, 1), mat = new MeshLambertMaterial();
    const obj = new Group(), hidden = new Group(); hidden.visible = false;
    hidden.add(piece(geo, mat, 0), piece(geo, mat, 2));
    const mirrored = piece(geo, mat, 4); mirrored.scale.x = -1;
    obj.add(hidden, piece(geo, mat, 6), piece(geo, mat, 8), mirrored);
    instanceRepeats(obj);
    const inst: InstancedMesh[] = []; obj.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) inst.push(o as InstancedMesh); });
    expect(inst.map((m) => m.count)).toEqual([2]); // the two plain visible ones; the hidden ones and the mirrored one stay meshes
    expect(hidden.children.length).toBe(2);
  });
  it("keeps only the disposal flags of its pieces, and marks itself instanced", () => {
    const geo = new BoxGeometry(1, 1, 1), mat = new MeshLambertMaterial();
    const obj = new Group(), a = piece(geo, mat, 0), b = piece(geo, mat, 2);
    a.userData = { shared: true, restY: 3, feet: [[0, 0]], laidAt: "x" }; b.userData = { shared: true };
    obj.add(a, b);
    instanceRepeats(obj);
    const inst = obj.children.find((o) => (o as InstancedMesh).isInstancedMesh)!;
    expect(inst.userData).toEqual({ shared: true, instanced: true });
  });
});

describe("a proposal whose object cannot be built", () => {
  const bench = (id: string): Submission => ({ id, kind: "point", typeId: "add-bench", widthM: 2, shape: "circle", color: "#777777", coords: [[1, 2, 0]], waypoints: null,
    authorId: "a", authorName: "A", votes: [{ voterId: "a", dir: 1 }], createdAt: 1, note: null } as unknown as Submission);
  type Inside = { build(s: Submission): Object3D; renderNow(): void };

  it("is left out and said once: every other proposal still gets its object, the pins are brought in step and the frame is asked for", () => {
    const shown = [bench("first"), bench("bad"), bench("last")];
    const requestRender = vi.fn(), sync = vi.fn(), said: string[] = [];
    const ground = { scene: new Group(), requestRender, surfaceHeightAt: () => 0, shadeByTier: () => {} } as unknown as ConstructorParameters<typeof DrawingObjects>[0];
    const tool = { visible: () => shown, visibleChanges: () => [], objectStrength: () => 1, isProvisional: () => false, selectedIds: () => [], selected: () => null, draft: null,
      subs: new Map(shown.map((s) => [s.id, s])) } as unknown as ConstructorParameters<typeof DrawingObjects>[1];
    const objects = new DrawingObjects(ground, tool, (e, what) => { said.push(`${what}: ${(e as Error).message}`); });
    objects.pins = { sync };
    (objects as unknown as Inside).build = (s) => { if (s.id === "bad") throw new Error("a part of its model is missing"); return new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()); };
    (objects as unknown as Inside).renderNow();
    expect(objects.stats("first")).not.toBeNull();
    expect(objects.stats("last")).not.toBeNull();      // the one after the bad one: it was never built
    expect(objects.stats("bad")).toBeNull();
    expect(sync).toHaveBeenCalledTimes(1);
    expect((sync.mock.calls[0]![0] as Submission[]).map((s) => s.id)).toEqual(["first", "bad", "last"]);  // its pin still stands: the proposal can be opened
    expect(requestRender).toHaveBeenCalledTimes(1);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/a part of its model is missing/);
    (objects as unknown as Inside).renderNow();        // every later frame tries it again, quietly
    expect(said).toHaveLength(1);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

