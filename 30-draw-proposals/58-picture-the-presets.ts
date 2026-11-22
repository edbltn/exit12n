// A little picture of every preset, rendered from the object it places (or the lane strip
// it draws), so the menus show what will stand on the map: one small offscreen three.js
// renderer draws each type's object from the catalogue (55's objects come from the same
// code) into 64 px, at first use, one at a time; the pictures are kept in memory and in
// localStorage under a version key. While a picture is on its way, City Edit's icon stands in.
import {
  type InstancedMesh,
  Box3, DirectionalLight, Group, HemisphereLight, type Material, Mesh, MeshLambertMaterial, type Object3D, PerspectiveCamera, Scene,
  Sphere, TorusGeometry, Vector3, WebGLRenderer,
} from "three";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { CUSTOM_TYPE_ID, TYPES_BY_ID, iconFor } from "@vote-on-proposals/10-define-proposal-types";
import { footprint, laneStrip, pointObject, restyle, type ModelKit } from "@vote-on-proposals/15-model-each-proposal";

/** The pictures' size in pixels, and where they are kept between visits (bump the version when the objects change). */
const SIZE = 64;
const STORE_KEY = "exit12n.preset-pictures.v5";
/** The view: from the south-west, this high above the horizon (a line's strip from higher up, so it reads). */
const VIEW = { headingDeg: 215, pitchDeg: 32, linePitchDeg: 55, fovDeg: 28 };

export class PresetPictures {
  private readonly done = new Map<string, string>();
  private readonly queue: string[] = [];
  private renderer: WebGLRenderer | null = null;
  private draining = false;
  private told = false;
  /** Told (once a frame at most) when pictures arrive. */
  onChange: () => void = () => {};

  constructor(private readonly kit: ModelKit) {
    try {
      const kept = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, string>;
      for (const [id, url] of Object.entries(kept)) if (typeof url === "string" && url.startsWith("data:image/")) this.done.set(id, url);
    } catch { /* no storage here (a private window): render again */ }
  }

  /** A type's picture: rendered, or City Edit's icon while it is on its way (asked for on the first call). */
  url(typeId: string): string {
    const have = this.done.get(typeId);
    if (have) return have;
    if (!this.queue.includes(typeId)) { this.queue.push(typeId); void this.drain(); }
    return iconFor(typeId);
  }
  rendered(typeId: string): boolean { return this.done.has(typeId); }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length) {
        const id = this.queue[0]!;
        try { this.done.set(id, await this.picture(id)); } catch { this.done.set(id, iconFor(id)); }
        this.queue.shift();
        this.tell();
        await new Promise((r) => setTimeout(r, 0)); // one picture a task: the page stays responsive
      }
      try { localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries([...this.done].filter(([, u]) => u.startsWith("data:image/"))))); } catch { /* full or blocked */ }
    } finally { this.draining = false; }
  }
  private tell(): void {
    if (this.told) return;
    this.told = true;
    requestAnimationFrame(() => { this.told = false; this.onChange(); });
  }

  /** The object a type places (its models loaded first, so no stand-in is pictured), drawn to a data URL. */
  private async picture(typeId: string): Promise<string> {
    let obj = this.build(typeId);
    if (standsIn(obj)) { dispose(obj); await this.kit.settled(); obj = this.build(typeId); }
    try { return this.draw(obj, TYPES_BY_ID.get(typeId)?.kind === "line"); } finally { dispose(obj); }
  }
  private build(typeId: string): Object3D {
    const t = TYPES_BY_ID.get(typeId);
    if (!t) throw new Error(`no type ${typeId}`);
    if (t.kind === "line") {
      // a short S of the strip, a little wider than life so its paint reads at 20 px
      const coords: XYZ[] = Array.from({ length: 17 }, (_, i) => { const u = i / 16; return [(u - 0.5) * 14, Math.sin(u * Math.PI * 2) * 2.2, 0]; });
      return laneStrip(this.kit, coords, Math.max(2.4, Math.min(4, t.defaultWidthM * 1.4)), t.id, t.color, 0);
    }
    if (typeId === CUSTOM_TYPE_ID) {
      // nothing of its own to show: a plain outline of a place
      const ring = new Mesh(new TorusGeometry(2.5, 0.12, 6, 48), new MeshLambertMaterial({ color: "#d4d4d4" }));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.12;
      ring.userData.ownMaterial = true;
      return new Group().add(ring);
    }
    // on its footprint, in its proposal's colour: a lamp or a ring of cones reads at 20 px
    return pointObject(this.kit, typeId, t.defaultWidthM, t.shape).add(footprint(t.defaultWidthM, t.shape, t.color));
  }
  private draw(obj: Object3D, line: boolean): string {
    this.renderer ??= makeRenderer();
    restyle(obj); // plain copies of the materials: nothing of the scene's shading in a renderer of its own
    const scene = new Scene();
    scene.add(new HemisphereLight("#f2f6ff", "#5b544a", 1.25));
    const sun = new DirectionalLight("#fff4e0", 1.5);
    sun.position.set(-4, 9, 5);
    scene.add(sun, obj);
    const sphere = new Box3().setFromObject(obj).getBoundingSphere(new Sphere());
    const r = Math.max(0.3, sphere.radius);
    const cam = new PerspectiveCamera(VIEW.fovDeg, 1, r / 20, r * 20);
    const p = ((line ? VIEW.linePitchDeg : VIEW.pitchDeg) * Math.PI) / 180, h = (VIEW.headingDeg * Math.PI) / 180;
    const dist = (r / Math.sin((VIEW.fovDeg * Math.PI) / 360)) * 1.02;
    cam.position.copy(sphere.center).add(new Vector3(Math.sin(h) * Math.cos(p), Math.sin(p), Math.cos(h) * Math.cos(p)).multiplyScalar(dist));
    cam.lookAt(sphere.center);
    this.renderer.render(scene, cam);
    return this.renderer.domElement.toDataURL("image/png");
  }
}

function makeRenderer(): WebGLRenderer {
  const r = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(SIZE, SIZE, false);
  r.setClearColor(0x000000, 0);
  return r;
}

/** Whether an object still holds a shape standing in for a model on its way. */
function standsIn(obj: Object3D): boolean {
  let yes = false;
  obj.traverse((o) => { if (o.userData.standIn) yes = true; });
  return yes;
}

/** Free a picture's own geometry (the models' meshes are shared through the catalogue and stay). */
function dispose(obj: Object3D): void {
  obj.traverse((o) => {
    const m = o as Mesh;
    if ((m as InstancedMesh).isInstancedMesh) (m as InstancedMesh).dispose(); // its instance matrices' buffer
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    if (m.userData.ownMaterial) (m.material as Material).dispose();
  });
}
