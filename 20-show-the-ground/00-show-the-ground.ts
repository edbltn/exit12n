// Step 20: the viewer. The neighbourhood as a game board: leaf-off terrain from the grids,
// cut at the neighbourhood's outline with a skirt below the cut, the streets' vector surfaces
// and markings laid on it, shaded by study area (the easement in full colour, the rest of the
// board greyed), trees, buildings, bridges and piers raised on it, Google 3D as a toggle,
// all in three.js; off the board, only the sky.
// Everything later steps need (picking, heights, the overlay, the scene) hangs off the
// Ground object this returns; the structures and Google's tiles load after the ground.
// The scene renders on demand: while the camera rig moves, when the app changes, when a
// layer repaints or tiles arrive; idle, it draws nothing.
import {
  AmbientLight, CanvasTexture, DirectionalLight, Group, HemisphereLight, MathUtils, type Mesh, type Object3D, PCFSoftShadowMap, PerspectiveCamera, Raycaster, Scene,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from "three";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { App, LayerName } from "./05-keep-the-app-state";
import { GroundGrid, GroundGrids } from "./20-load-the-ground";
import { Region, type Bounds, type Tier } from "./25-mark-the-region";
import { TerrainLod, terrainTiles } from "./30-shape-the-terrain";
import { edgeTheBoard } from "./32-edge-the-board";
import { CameraRig, RIG, steerTheCamera, type Pose } from "./35-rig-the-camera";
import { shadeByTier, surfaceUniforms, terrainMaterial, type SurfaceUniforms } from "./40-drape-the-ortho";
import { textureTheSurfaces } from "./42-texture-the-surfaces";
import { layTheStreets, type Streets } from "./44-lay-the-streets";
import { Overlay } from "./45-paint-the-overlay";
import type { Google3DToggle } from "./50-toggle-google-3d";
import { raiseStructures, type Structures } from "./55-raise-the-structures";
import { escapeHtml, layOutTheChrome, type Chrome } from "./70-lay-out-the-chrome";
import { explainTheCamera } from "./75-explain-the-camera";

/** A point on the visible surface. tier: 0 = the easement, 1 = the neighbourhood, 2 = outside;
 *  inRegion (tier < 2) is where drawing and voting are allowed. */
export interface Pick { lat: number; lon: number; x: number; y: number; z: number; tier: Tier; inRegion: boolean }

/** What each rendered frame cost (the `?stats=1` readout and the debug handle). */
export interface FrameStats {
  frames: number;
  /** Milliseconds between consecutive frames while rendering continuously (an average), and the CPU time of the last one. */
  ms: number;
  cpuMs: number;
  /** renderer.info of the last frame. */
  calls: number;
  triangles: number;
  /** Terrain vertices the tiles in view draw at their strides. */
  verticesInView: number;
  pixelRatio: number;
}

export interface Ground {
  /** The 1 m inner grid around the easement: hotspots and the checks work on it. */
  grid: GroundGrid;
  /** The grids, finest first (1 m inner, 2 m neighbourhood): heights and routing anywhere drawable. */
  grids: GroundGrids;
  region: Region;
  overlay: Overlay;
  scene: Scene;
  camera: PerspectiveCamera;
  canvas: HTMLCanvasElement;
  /** The camera rig (focus, heading, zoom; the pitch follows the zoom). */
  rig: CameraRig;
  /** Draw a frame soon (many requests in one frame draw once). */
  requestRender(): void;
  frameStats: FrameStats;
  /** The right-hand rail later steps append their cards to. */
  rail: HTMLElement;
  /** The top chrome row (the toolbar and the status line). */
  chrome: HTMLElement;
  /** The toolbar's slot for a step's tools, and the layers popover's extra switches. */
  controls: Chrome;
  /** Whether Google's tiles show now (the terrain and the structures are hidden then). */
  googleShown(): boolean;
  /** DEM height at a lat/lon (for checks); same numbers the terrain mesh uses. */
  sampleHeight(lat: number, lon: number): Promise<number>;
  /** The visible surface under a client pixel: terrain, or Google's mesh while it shows. */
  pick(clientX: number, clientY: number): Pick | null;
  /** Height of the visible surface at local metres (Google's when it shows and has a tile there). */
  surfaceHeightAt(x: number, y: number): number;
  /** Where a local point on the visible surface is on screen (client pixels). */
  screenOf(x: number, y: number): { x: number; y: number };
  /** Per-frame hooks (label updates, previews). */
  onFrame(cb: () => void): () => void;
  /** Flash the easement's line and the board's rim near a local point for a moment (a placement or a drag refused there). */
  flashBoundary(x: number, y: number): void;
  /** A tool is armed (the easement pulses once, then keeps a faint fill) or not. */
  setArmed(on: boolean): void;
  /** Give an object's materials the tiers' look (greyed in the neighbourhood, full colour in the easement). */
  shadeByTier(root: Object3D): void;
  /** The streets' surfaces and markings once laid (their triangles for the stats), else null. */
  streets(): Streets | null;
  /** Raise the structures (after the ground has shown); resolves once they stand. */
  raiseStructures(): Promise<Structures>;
}

/** Per grid, finest first: the summer-grass grading, the hillshade, the strides its tiles draw at, and the
 *  hillshade's footprint in cells (the strides the single meshes used to draw at, so the shading stays). */
const LOOKS = [
  { green: 0.85, shade: 0.35, strides: [1, 2, 4], normalSpan: 2 },
  { green: 0.75, shade: 0.4, strides: [1, 2, 4], normalSpan: 3 },
];
/** The level of detail: a drawn cell may look this many pixels wide, and the tiles in view stay under this many vertices. */
const LOD = { targetPx: 6, budget: 600_000 };

/** Each grid as tiles sharing one material, finest first; each coarser grid has a hole where the finer draws, and
 *  every grid leaves out what lies off the board (`boardAt`: signed metres to its edge) beyond two of its cells. */
function terrainTileSets(app: App, grids: GroundGrids, shared: SurfaceUniforms, boardAt: (x: number, y: number) => number) {
  const group = new Group();
  group.name = "terrain";
  const sets = grids.list.map((g, i) => {
    const look = LOOKS[Math.min(i, LOOKS.length - 1)]!;
    const mat = terrainMaterial(g.orthoUrl, { shared, uvBounds: g.localBounds(), green: look.green, shade: look.shade });
    if (i) { mat.polygonOffset = true; mat.polygonOffsetFactor = 2 * i; mat.polygonOffsetUnits = 2 * i; }
    const finer = grids.list[i - 1];
    const cellM = (g.meta.cellEastM + g.meta.cellNorthM) / 2, margin = 2 * cellM * Math.max(...look.strides);
    const tiles = terrainTiles(g, mat, { strides: look.strides, hole: finer?.localBounds(), drop: (x, y) => boardAt(x, y) > margin, normalSpan: look.normalSpan });
    const role = g.meta.role ?? (i ? `grid-${i}` : "inner");
    const tileGroup = new Group();
    tileGroup.name = `terrain-${role}`;
    for (const t of tiles) { t.mesh.receiveShadow = true; tileGroup.add(t.mesh); }
    group.add(tileGroup);
    app.state.vertices[role] = tiles.reduce((n, t) => n + t.mesh.geometry.getAttribute("position").count, 0);
    return { tiles, mat, green: look.green, cellM, strides: look.strides, bounds: g.localBounds() };
  });
  console.info("terrain vertices", app.state.vertices, "tiles", sets.map((t) => t.tiles.length));
  return { group, sets, meshes: sets.flatMap((t) => t.tiles.map((x): Mesh => x.mesh)), lod: new TerrainLod(sets, LOD) };
}

/** The named views (`?view=`): a focus, a heading (the bearing from the focus to the camera) and a zoom
 *  distance; the pitch follows the distance. */
function cameraViews(region: Region, grid: GroundGrid): Record<string, Pose> {
  const [cx, cy] = region.centre();
  const at = (lat: number, lon: number): [number, number] => { const [x, y] = grid.local.toLocal(lat, lon); return [x, y]; };
  const view = ([x, y]: [number, number], headingDeg: number, distance: number): Pose => ({ x, y, headingDeg, distance });
  const columbia = region.landmarks.filter((l) => l.name.startsWith("Columbia"));
  const campus: [number, number] = columbia.length ? [columbia.reduce((a, l) => a + l.x, 0) / columbia.length, columbia.reduce((a, l) => a + l.y, 0) / columbia.length] : at(40.8126, -73.9606);
  // up Riverside Park from W 96th St: over the park south of W 103rd St, the park running off NNE (at 200 m the
  // pitch is 40°; the old low look from the courts is `?view=park&pitch=18`). The ramp, viaduct and park views
  // stand further back since the pitch came down earlier (2026-10-24), so they frame what they framed at 300, 260
  // and 110 m before.
  const [px, py] = at(40.8012, -73.9727), back = 200, h = (207 * Math.PI) / 180;
  return {
    default: view([cx, cy], 238, 800),
    overview: view([cx, cy], 205, 1900),
    top: view([cx, cy], 0, 1500),
    ramp: view([cx - 120, cy - 150], 250, 380),
    viaduct: view([150, 170], 160, 330),
    park: view([px + back * Math.sin(h), py + back * Math.cos(h)], 207, 200),
    // both Columbia campuses from over the river: Morningside on the right, Manhattanville on the left
    campus: view(campus, 258, 1250),
  };
}

export async function showTheGround(app: App, container: HTMLElement, chrome: HTMLElement, rail: HTMLElement): Promise<Ground> {
  const params = new URLSearchParams(location.search);
  app.status("Loading the ground…", "busy");
  const grids = await GroundGrids.load();
  const grid = grids.inner;
  const region = await Region.load(grid);
  // The overlay covers everything drawable (and the inner grid); the shading's coarse fields reach a little beyond.
  const overlayBounds = unionBounds(pad(region.bounds(), 40), grid.localBounds());
  const overlay = new Overlay(overlayBounds);
  const distBounds = pad(overlayBounds, 60);
  const shared = surfaceUniforms(overlay, region, grid.localBounds(), distBounds);
  const boardAt = fieldSampler(shared.uDist.value!.image.data as Float32Array, shared.uDist.value!.image.width, distBounds, 1);

  // ── renderer, scene, camera ────────────────────────────────────────────
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  // Full resolution at rest (at most 1.5 device pixels a CSS pixel), three quarters of it while the camera moves.
  const restRatio = Math.min(1.5, window.devicePixelRatio || 1), movingRatio = 0.75 * restRatio;
  renderer.setPixelRatio(restRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.setSize(container.clientWidth, container.clientHeight);
  labels.domElement.id = "labels";
  container.appendChild(labels.domElement);

  const scene = new Scene();
  // A subtle sky behind the board: a little deeper blue overhead, a pale blue at the horizon.
  scene.background = skyGradient("#b7cbe0", "#dfe9f3");
  const camera = new PerspectiveCamera(RIG.fovDeg, container.clientWidth / container.clientHeight, 2, 30000);
  scene.add(new HemisphereLight("#eaf2ff", "#6b6355", 0.9));
  scene.add(new AmbientLight("#ffffff", 0.25));
  // A soft sun from where the hillshade's light comes (north-west and high), casting a cheap shadow map from the
  // placed objects only, onto the ground and each other; it follows the focus, its box sized to the zoom.
  const sun = new DirectionalLight("#fff4e0", 1.4);
  const toSun = new Vector3(-0.45, 0.8, -0.35).normalize();
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  let shadowHalf = 0;
  function aimTheSun(focus: Vector3, distance: number): void {
    const half = MathUtils.clamp(Math.round(distance * 0.7), 30, 400);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(toSun, 800);
    if (half !== shadowHalf) {
      shadowHalf = half;
      const cam = sun.shadow.camera;
      cam.left = cam.bottom = -half; cam.right = cam.top = half; cam.near = 100; cam.far = 1600;
      cam.updateProjectionMatrix();
    }
  }

  const terrain = terrainTileSets(app, grids, shared, boardAt);
  scene.add(terrain.group);
  // the skirt under the board's cut edge, down to 25 m below its lowest ground
  terrain.group.add(edgeTheBoard(region.outlines, (x, y) => grids.heightAtLocal(x, y), Math.min(...grids.list.map((g) => g.meta.minHeight)), shared.uRecede));
  // the render loop's state (the rig and Google ask for frames from here on)
  let structures: Structures | null = null;
  let streets: Streets | null = null;
  let queued = false, lastFrame = 0, continuing = false, moving = false;

  // ── Google's tiles: the module (and the tiles renderer) load on first use ──
  const key = import.meta.env.GOOGLE_MAP_TILES_API_KEY as string | undefined;
  const credits = document.getElementById("credits")!;
  const baseCredit = credits.textContent ?? "";
  let google: Google3DToggle | null = null;
  async function googleLayer(): Promise<Google3DToggle> {
    if (google) return google;
    const { Google3DToggle: Toggle } = await import("./50-toggle-google-3d");
    google ??= new Toggle(camera, renderer, {
      key, origin: grid.meta.origin, shared,
      heightAt: (x, y) => grids.heightAtLocal(x, y),
      referenceSpots: referenceSpots(region),
      onAttribution: (text) => { credits.innerHTML = `<span class="google-wordmark">Google</span> ${escapeHtml(text)}`; },
      // A tile that fails is shown in the status line but is not a failure of the page: the layer carries on.
      onError: (e) => app.status(`Google 3D: a tile failed to load (${e instanceof Error ? e.message : String(e)})`, "error"),
      onNeedsRender: () => requestRender(),
    });
    if (!google.group.parent) scene.add(google.group);
    return google;
  }

  // ── the camera rig and the views ───────────────────────────────────────
  const views = cameraViews(region, grid);
  const pitchParam = params.get("pitch");
  const rig = new CameraRig(camera, {
    heightAt: (x, y) => grids.heightAtLocal(x, y),
    // the focus stays over the board
    bounds: region.bounds(),
    // `?pitch=` fixes the pitch (5° to 89.5°); empty or not a number, the curve stands
    pitchOverrideDeg: pitchParam && Number.isFinite(Number(pitchParam)) ? MathUtils.clamp(Number(pitchParam), 5, 89.5) : null,
    onWake: () => requestRender(),
  });
  const setView = (name: string, animate = true) => rig.goTo(views[name] ?? views.default!, animate);
  // `?distance=` brings the named view nearer or further (25 m to 4 km), for a shot at a given zoom
  const distanceParam = Number(params.get("distance"));
  const first = views[params.get("view") ?? "default"] ?? views.default!;
  rig.goTo(distanceParam > 0 ? { ...first, distance: MathUtils.clamp(distanceParam, RIG.minDistanceM, RIG.maxDistanceM) } : first, false);

  // ── picking ────────────────────────────────────────────────────────────
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const googleShowing = () => !!google?.group.visible;
  function pick(clientX: number, clientY: number): Pick | null {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets = googleShowing() && google?.tiles ? [google.tiles.group] : terrain.meshes;
    const hit = raycaster.intersectObjects(targets, true)[0];
    if (!hit) return null;
    const x = hit.point.x, y = -hit.point.z;
    const { lat, lon } = grid.local.toLatLon(x, y);
    const tier = region.tierAt(x, y);
    return { lat, lon, x, y, z: hit.point.y, tier, inRegion: tier < 2 };
  }
  steerTheCamera(rig, renderer.domElement, {
    pick: (clientX, clientY) => {
      const p = pick(clientX, clientY);
      return p ? new Vector3(p.x, p.z, -p.y) : null;
    },
  });
  function surfaceHeightAt(x: number, y: number): number {
    if (google && googleShowing()) { const g = google.surfaceHeight(x, y); if (g !== null) return g; }
    return grids.heightAtLocal(x, y);
  }

  // ── rendering on demand ────────────────────────────────────────────────
  const frameHooks = new Set<() => void>();
  const focusPoint = new Vector3();
  let firstRender: () => void = () => {};
  const rendered = new Promise<void>((resolve) => { firstRender = resolve; });
  const frameStats: FrameStats = { frames: 0, ms: 0, cpuMs: 0, calls: 0, triangles: 0, verticesInView: 0, pixelRatio: restRatio };
  const showStats = params.get("stats") === "1";
  function requestRender(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame(frame);
  }
  function setMoving(on: boolean): void {
    if (on === moving) return;
    moving = on;
    app.state.moving = on;
    renderer.setPixelRatio(on ? movingRatio : restRatio); // the drawing buffer only: the canvas keeps its CSS size
    frameStats.pixelRatio = renderer.getPixelRatio();
    google?.setMoving(on);
  }
  function frame(now: number) {
    queued = false;
    const t0 = performance.now();
    // a frame that follows one straight on carries its time; the first after a rest steps one 60 Hz frame
    const dt = continuing ? (now - lastFrame) / 1000 : 1 / 60;
    if (continuing) frameStats.ms = frameStats.ms ? 0.8 * frameStats.ms + 0.2 * (now - lastFrame) : now - lastFrame;
    const stillMoving = rig.update(dt);
    setMoving(stillMoving || rig.interacting);
    aimTheSun(focusPoint.set(rig.pose.x, rig.focusZ, -rig.pose.y), rig.pose.distance);
    frameStats.verticesInView = terrain.lod.update(camera, container.clientHeight).verticesInView;
    structures?.setZoom(rig.pose.distance, camera.position);
    if (google) { google.update(); app.state.googleLoaded = google.loaded; }
    frameHooks.forEach((cb) => cb());
    renderer.render(scene, camera);
    labels.render(scene, camera);
    app.state.camera = rig.state();
    frameStats.frames++;
    frameStats.calls = renderer.info.render.calls;
    frameStats.triangles = renderer.info.render.triangles;
    frameStats.cpuMs = performance.now() - t0;
    if (showStats) chromeParts.setStats(`${(frameStats.ms || frameStats.cpuMs).toFixed(1)} ms · ${frameStats.calls} calls · ${Math.round(frameStats.triangles / 1000)}k tris`);
    if (frameStats.frames === 2) firstRender();
    continuing = stillMoving || frameStats.frames < 2 || !!google?.busy;
    lastFrame = now;
    if (continuing) requestRender();
  }
  requestRender();
  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h); labels.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    requestRender();
  }).observe(container);
  // Anything that changes what the scene shows asks for a frame: the app's changes, a repainted overlay
  // layer, a kite or a pin added or taken away, a texture in.
  for (const event of ["phase", "submissions", "submission-selected", "hotspot-selected", "layer"] as const) app.on(event, () => requestRender());
  overlay.onCommit = requestRender;
  scene.addEventListener("childadded", requestRender);
  scene.addEventListener("childremoved", requestRender);
  for (const s of terrain.sets) void s.mat.ready.then(requestRender, () => {});
  // the orthos are the streets' detail layer too: the inner grid's, then the neighbourhood's
  void Promise.all(terrain.sets.map((m) => m.mat.ready)).then(([fine, wide]) => {
    shared.uDetailFine.value = fine!; shared.uDetailFineBox.value.set(...terrain.sets[0]!.bounds);
    shared.uDetailWide.value = wide ?? fine!; shared.uDetailWideBox.value.set(...(terrain.sets[1] ?? terrain.sets[0]!).bounds);
  }, () => {});
  void Promise.all([...terrain.sets.map((m) => m.mat.ready), rendered]).then(() => {
    app.state.terrainLoaded = true;
    app.setPhase("ground");
    // the textures and the streets come after the first paint, like the structures; the streets show once the textures
    // have had their go (each failure is reported once, and a failed texture does not throw the streets away)
    const textured = textureTheSurfaces(shared).then(requestRender, (e: unknown) => app.report(e, "The ground's textures"));
    Promise.all([layTheStreets(shared), textured]).then(([laid]) => {
      streets = laid;
      if (laid) terrain.group.add(laid.group);
      app.state.streetsLoaded = true; // laid, or none to lay (no step 15 data)
      requestRender();
    }, (e: unknown) => app.report(e, "The streets"));
  }, (e: unknown) => { app.report(e, "The ground"); app.setPhase("failed"); });

  // ── layers: the app holds which are on; the terrain, Google and the shading follow ──
  async function setLayer(layer: LayerName, on: boolean): Promise<void> {
    if (layer === "google") {
      try { await (await googleLayer()).show(on); } catch (e) { app.setLayer("google", false); throw e; }
      if (!on) credits.textContent = baseCredit;
    }
    app.setLayer(layer, on);
  }
  app.on("layer", ({ layer, on }) => {
    if (layer === "google") terrain.group.visible = !on;
    if (layer === "green") { for (const m of terrain.sets) m.mat.uniforms.uGreen!.value = on ? m.green : 0; shared.uSummer.value = on ? 1 : 0; }
  });
  // City Edit's selection recede: the ground dims while a drawing is selected.
  app.on("submission-selected", (id) => { shared.uRecede.value = id ? 1 : 0; });

  const chromeParts = layOutTheChrome(app, chrome, rail, {
    setLayer, googleAvailable: !!key,
    zoom: (dir) => { if (dir === "home") setView("default"); else rig.zoomBy(dir === "in" ? 0.7 : 1 / 0.7); },
  });
  // how to move the view, said on every load (`?tip=0` keeps it away, for the checks' shots)
  explainTheCamera(app, container, params.get("tip") === "0");
  if (params.get("google") === "1" && key) setLayer("google", true).catch((e: unknown) => app.report(e, "Google 3D"));
  for (const l of ["trees", "buildings", "bridges", "piers", "features", "green"] as const) if (params.get(l) === "0") void setLayer(l, false);

  // ── moments: the line and the rim flashed where a placement is refused, the easement pulsed when a tool is armed ──
  // Each eases a shared uniform over its own few frames, then stops asking for frames.
  function animate(set: (t: number) => void, ms: number): () => void {
    const start = performance.now();
    let live = true;
    const step = () => {
      if (!live) return;
      const t = Math.min(1, (performance.now() - start) / ms);
      set(t);
      requestRender();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => { live = false; };
  }
  let stopFlash = () => {}, stopArm = () => {};
  function flashBoundary(x: number, y: number): void {
    stopFlash();
    shared.uFlashAt.value.set(x, y);
    // a second at full strength, then a fade over 0.6 s
    stopFlash = animate((t) => { shared.uFlash.value = t < 0.625 ? 1 : 1 - (t - 0.625) / 0.375; }, 1600);
  }
  let armed = false;
  function setArmed(on: boolean): void {
    if (on === armed) return;
    armed = on;
    stopArm();
    if (!on) { shared.uArmed.value = 0; requestRender(); return; }
    // up to 0.16 and back down to a steady 0.05 over 1.2 s
    stopArm = animate((t) => { shared.uArmed.value = 0.05 + 0.11 * Math.sin(Math.PI * Math.min(1, t * 1.6)) * (t < 0.625 ? 1 : 0); }, 1200);
  }

  async function raise(): Promise<Structures> {
    app.status("Loading the trees, buildings and bridges…", "busy");
    // every (re)build takes the tiers' look: a Columbia building in the neighbourhood greys, a tree on the ramp does not
    // nothing off the board is raised; every (re)build takes the tiers' look
    const raised = await raiseStructures(app, grids, overlay, region.landmarks, () => { if (structures) shadeByTier(structures.group, shared); requestRender(); },
      (x, y) => region.contains(x, y));
    structures = raised;
    shadeByTier(raised.group, shared);
    scene.add(raised.group);
    chromeParts.setCounts(raised.counts);
    app.state.structuresLoaded = true;
    app.clearStatus();
    return raised;
  }

  return {
    grid, grids, region, overlay, scene, camera, canvas: renderer.domElement, rig, requestRender, frameStats, rail, chrome, pick, surfaceHeightAt,
    controls: chromeParts, googleShown: googleShowing,
    screenOf(x, y) {
      const v = new Vector3(x, surfaceHeightAt(x, y), -y).project(camera), r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    sampleHeight: async (lat, lon) => { const [x, y] = grid.local.toLocal(lat, lon); return grids.heightAtLocal(x, y); },
    onFrame: (cb) => { frameHooks.add(cb); return () => frameHooks.delete(cb); },
    flashBoundary, setArmed,
    shadeByTier: (root) => shadeByTier(root, shared),
    streets: () => streets,
    raiseStructures: raise,
  };
}

/** Flat open spots where Google's mesh and the DEM should agree: along the ramp's own
 *  pavement (no trees or buildings over it), 60 m apart, inside the inner grid. */
function referenceSpots(region: Region): [number, number][] {
  const out: [number, number][] = [];
  for (const line of region.ramp) {
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1]!, [bx, by] = line[i]!;
      const len = Math.hypot(bx - ax, by - ay);
      for (let s = 60 - acc; s < len; s += 60) out.push([ax + ((bx - ax) * s) / len, ay + ((by - ay) * s) / len]);
      acc = (acc + len) % 60;
    }
  }
  return out.slice(0, 16);
}

/** The background: a vertical gradient from `top` to `horizon` (drawn behind everything, filling the view). */
function skyGradient(top: string, horizon: string): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 2; c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, top); grad.addColorStop(0.75, horizon); grad.addColorStop(1, horizon);
  g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Bilinear samples of one channel of the coarse distance texture's data (RG floats, size² over `bounds`). */
function fieldSampler(data: Float32Array, size: number, [w, s, e, n]: Bounds, channel: number): (x: number, y: number) => number {
  return (x, y) => {
    const fx = Math.min(size - 1.001, Math.max(0, ((x - w) / (e - w)) * size - 0.5)), fy = Math.min(size - 1.001, Math.max(0, ((y - s) / (n - s)) * size - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const at = (a: number, b: number) => data[2 * (b * size + a) + channel]!;
    return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty;
  };
}

function pad([w, s, e, n]: Bounds, m: number): Bounds { return [w - m, s - m, e + m, n + m]; }
function unionBounds(a: Bounds, b: Bounds): Bounds { return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]; }
