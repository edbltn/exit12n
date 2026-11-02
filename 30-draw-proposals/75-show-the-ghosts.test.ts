import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Color, Group, type InstancedBufferGeometry, Mesh, MeshLambertMaterial, type Object3D, PerspectiveCamera, Scene } from "three";
import { ModelKit } from "@vote-on-proposals/15-model-each-proposal";
import { TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { GhostObjectPool } from "./55-raise-the-objects";
import { FOOTPRINT, GhostLayer, LIMITS, LOOK, SlotPool, Trail, footprintKind, atlasLayout, cellOf, effectAt, farthest, hashOf, paler, particleDirections, plateKeyOf, uvOf, type GhostIn } from "./75-show-the-ghosts";

describe("the ghosts' colour", () => {
  it("keeps the hue and takes 55 % lightness", () => {
    const hsl = { h: 0, s: 0, l: 0 }, src = { h: 0, s: 0, l: 0 };
    new Color("#00a650").getHSL(src);
    const p = paler("#00a650");
    new Color(p.css).getHSL(hsl);
    expect(hsl.h).toBeCloseTo(src.h, 2);
    expect(hsl.l).toBeCloseTo(0.55, 2);
    expect(paler("not a colour").css).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("the atlas and its slots", () => {
  it("hands out the lowest free slot, at most the capacity, and reuses released ones", () => {
    const pool = new SlotPool(3);
    expect([pool.acquire("a"), pool.acquire("b"), pool.acquire("c"), pool.acquire("d")]).toEqual([0, 1, 2, null]);
    expect(pool.acquire("b")).toBe(1); // the same key keeps its slot
    pool.release("a");
    expect(pool.extent).toBe(3);
    expect(pool.acquire("e")).toBe(0);
    pool.release("c");
    expect(pool.extent).toBe(2);
    expect(pool.used).toBe(2);
  });
  it("grows four rows at a time and fits every slot inside the texture without overlap", () => {
    const one = atlasLayout(1, 2), full = atlasLayout(LIMITS.ghosts, 2);
    expect(one.height).toBe(one.strip + 4 * one.cellH);
    expect(full.height).toBe(full.strip + 16 * full.cellH);
    expect(atlasLayout(17, 1).height).toBe(atlasLayout(32, 1).height);
    const rects = Array.from({ length: LIMITS.ghosts }, (_, s) => { const c = cellOf(s, full); return uvOf(c.x, c.y, full.cellW, full.cellH, full); });
    for (const [u, v, w, h] of rects) {
      expect(u).toBeGreaterThanOrEqual(0); expect(v).toBeGreaterThanOrEqual(-1e-9);
      expect(u + w).toBeLessThanOrEqual(1 + 1e-9); expect(v + h).toBeLessThanOrEqual(1 + 1e-9);
    }
    const keys = new Set(rects.map((r) => r.map((x) => x.toFixed(6)).join()));
    expect(keys.size).toBe(LIMITS.ghosts);
    // the dot's strip sits above the first row (v counts from the bottom: the texture is flipped)
    const dot = uvOf(0, 0, 32 * full.scale, 32 * full.scale, full), first = uvOf(0, full.strip, full.cellW, full.cellH, full);
    expect(dot[1]).toBeGreaterThanOrEqual(first[1] + first[3] - 1e-9);
    // a full atlas at 2x stays a modest texture
    expect(full.width * full.height * 4).toBeLessThan(17e6);
  });
  it("finds the farthest ghost from the view's centre", () => {
    expect(farthest([["a", { x: 1, y: 0 }], ["b", { x: -5, y: 0 }], ["c", { x: 0, y: 3 }]], 0, 0)).toEqual({ key: "b", d: 5 });
    expect(farthest([], 0, 0)).toBeNull();
  });
});

describe("the placement effect", () => {
  it("widens the ring and fades everything to nothing in its time", () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map(effectAt);
    for (let i = 1; i < steps.length; i++) expect(steps[i]!.ring).toBeGreaterThan(steps[i - 1]!.ring);
    expect(steps[4]!.ringOpacity).toBe(0);
    expect(steps[4]!.opacity).toBe(0);
    expect(steps[2]!.rise).toBeGreaterThan(steps[0]!.rise);
  });
  it("throws 12 particles round, the same for the same seed and different for another", () => {
    const a = particleDirections(hashOf("sub-1")), b = particleDirections(hashOf("sub-1")), c = particleDirections(hashOf("sub-2"));
    expect(a).toHaveLength(LIMITS.particles);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    const angles = a.map(([x, y]) => Math.atan2(y, x)).sort((p, q) => p - q);
    expect(angles[angles.length - 1]! - angles[0]!).toBeGreaterThan(Math.PI * 1.5); // all the way round
  });
});

/** The layer against a stand-in ground (no DOM: the plates are not drawn, everything else runs). */
function layerOnAFakeGround() {
  const scene = new Scene();
  let frames = 0;
  const ground = { scene, camera: new PerspectiveCamera(), canvas: { clientHeight: 800 } as HTMLCanvasElement, requestRender: () => { frames++; }, surfaceHeightAt: () => 10 };
  const layer = new GhostLayer(ground, { centre: () => ({ x: 0, y: 0 }) });
  return { layer, scene, camera: ground.camera, frames: () => frames };
}
const ghost = (who: string, x: number, y = 0): GhostIn => ({ who, name: "Maya", typeId: "add-bench", label: "Bench", x, y, turn: 0, shape: "circle", r: 1 });

describe("the ghost layer", () => {
  it("glides a ghost between ticks, hovering 2 m over the ground, then rests (no more frames)", () => {
    const { layer } = layerOnAFakeGround();
    layer.upsert(ghost("a", 0), 0);
    expect(layer.frame(0)).toBe(true); // fading in
    const centre = layer.mesh.geometry.getAttribute("iCenter");
    expect(layer.mesh.geometry.instanceCount).toBe(2); // its plate and its dot on the ground
    expect(centre.getY(0)).toBe(10 + LOOK.hoverM);
    expect(centre.getY(1)).toBe(10);
    layer.upsert(ghost("a", 10), 1000);
    layer.frame(1000 + LOOK.glideMs / 2);
    expect(centre.getX(0)).toBeCloseTo(5, 5);
    expect(layer.frame(1000 + LOOK.glideMs)).toBe(false);
    expect(centre.getX(0)).toBe(10);
  });
  it("fades a ghost that went and gives its slot back; the socket closing takes them all", () => {
    const { layer } = layerOnAFakeGround();
    layer.upsert(ghost("a", 0), 0); layer.upsert(ghost("b", 5), 0);
    layer.remove("a", 500);
    expect(layer.frame(500 + LOOK.fadeMs / 2)).toBe(true);
    layer.frame(500 + LOOK.fadeMs);
    expect(layer.count).toBe(1);
    expect(layer.mesh.geometry.instanceCount).toBe(2);
    layer.clear();
    layer.frame(2000);
    expect(layer.count).toBe(0);
    expect(layer.mesh.visible).toBe(false);
  });
  it("shows at most 64, a nearer newcomer displacing the farthest", () => {
    const { layer } = layerOnAFakeGround();
    for (let i = 0; i < LIMITS.ghosts; i++) layer.upsert(ghost(`g${i}`, 100 + i), 0);
    layer.upsert(ghost("far", 5000), 0);
    expect(layer.count).toBe(LIMITS.ghosts);
    layer.upsert(ghost("near", 1), 0);
    expect(layer.count).toBe(LIMITS.ghosts);
    layer.frame(1000);
    expect(layer.mesh.geometry.instanceCount).toBe(2 * LIMITS.ghosts);
    const xs = new Set(Array.from({ length: LIMITS.ghosts }, (_, i) => layer.mesh.geometry.getAttribute("iCenter").getX(2 * i)));
    expect(xs.has(1)).toBe(true);
    expect(xs.has(100 + LIMITS.ghosts - 1)).toBe(false);
  });
  it("plays a one-shot effect: a ring and 12 particles for 700 ms, then nothing lingers", () => {
    const { layer, scene } = layerOnAFakeGround();
    layer.burst(3, 4, "#00a650", 6, 42, 0);
    const ring = scene.children.find((c) => c.name === "live-ring" && c.visible)!;
    expect(layer.frame(LOOK.effectMs / 2)).toBe(true);
    expect(layer.mesh.geometry.instanceCount).toBe(LIMITS.particles);
    expect(ring.scale.x).toBeGreaterThan(3);
    expect(layer.frame(LOOK.effectMs)).toBe(false);
    expect(ring.visible).toBe(false);
    expect(layer.effectsRunning).toBe(0);
    expect(layer.mesh.visible).toBe(false);
    // seen from 1 km the ring still spans LOOK.ringPx on screen
    const far = layerOnAFakeGround();
    const cam = far.camera;
    cam.position.set(0, 1010, 0);
    far.layer.burst(0, 0, "#00a650", 6, 1, 0);
    far.layer.frame(LOOK.effectMs * 0.99);
    const farRing = far.scene.children.find((c) => c.name === "live-ring" && c.visible)!;
    const mpp = (2 * Math.tan((cam.fov * Math.PI) / 360) * 1000) / 800;
    expect(farRing.scale.x).toBeGreaterThan(0.95 * LOOK.ringPx * mpp);
    // more effects than the pool holds: the oldest makes way
    for (let i = 0; i < LIMITS.effects + 2; i++) layer.burst(i, 0, "#ff0000", 4, i, 100 + i);
    expect(layer.effectsRunning).toBe(LIMITS.effects);
  });
});

describe("the ghosts' footprints", () => {
  it("draws a place as its own circle or square and a route as a strip", () => {
    expect(footprintKind("add-bench", "circle")).toBe(0);
    expect(footprintKind("add-bench", "square")).toBe(1);
    expect(footprintKind("add-bike-lane", "circle")).toBe(2);
  });
  it("keeps the last few positions of a route in a fixed ring, oldest first", () => {
    const t = new Trail(FOOTPRINT.trail);
    for (let i = 0; i < FOOTPRINT.trail + 3; i++) t.push(i, -i);
    const pts = Array.from({ length: t.length }, (_, i) => t.at(i));
    expect(pts).toHaveLength(FOOTPRINT.trail);
    expect(pts[0]).toEqual([3, -3]);
    expect(pts.at(-1)).toEqual([FOOTPRINT.trail + 2, -(FOOTPRINT.trail + 2)]);
    t.push(FOOTPRINT.trail + 2.01, -(FOOTPRINT.trail + 2)); // a step under the spacing does not add a point
    expect(t.length).toBe(FOOTPRINT.trail);
  });
  it("lays one footprint under each place and a strip of segments behind a route, in one instanced mesh", () => {
    const { layer, scene } = layerOnAFakeGround();
    layer.upsert(ghost("a", 0), 0);
    layer.upsert({ ...ghost("b", 50), typeId: "add-bike-lane", r: 1 }, 0);
    for (let i = 1; i <= 4; i++) layer.upsert({ ...ghost("b", 50 + 3 * i), typeId: "add-bike-lane", r: 1 }, 100 * i);
    layer.frame(1000);
    const prints = scene.children.find((c) => c.name === "live-footprints") as import("three").Mesh<import("three").InstancedBufferGeometry>;
    expect(prints.visible).toBe(true);
    expect(prints.geometry.instanceCount).toBe(1 + 4); // a's disc, b's four segments
    expect(prints.geometry.getAttribute("iShape").getY(0)).toBeCloseTo(1, 6); // radius 1 m
    layer.remove("a", 1000); layer.remove("b", 1000);
    layer.frame(1000 + LOOK.fadeMs);
    expect(prints.visible).toBe(false);
  });
});

describe("a peer's ghost that goes quiet (the auditor's j2 scenario: silent from 8 s, back at 16 s)", () => {
  const peer = (who: string, x: number) => ({ who, name: "Peer", typeId: "add-tree", label: "Add tree", x, y: 0, turn: 0, shape: "circle" as const, r: 2.5 });
  function layer() {
    const ground = { scene: new Scene(), camera: new PerspectiveCamera(), canvas: { clientHeight: 800 } as HTMLCanvasElement, requestRender: () => {}, surfaceHeightAt: () => 10 };
    return new GhostLayer(ground, { centre: () => ({ x: 0, y: 0 }) });
  }
  it("drops a ghost not heard of for 8 s, so a reconnecting peer never shows twice", () => {
    const l = layer();
    l.upsert(peer("a", 0), 0); l.upsert(peer("a", 0), 4000); // two beats, then silence
    l.frame(4000 + LOOK.staleMs - 1);
    expect(l.count).toBe(1);
    l.frame(4000 + LOOK.staleMs + 1); // stale: fading out
    l.frame(4000 + LOOK.staleMs + 1 + LOOK.fadeMs);
    expect(l.count).toBe(0);
    l.upsert(peer("b", 6), 16_000); // the same person, back on a new connection
    l.frame(16_400);
    expect(l.count).toBe(1);
    // a ghost heard again is not stale
    l.upsert(peer("b", 6), 21_000);
    l.frame(21_000 + LOOK.staleMs - 1);
    expect(l.count).toBe(1);
    l.dispose();
  });
  it("keeps asking for frames once a ghost goes stale, until it has faded out and gone", () => {
    const l = layer();
    l.upsert(peer("a", 0), 0);
    l.frame(LOOK.glideMs + LOOK.fadeMs); // settled
    expect(l.frame(LOOK.staleMs + 1)).toBe(true); // stale now: fading out, so another frame is wanted
    expect(l.frame(LOOK.staleMs + 1 + LOOK.fadeMs)).toBe(false);
    expect(l.count).toBe(0);
    l.dispose();
  });
  it("asks for a frame when a ghost would go stale, so an idle page still drops it", () => {
    vi.useFakeTimers();
    try {
      let frames = 0;
      const ground = { scene: new Scene(), camera: new PerspectiveCamera(), canvas: { clientHeight: 800 } as HTMLCanvasElement, requestRender: () => { frames++; }, surfaceHeightAt: () => 10 };
      const l = new GhostLayer(ground, { centre: () => ({ x: 0, y: 0 }) });
      l.upsert(peer("a", 0), 0);
      l.frame(LOOK.glideMs + LOOK.fadeMs); // settled: no more frames asked for by movement
      const before = frames;
      vi.advanceTimersByTime(LOOK.staleMs + 50);
      expect(frames).toBeGreaterThan(before);
      l.dispose();
    } finally { vi.useRealTimers(); }
  });
});

/** The layer with a pool whose models are coloured boxes, there at once or only on `arrive()`. */
function layerWithObjects(loaded = true, modelHeightM = 0.8) {
  const kit = new ModelKit();
  kit.onError = () => {};
  let ready = loaded;
  kit.get = () => {
    if (!ready) return null;
    const m = new Mesh(new BoxGeometry(1.8, modelHeightM, 0.6).translate(0, modelHeightM / 2, 0), new MeshLambertMaterial({ color: "#00a650", vertexColors: true }));
    m.userData.shared = true;
    return new Group().add(m);
  };
  const pool = new GhostObjectPool(kit, LIMITS.ghosts);
  const scene = new Scene();
  const ground = { scene, camera: new PerspectiveCamera(), canvas: { clientHeight: 800 } as HTMLCanvasElement, requestRender: () => {}, surfaceHeightAt: () => 10 };
  const layer = new GhostLayer(ground, { centre: () => ({ x: 0, y: 0 }), objects: pool });
  const objects = scene.getObjectByName("live-ghost-objects")!;
  const standing = () => objects.children.filter((c) => c.visible);
  return { layer, pool, scene, objects, standing, arrive: () => { ready = true; kit.onLoad("bench"); } };
}
const materialsOf = (o: Object3D) => {
  const out: MeshLambertMaterial[] = [];
  o.traverse((c) => { const m = c as Mesh; if (m.isMesh) out.push(...((Array.isArray(m.material) ? m.material : [m.material]) as MeshLambertMaterial[])); });
  return out;
};

describe("the ghosts as white objects (Eric, 2026-11-01: colour only for the type, and only once placed)", () => {
  it("stands one object per peer, white and translucent, with no type colour in its material", () => {
    const { layer, standing } = layerWithObjects();
    layer.upsert(ghost("a", 0), 0);
    layer.upsert({ ...ghost("b", 20), typeId: "add-tree", label: "Tree", r: 2 }, 0);
    layer.upsert({ ...ghost("c", -20), turn: 90 }, 0);
    layer.frame(LOOK.glideMs + LOOK.fadeMs);
    expect(standing()).toHaveLength(3);
    const typeColours = new Set(["add-bench", "add-tree"].map((id) => TYPES_BY_ID.get(id)!.color.replace("#", "").toLowerCase()));
    for (const obj of standing()) {
      for (const m of materialsOf(obj)) {
        expect(m.color.getHexString()).toBe("ffffff");
        expect(typeColours.has(m.color.getHexString())).toBe(false);
        expect(m.vertexColors).toBe(false);
        expect(m.opacity).toBeCloseTo(0.45, 6);
      }
    }
    // standing on the ground under its plate, turned as the peer turned it
    const c = standing().find((o) => Math.abs(o.position.x + 20) < 1e-6)!;
    expect(c.position.y).toBe(10);
    expect(c.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
  });
  it("glides the object with the plate between ticks", () => {
    const { layer, standing } = layerWithObjects();
    layer.upsert(ghost("a", 0), 0);
    layer.frame(LOOK.glideMs);
    layer.upsert(ghost("a", 10), 1000);
    layer.frame(1000 + LOOK.glideMs / 2);
    expect(standing()[0]!.position.x).toBeCloseTo(5, 5);
    layer.frame(1000 + LOOK.glideMs);
    expect(standing()[0]!.position.x).toBe(10);
  });
  it("gives a peer's object back to the pool when it goes, and when it goes quiet for 8 s", () => {
    const { layer, pool, standing } = layerWithObjects();
    layer.upsert(ghost("a", 0), 0); layer.upsert(ghost("b", 5), 0);
    layer.frame(100);
    expect(pool.live).toBe(2);
    layer.remove("a", 200);
    layer.frame(200 + LOOK.fadeMs);
    expect(standing()).toHaveLength(1);
    expect(pool.live).toBe(1);
    expect(pool.idle).toBe(1);
    layer.frame(LOOK.staleMs + 1); // b silent since 0: stale
    layer.frame(LOOK.staleMs + 1 + LOOK.fadeMs);
    expect(layer.count).toBe(0);
    expect(standing()).toHaveLength(0);
    expect(pool.live).toBe(0);
    // a newcomer of the same type reuses a pooled object instead of building one
    layer.upsert(ghost("c", 0), 9000);
    layer.frame(9100);
    expect(pool.live).toBe(1);
    expect(pool.idle).toBe(1);
  });
  it("shows the white footprint alone until the model arrives, then the object", () => {
    const { layer, scene, standing, arrive } = layerWithObjects(false);
    layer.upsert(ghost("a", 0), 0);
    layer.frame(100);
    expect(standing()).toHaveLength(0);
    const prints = scene.getObjectByName("live-footprints") as Mesh<InstancedBufferGeometry>;
    expect(prints.geometry.instanceCount).toBe(1);
    arrive();
    layer.frame(200);
    expect(standing()).toHaveLength(1);
  });
  it("draws every footprint, the dot and a route's strip in white: an outline alone under a place, a translucent strip for a route", () => {
    const { layer, scene } = layerWithObjects();
    layer.upsert(ghost("a", 0), 0);
    layer.upsert({ ...ghost("b", 50), typeId: "add-bike-lane", r: 1 }, 0);
    layer.upsert({ ...ghost("b", 53), typeId: "add-bike-lane", r: 1 }, 100);
    layer.frame(1000);
    const prints = scene.getObjectByName("live-footprints") as Mesh<InstancedBufferGeometry>;
    const col = prints.geometry.getAttribute("iColor"), shape = prints.geometry.getAttribute("iShape");
    expect(prints.geometry.instanceCount).toBe(2);
    for (let i = 0; i < 2; i++) expect([col.getX(i), col.getY(i), col.getZ(i)]).toEqual([1, 1, 1]);
    expect(shape.getW(0)).toBe(0); // the place: no fill
    expect(shape.getW(1)).toBeGreaterThan(0); // the route: a translucent strip
    const dots = layer.mesh.geometry.getAttribute("iColor");
    for (const i of [1, 3]) expect([dots.getX(i), dots.getY(i), dots.getZ(i)]).toEqual([1, 1, 1]);
    expect(scene.getObjectByName("live-ghost-objects")!.children.filter((c) => c.visible)).toHaveLength(1); // the route stands no object
  });
  it("lifts a plate clear of a tall object (never lower than its 2 m), its dot staying on the ground", () => {
    const tall = layerWithObjects(true, 4);
    tall.layer.upsert({ ...ghost("a", 0), r: 0.9 }, 0); // a bench of its own size: the model's 4 m stand as they are
    tall.layer.frame(LOOK.glideMs + LOOK.fadeMs);
    const c = tall.layer.mesh.geometry.getAttribute("iCenter");
    expect(c.getY(0)).toBeCloseTo(10 + 4 + LOOK.clearM, 5);
    expect(c.getY(1)).toBe(10);
    const low = layerWithObjects(true, 0.8);
    low.layer.upsert({ ...ghost("a", 0), r: 0.9 }, 0);
    low.layer.frame(LOOK.glideMs + LOOK.fadeMs);
    expect(low.layer.mesh.geometry.getAttribute("iCenter").getY(0)).toBe(10 + LOOK.hoverM);
  });
  it("asks for the new look's object when a peer switches type, even after a take that gave nothing", () => {
    const { layer, standing } = layerWithObjects();
    layer.upsert({ ...ghost("a", 0), typeId: "create-your-own", label: "Your own" }, 0);
    layer.frame(100);
    expect(standing()).toHaveLength(0); // create-your-own stands nothing
    layer.upsert(ghost("a", 1), 200); // now a bench, its model already there (no new epoch)
    layer.frame(300);
    expect(standing()).toHaveLength(1);
  });
  it("keeps the same object while a peer resizes within one pool look, and swaps it only for another look", () => {
    const { layer, pool, standing } = layerWithObjects();
    layer.upsert({ ...ghost("a", 0), r: 1 }, 0);
    layer.frame(100);
    const first = standing()[0];
    layer.upsert({ ...ghost("a", 0), r: 1.02 }, 200); // 2.04 m wide: the same look (2.0 m) to the pool
    layer.frame(300);
    expect(standing()[0]).toBe(first);
    expect(pool.idle).toBe(0);
    layer.upsert({ ...ghost("a", 0), r: 2 }, 400);
    layer.frame(500);
    expect(standing()[0]).not.toBe(first);
  });
  it("builds a standing object again once another model arrives (it may have been built round a stand-in)", () => {
    const { layer, pool, standing, arrive } = layerWithObjects();
    layer.upsert(ghost("a", 0), 0);
    layer.frame(100);
    const first = standing()[0];
    arrive();
    layer.frame(200);
    expect(standing()).toHaveLength(1);
    expect(standing()[0]).not.toBe(first);
    expect(pool.current(standing()[0]!)).toBe(true);
  });
  it("keys a plate on its text alone: no swatch, no picture, no type colour", () => {
    const g = ghost("a", 0);
    expect(plateKeyOf(g)).toBe("Maya|Bench");
    expect(plateKeyOf({ ...g, typeId: "add-tree" })).toBe(plateKeyOf(g)); // the same words, the same plate
    expect(plateKeyOf({ ...g, label: "" })).toBe("Maya|add bench");
  });
});
