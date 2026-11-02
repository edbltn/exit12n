import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Box3, type Mesh, type MeshLambertMaterial, type Object3D, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { describe, expect, it } from "vitest";
import { PROPOSAL_TYPES } from "./10-define-proposal-types";
import { MODELS, ModelKit, lanePaint, normalise, pointObject, restyle } from "./15-model-each-proposal";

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
