import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Box3, BoxGeometry, Group, Mesh, MeshLambertMaterial, type Object3D, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { describe, expect, it } from "vitest";
import { PROPOSAL_TYPES } from "./10-define-proposal-types";
import { DRAPED, MODELS, ModelKit, WHITE_GHOST, lanePaint, normalise, pointObject, restyle } from "./15-model-each-proposal";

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
    expect(files.map((f) => f.replace(/\.glb$/, "")).sort()).toEqual(Object.keys(MODELS).filter((n) => n !== "city-tree").sort());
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
