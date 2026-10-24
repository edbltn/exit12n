// Google's photorealistic 3D tiles (trees, buildings, bridges baked into one mesh) as a
// toggle layer, through 3d-tiles-renderer. The tileset is created on first use (one
// charged root request per page load that turns it on) and placed in the project's
// local frame; the overlay and fog of war are projected onto it like onto the terrain.
import { Group, Matrix4, type Mesh, type Object3D, type PerspectiveCamera, Raycaster, Vector3, type WebGLRenderer } from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { TilesRenderer } from "3d-tiles-renderer";
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin } from "3d-tiles-renderer/plugins";
import { patchSurfaceMaterial, type SurfaceUniforms } from "./40-drape-the-ortho";

/** NAVD88 orthometric → WGS84 ellipsoid height at Manhattan: the geoid sits about 32.6 m below
 *  the ellipsoid here, so a street at 4 m NAVD88 is at about -28.6 m to Google. The residual is
 *  measured against the DEM once tiles are in and folded into the placement (`offsetM`). */
const GEOID_M = -32.6;
/** Screen-space error the tiles refine to at rest, and the coarser one while the camera moves. */
const ERROR_AT_REST = 12, ERROR_MOVING = 24;
/** The scene keeps rendering for tiles still on their way only while some arrived this recently (ms): a queue
 *  that stalls (failing tiles, a full cache requeueing) must not turn rendering on demand back into a loop. */
const PROGRESS_MS = 5000;

export interface GoogleOptions {
  key: string | undefined;
  origin: { lat: number; lon: number };
  shared: SurfaceUniforms;
  /** Ground height (local, NAVD88 m) at a local point, for the calibration. */
  heightAt(x: number, y: number): number;
  /** Flat, open reference spots (local metres) where DEM and Google should agree. */
  referenceSpots: [number, number][];
  onAttribution?(text: string): void;
  /** A tile that failed to load (the layer keeps going without it). */
  onError?(error: unknown): void;
  /** Tiles arrived or the tileset wants another update: the scene should render again. */
  onNeedsRender?(): void;
}

export class Google3DToggle {
  readonly available: boolean;
  readonly group = new Group();
  tiles: TilesRenderer | null = null;
  loaded = false;
  /** Vertical correction applied after calibration (m, world y). */
  offsetM = 0;
  private shown = false;
  private creating: Promise<void> | null = null;
  private calibrated = false;
  private lastProgress = 0;

  constructor(private readonly camera: PerspectiveCamera, private readonly renderer: WebGLRenderer, private readonly opts: GoogleOptions) {
    this.available = !!opts.key;
    this.group.name = "google-3d";
    this.group.visible = false;
  }

  /** Show or hide the tiles; creates the tileset on the first show. */
  async show(on: boolean): Promise<void> {
    this.shown = on;
    if (!on) { this.group.visible = false; return; }
    this.lastProgress = performance.now();
    if (!this.available) throw new Error("No Map Tiles key in .env (see 00-set-up/keys.md)");
    if (!this.tiles) {
      this.creating ??= this.create().catch((e) => { this.creating = null; throw e; });
      await this.creating;
    }
    this.group.visible = this.shown;
  }

  private async create(): Promise<void> {
    const tiles = new TilesRenderer();
    tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: this.opts.key!, useRecommendedSettings: true }));
    const draco = new DRACOLoader();
    // The decoder lives in three's own addons folder: Vite serves node_modules in dev, and the
    // build copies it to draco/ under the base path (see vite.config.ts).
    draco.setDecoderPath(import.meta.env.DEV ? "/node_modules/three/examples/jsm/libs/draco/gltf/" : `${import.meta.env.BASE_URL}draco/`);
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    // No fade plugin: it wraps the tile materials' onBeforeCompile, which the overlay patch below needs.
    tiles.setCamera(this.camera);
    tiles.setResolutionFromRenderer(this.camera, this.renderer);
    tiles.errorTarget = ERROR_AT_REST;
    // Photorealistic tiles are heavy; the default 300 MB byte cap refuses the finest tiles near the camera.
    tiles.lruCache.maxBytesSize = 1.5e9;
    tiles.lruCache.minBytesSize = 1.0e9;

    // Place the ECEF tileset in the local frame: east = +x, up = +y, north = -z, origin at the
    // project origin on the ellipsoid (DEM 0 m → ellipsoid GEOID_M).
    const { lat, lon } = this.opts.origin;
    const enu = new Matrix4();
    tiles.ellipsoid.getEastNorthUpFrame(lat * Math.PI / 180, lon * Math.PI / 180, GEOID_M, enu);
    const toYUp = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
    tiles.group.matrixAutoUpdate = false;
    tiles.group.matrix.copy(toYUp).multiply(enu.clone().invert());
    tiles.group.updateMatrixWorld(true);

    tiles.addEventListener("load-model", ({ scene }: { scene: Object3D }) => {
      scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => patchSurfaceMaterial(m, this.opts.shared));
      });
    });
    tiles.addEventListener("tiles-load-end", () => {
      this.loaded = true;
      if (!this.calibrated) this.calibrate();
      this.opts.onAttribution?.(tiles.getAttributions().map((a) => String(a.value)).filter(Boolean).join(" · "));
    });
    const again = () => { this.lastProgress = performance.now(); this.opts.onNeedsRender?.(); };
    tiles.addEventListener("needs-update", again);
    tiles.addEventListener("load-model", again);
    tiles.addEventListener("tiles-load-end", again);
    tiles.addEventListener("load-error", (e: { error?: unknown; url?: string }) => { this.opts.onError?.(e.error ?? new Error(`tile failed: ${e.url ?? "?"}`)); });
    this.group.add(tiles.group);
    this.tiles = tiles;
  }

  /** Each frame while shown. */
  update(): void {
    if (this.tiles && this.group.visible) {
      this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
      this.tiles.update();
    }
  }

  /** Coarser tiles while the camera moves, the full refinement at rest. */
  setMoving(moving: boolean): void {
    if (this.tiles) this.tiles.errorTarget = moving ? ERROR_MOVING : ERROR_AT_REST;
  }

  /** Whether tiles are still on their way (the scene keeps rendering until they are in). */
  get busy(): boolean {
    // the queue counters are in the renderer at runtime but not in its typings (0.5.3)
    const st = (this.tiles as unknown as { stats?: { queued: number; downloading: number; parsing: number } } | null)?.stats;
    return !!st && this.group.visible && st.queued + st.downloading + st.parsing > 0 && performance.now() - this.lastProgress < PROGRESS_MS;
  }

  /** Height of the Google surface at a local point (world y), or null where no tile is loaded. */
  surfaceHeight(x: number, y: number): number | null {
    if (!this.tiles) return null;
    const ray = new Raycaster(new Vector3(x, 1000, -y), new Vector3(0, -1, 0));
    const hit = ray.intersectObject(this.tiles.group, true)[0];
    return hit ? hit.point.y : null;
  }

  /** Measure Google minus DEM at the reference spots and lift the tileset so they agree.
   *  A one-off per page load: the geoid model above is coarse, the DEM is NAVD88, Google is WGS84. */
  private calibrate(): void {
    if (!this.tiles) return;
    const diffs: number[] = [];
    for (const [x, y] of this.opts.referenceSpots) {
      const g = this.surfaceHeight(x, y);
      if (g === null) continue;
      const d = g - this.offsetM - this.opts.heightAt(x, y);
      if (Math.abs(d) < 40) diffs.push(d); // a coarse ancestor tile still showing is hundreds of metres off: skip it
    }
    if (diffs.length < 4) return; // the fine tiles there are not in yet; try again on the next load-end
    diffs.sort((a, b) => a - b);
    const median = diffs[diffs.length >> 1]!;
    this.offsetM = -median;
    this.group.position.y = this.offsetM;
    this.group.updateMatrixWorld(true);
    this.calibrated = true;
    console.info(`google 3d: ${diffs.length} spots, median Google−DEM ${median.toFixed(2)} m → lifted by ${this.offsetM.toFixed(2)} m`);
  }
}
