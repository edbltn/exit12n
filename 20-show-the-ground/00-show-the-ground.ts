// Step 20: the viewer. The neighbourhood as a game board: leaf-off terrain from the grids,
// cut at the neighbourhood's outline (Riverside retains a skirt), the streets' vector surfaces
// and markings laid on it, shaded by study area (the easement in full colour, the rest of the
// board greyed), trees, buildings, bridges and piers raised on it, all in three.js; off the
// board, only the sky.
// Everything later steps need (picking, heights, the overlay, the scene) hangs off the
// Ground object this returns; the streets and the structures load after the ground.
// The scene renders on demand: while the camera rig moves, when the app changes, when a
// layer repaints or a texture arrives; idle, it draws nothing.
import {
  AmbientLight, CanvasTexture, DirectionalLight, Group, HemisphereLight, MathUtils, type Mesh, type Object3D, PCFSoftShadowMap, PerspectiveCamera, Raycaster, Scene,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from "three";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { App, LayerName } from "./05-keep-the-app-state";
import { AREA, AREA_KEY, FEATURES, EXIT12N_PROFILE, type Area } from "./12-know-the-area";
import { EXAGGERATION } from "./19-exaggerate-the-heights";
import { GroundGrid, GroundGrids } from "./20-load-the-ground";
import { Region, type Bounds, type Tier } from "./25-mark-the-region";
import { COMPACT_STARTUP, GROUND_PHOTO } from "./15-read-the-data-files";
import { coarsenPhoneGroundOffThread } from "./31-coarsen-phone-ground";
import { TerrainLod, terrainTiles } from "./30-shape-the-terrain";
import { boardSkirtForArea } from "./32-edge-the-board";
import { CameraRig, RIG, steerTheCamera, type Pose } from "./35-rig-the-camera";
import { FIRST_VIEW, FIRST_VIEW_DETAIL, FirstViewDetail, POSTER_AT, crownInTheWay, offRampOf, roadbedSamples } from "./36-open-at-the-ramp";
import { palette, toSun } from "./38-choose-the-palette";
import { orthoStandIn, shadeByTier, surfaceUniforms, terrainMaterial, type SurfaceUniforms } from "./40-drape-the-ortho";
import { chooseTiling, rendererOf, tiling } from "./41-hide-the-tiling";
import { textureTheSurfaces } from "./42-texture-the-surfaces";
import { layTheStreets, type Streets } from "./44-lay-the-streets";
import { Overlay } from "./45-paint-the-overlay";
import { boardPlaceNames, namedPlaces } from "./60-outline-the-site";
import { letterTheGround, type GroundText } from "./62-letter-the-ground";
import { raiseStructures, type Structures } from "./55-raise-the-structures";
import { buildingsStartOn } from "./69-default-buildings";
import { BUILDINGS_KEY, layOutTheChrome, type Chrome } from "./70-lay-out-the-chrome";
import { explainTheCamera } from "./75-explain-the-camera";
import { pixelRatios } from "./77-mobile-render";
import { holdTheMapBack, LOADING_LINE, MAP_WAIT_MS, sayWhatIsMissing, type Curtain } from "./46-reveal-the-map";
import { redrawWhenTheContextIsBack, runEachStep } from "./47-keep-the-map-drawing";
import { startupProfile } from "./18-profile-startup";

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

export interface PerformanceSnapshot {
  calls: number;
  triangles: number;
  textures: number;
  textureBytes: number;
  textureMipmappedBytes: number;
}

export interface Ground {
  /** The 1 m inner grid around the easement: the area finder and the checks work on it. */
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
  /** The view the page opens on and Home goes back to (the area's own `start`; 36 for Exit 12N). */
  start: Pose;
  /** Draw a frame soon (many requests in one frame draw once). */
  requestRender(): void;
  frameStats: FrameStats;
  /** Query-only data for the phone-performance check; it changes no visible state. */
  performanceSnapshot(): PerformanceSnapshot;
  /** The right-hand rail later steps append their cards to. */
  rail: HTMLElement;
  /** The top chrome row (the toolbar and the status line). */
  chrome: HTMLElement;
  /** The toolbar's slot for a step's tools, and the layers popover's extra switches. */
  controls: Chrome;
  /** Always false: Google's 3D tiles were removed (2026-10-24); kept until steps 30 and 55 stop asking. */
  /** DEM height at a lat/lon (for checks); same numbers the terrain mesh uses. */
  sampleHeight(lat: number, lon: number): Promise<number>;
  /** The visible surface under a client pixel (the terrain). */
  pick(clientX: number, clientY: number): Pick | null;
  /** Height of the visible surface at local metres (the terrain's). */
  surfaceHeightAt(x: number, y: number): number;
  /** Where a local point on the visible surface is on screen (client pixels). */
  screenOf(x: number, y: number): { x: number; y: number };
  /** Per-frame hooks (label updates, previews). */
  onFrame(cb: () => void): () => void;
  /** Flash the easement's line and the board's rim near a local point for a moment (a placement or a drag refused there). */
  flashBoundary(x: number, y: number): void;
  /** A tool is armed (the easement's line pulses once; the ground's light never changes) or not. */
  setArmed(on: boolean): void;
  /** Go to a named view (default, overview, top, ramp, viaduct, park, campus), as `?view=` does at start. */
  setView(name: string, animate?: boolean): void;
  /** Give a placed object's materials the tiers' look (greyed in the neighbourhood, full colour in the easement) and
   *  the palette's quieter saturation (the family hues stay). */
  shadeByTier(root: Object3D): void;
  /** The streets' surfaces and markings once laid (their triangles for the stats), else null. */
  streets(): Streets | null;
  /** The names laid on the ground (62-letter-the-ground): `set` and `remove` a label of a step's own. */
  groundText: GroundText;
  /** Raise the structures; resolves once they stand (they are raised while the map is held back, so it shows finished). */
  raiseStructures(): Promise<Structures>;
}

/** Per grid, finest first: the summer-grass grading (before the textures are in), the hillshade, the strides its tiles draw at, and the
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
    return { tiles, mat, cellM, strides: look.strides, bounds: g.localBounds() };
  });
  console.info("terrain vertices", app.state.vertices, "tiles", sets.map((t) => t.tiles.length));
  return { group, sets, meshes: sets.flatMap((t) => t.tiles.map((x): Mesh => x.mesh)), lod: new TerrainLod(sets, LOD) };
}

/** The named views (`?view=`): a focus, a heading (the bearing from the focus to the camera) and a zoom
 *  distance; the pitch follows the distance. `start` (36, the ramp from the poster) is the one a visitor opens on and
 *  Home goes back to; `default` is the overview that was the first view until 2026-11-10. */
function cameraViews(region: Region, grid: GroundGrid, area: Area | null): Record<string, Pose> {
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
    start: { ...FIRST_VIEW },
    default: view([cx, cy], 238, 800),
    overview: view([cx, cy], 205, 1900),
    top: view([cx, cy], 0, 1500),
    ramp: view([cx - 120, cy - 150], 250, 380),
    viaduct: view([150, 170], 160, 330),
    park: view([px + back * Math.sin(h), py + back * Math.cos(h)], 207, 200),
    // both Columbia campuses from over the river: Morningside on the right, Manhattanville on the left
    campus: view(campus, 258, 1250),
    // an area names its own views, its `start` the first one (12, 10-fetch-the-ground/areas)
    ...(area?.views ?? {}),
  };
}

export async function showTheGround(app: App, container: HTMLElement, chrome: HTMLElement, rail: HTMLElement): Promise<Ground> {
  const params = new URLSearchParams(location.search);
  const profile = startupProfile();
  // The buildings show unless this visitor switched them off (69); set before the existing More-menu layer controls read app state.
  let keptBuildings: string | null = null;
  try { keptBuildings = localStorage.getItem(BUILDINGS_KEY); } catch { /* storage can be unavailable */ }
  if (!buildingsStartOn(keptBuildings)) app.setLayer("buildings", false);
  // the controls are laid out first so the status line is there; everything but the name and that line stays hidden until the map shows
  let zoomLater: (dir: "in" | "out" | "home") => void = () => {};
  const chromeParts = layOutTheChrome(app, chrome, rail, { setLayer, zoom: (dir) => zoomLater(dir) }); // (setLayer is hoisted: the chrome sets the kept layer choices as it is laid out)
  let lastSaid = "";
  app.on("status", (s) => { lastSaid = s.text; });
  const curtain: Curtain = holdTheMapBack(app);
  // a start-up that fails shows the page's controls (the error is in the status line) rather than leave them behind the curtain
  app.on("phase", (p) => { if (p === "failed") curtain.show(); });
  app.status(LOADING_LINE, "busy");
  const grids = await profile.time("terrain fetch+decode", GroundGrids.load());
  const grid = grids.inner;
  const region = await profile.time("region fetch+decode", Region.load(grid));
  // The overlay covers everything drawable (and the inner grid); the shading's coarse fields reach a little beyond.
  const overlayBounds = unionBounds(pad(region.bounds(), 40), grid.localBounds());
  const overlay = new Overlay(overlayBounds);
  const distBounds = pad(overlayBounds, 60);
  // the coarse distance fields: half floats for the shaders, the floats themselves for laying the ground (then let go)
  const field = region.distanceField(distBounds);
  const shared = surfaceUniforms(overlay, region, grid.localBounds(), distBounds, field);
  const boardAt = fieldSampler(field.data, field.size, distBounds, 1);

  // ── renderer, scene, camera ────────────────────────────────────────────
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  // hex tiling on a GPU, plain on a software renderer (41-hide-the-tiling), before any ground material is made
  tiling.mode = chooseTiling(rendererOf(renderer.getContext()), params.get("tiling"));
  // A phone cannot show the extra pixels beyond 1.25× at this map's detail; desks keep the 1.5× cap.
  const { rest: restRatio, moving: movingRatio } = pixelRatios(window.devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches);
  renderer.setPixelRatio(restRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);
  redrawWhenTheContextIsBack(renderer.domElement, () => requestRender()); // a context the browser took and gave back: the map draws again without a touch (47)
  const labels = new CSS2DRenderer();
  labels.setSize(container.clientWidth, container.clientHeight);
  labels.domElement.id = "labels";
  container.appendChild(labels.domElement);

  const scene = new Scene();
  // An architect's render (38-choose-the-palette): a pale sky behind the board, near-white at the horizon (a fresh
  // blue #8fc0ea to #e8f3fc from 2026-10-24 to 10-28), cool sky light and a warm bounce, an ambient high enough
  // that shadows stay soft grey.
  const L = palette.light;
  scene.background = skyGradient(palette.sky.top, palette.sky.horizon);
  const camera = new PerspectiveCamera(RIG.fovDeg, container.clientWidth / container.clientHeight, 2, 30000);
  scene.add(new HemisphereLight(L.hemisphere.sky, L.hemisphere.ground, L.hemisphere.intensity));
  scene.add(new AmbientLight(L.ambient.colour, L.ambient.intensity));
  // A warm late-afternoon sun 35° up from west by north, where the hillshade's light comes from, casting a cheap
  // shadow map from the placed objects only, onto the ground and each other; it follows the focus, its box sized to
  // the zoom, its edges soft.
  const sun = new DirectionalLight(L.sun.colour, L.sun.intensity);
  const toTheSun = new Vector3(...toSun());
  sun.castShadow = false; // nothing casts since 2026-11-01 (Eric: no shadows on objects); the map stays configured for a later look
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = L.shadowRadius;
  scene.add(sun, sun.target);
  renderer.shadowMap.enabled = false;
  renderer.shadowMap.type = PCFSoftShadowMap;
  let shadowHalf = 0;
  function aimTheSun(focus: Vector3, distance: number): void {
    const half = MathUtils.clamp(Math.round(distance * 0.7), 30, 400);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(toTheSun, 800);
    if (half !== shadowHalf) {
      shadowHalf = half;
      const cam = sun.shadow.camera;
      cam.left = cam.bottom = -half; cam.right = cam.top = half; cam.near = 100; cam.far = 1600;
      cam.updateProjectionMatrix();
    }
  }

  const terrain = profile.timeSync("terrain mesh", () => terrainTileSets(app, grids, shared, boardAt));
  scene.add(terrain.group);
  // Riverside retains the skirt below its board; Exit 12N's compact board leaves cut sides open.
  const skirt = boardSkirtForArea(EXIT12N_PROFILE ? "" : AREA_KEY, region.outlines, (x, y) => grids.heightAtLocal(x, y), Math.min(...grids.list.map((g) => g.meta.minHeight)));
  if (skirt) terrain.group.add(skirt);
  // the render loop's state (the rig asks for frames from here on)
  let structures: Structures | null = null;
  let streets: Streets | null = null;
  let queued = false, lastFrame = 0, continuing = false, moving = false;
  /** Whether the crowns between the camera and the off-ramp's roadbed are left out now (the first view, 36). */
  let roadbedClear = false;
  // the names on the ground: the streets' once laid, the places' once the site is in, and other steps' through `set`
  const groundText = letterTheGround({ heightAt: (x, y) => grids.heightAtLocal(x, y), onBoard: (x, y) => region.contains(x, y), requestRender });
  scene.add(groundText.group);

  // ── the camera rig and the views ───────────────────────────────────────
  const views = cameraViews(region, grid, AREA);
  const pitchParam = params.get("pitch");
  const rig = new CameraRig(camera, {
    heightAt: (x, y) => grids.heightAtLocal(x, y),
    // the focus stays over the board
    bounds: region.bounds(),
    // `?pitch=` fixes the pitch (5° to 89.5°); empty or not a number, the curve stands
    pitchOverrideDeg: pitchParam && Number.isFinite(Number(pitchParam)) ? MathUtils.clamp(Number(pitchParam), 5, 89.5) : null,
    onWake: () => requestRender(),
  });
  const setView = (name: string, animate = true) => rig.goTo(views[name] ?? views.start!, animate);
  // `?distance=` brings the named view nearer or further (25 m to 4 km), for a shot at a given zoom
  const distanceParam = Number(params.get("distance"));
  const first = views[params.get("view") ?? "start"] ?? views.start!;
  rig.goTo(distanceParam > 0 ? { ...first, distance: MathUtils.clamp(distanceParam, RIG.minDistanceM, RIG.maxDistanceM) } : first, false);
  // lighter while the camera still sits on the first view it opened on (36); full for good once it moves away
  const firstDetail = new FirstViewDetail(first === views.start && !(distanceParam > 0), views.start);

  // ── picking ────────────────────────────────────────────────────────────
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  function pick(clientX: number, clientY: number): Pick | null {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(terrain.meshes, true)[0];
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
    // a Shift-drag turns the view where no selection box takes it (Riverside, as before 2026-11-19); on Exit 12N it draws the box
    shiftTurns: !FEATURES.multiSelect,
  });
  const surfaceHeightAt = (x: number, y: number): number => grids.heightAtLocal(x, y);

  // ── rendering on demand ────────────────────────────────────────────────
  const frameHooks = new Set<() => void>();
  const failedHooks = new Set<() => void>();
  const focusPoint = new Vector3();
  /** Whether the last frame still had something changing (the camera, a tree chunk's level, a name's fade). */
  let frameBusy = true;
  const frameStats: FrameStats = { frames: 0, ms: 0, cpuMs: 0, calls: 0, triangles: 0, verticesInView: 0, pixelRatio: restRatio };
  const performanceSnapshot = (): PerformanceSnapshot => textureMemory(scene, renderer.info.render.calls, renderer.info.render.triangles, renderer.info.memory.textures);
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
    const light = firstDetail.light(rig.pose);
    // the crowns left out over the roadbed come back with the full detail, at the first move (36)
    if (!light && roadbedClear) { roadbedClear = false; structures?.leaveOutTrees(null); }
    frameStats.verticesInView = terrain.lod.update(camera, container.clientHeight, light ? FIRST_VIEW_DETAIL.terrain : undefined).verticesInView;
    const zoomed = structures?.setZoom(rig.pose.distance, camera.position, light ? FIRST_VIEW_DETAIL.trees : undefined) ?? false;
    runEachStep(frameHooks, failedHooks, (e) => app.report(e, "Drawing the map")); // one that throws is left out and said once: the frame goes on (47)
    const fading = groundText.update(camera, rig.pose, rig.pose.distance, { width: container.clientWidth, height: container.clientHeight });
    if (fading) requestRender();
    frameBusy = stillMoving || zoomed || fading;
    renderer.render(scene, camera);
    labels.render(scene, camera);
    app.state.camera = rig.state();
    frameStats.frames++;
    frameStats.calls = renderer.info.render.calls;
    frameStats.triangles = renderer.info.render.triangles;
    frameStats.cpuMs = performance.now() - t0;
    if (showStats) chromeParts.setStats(`${(frameStats.ms || frameStats.cpuMs).toFixed(1)} ms · ${frameStats.calls} calls · ${Math.round(frameStats.triangles / 1000)}k tris`);
    continuing = stillMoving || frameStats.frames < 2;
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
  for (const event of ["phase", "submissions", "submission-selected", "layer"] as const) app.on(event, () => requestRender());
  overlay.onCommit = requestRender;
  scene.addEventListener("childadded", requestRender);
  scene.addEventListener("childremoved", requestRender);
  for (const s of terrain.sets) void s.mat.ready.then(requestRender);
  // The orthos never reject: a photo that does not load resolves to null over a lawn-coloured stand-in (said once in
  // the status line). The map is not shown until everything of its own has its final look (the orthos, the tiling textures, the
  // streets, the structures, the names on the ground), so these all load at once, behind the curtain (46-reveal-the-map), the
  // canvas drawing hidden meanwhile so its shaders are compiled and its textures uploaded. It waits for nothing else: the
  // proposals and the controls that need the votes API join when they are in.
  const orthos = Promise.all(terrain.sets.map((m) => m.mat.ready));
  void orthos.then((ts) => {
    if (ts.every(Boolean)) return;
    // said once everything has loaded, so the loading lines that follow do not hide it
    const say = () => app.status("The ground's aerial photo did not load; the ground shows without it.");
    if (app.state.phase === "ready") say(); else { const off = app.on("phase", (p) => { if (p === "ready") { off(); say(); } }); }
  });
  // the orthos are the streets' detail layer too: the inner grid's, then the neighbourhood's
  void orthos.then(([fine, wide]) => {
    shared.uDetailFine.value = fine ?? wide ?? orthoStandIn(); shared.uDetailFineBox.value.set(...terrain.sets[0]!.bounds);
    shared.uDetailWide.value = wide ?? fine ?? orthoStandIn(); shared.uDetailWideBox.value.set(...(terrain.sets[1] ?? terrain.sets[0]!).bounds);
  });
  /** The next frame drawn, or a half second on (a tab in the background draws none, and the map must still show). */
  const nextFrame = () => new Promise<void>((resolve) => { const t = setTimeout(resolve, 500); requestRender(); requestAnimationFrame(() => { clearTimeout(t); resolve(); }); });
  /** Draw hidden frames until nothing is changing any more and no name is still having its glyphs made (two quiet frames in a
   *  row), or `ms` have passed: the first picture the visitor sees is then the last. */
  async function drawUntilFinished(ms: number): Promise<void> {
    const until = performance.now() + ms;
    let quiet = 0;
    while (quiet < 2 && performance.now() < until) {
      await nextFrame();
      quiet = frameBusy || groundText.pending() > 0 ? 0 : quiet + 1;
    }
  }
  let raising: Promise<Structures> | null = null;
  const raiseOnce = (): Promise<Structures> => (raising ??= raise());
  void (async () => {
    const textured = profile.time("textures", textureTheSurfaces(shared));
    const laid = profile.time("streets", layTheStreets(shared, EXAGGERATION.k === 1 ? undefined : (x, y) => EXAGGERATION.liftOnShown(grids.heightAtLocal(x, y)))).then(COMPACT_STARTUP && !GROUND_PHOTO ? async (l) => {
      await profile.time("coarsen phone ground", coarsenPhoneGroundOffThread(terrain.sets.flatMap((s) => s.tiles)));
      streets = l;
      if (l) terrain.group.add(l.group);
      app.state.streetsLoaded = true;
    } : (l) => {
      streets = l;
      if (l) terrain.group.add(l.group);
      app.state.streetsLoaded = true; // laid, or none to lay (no step 15 data)
    });
    const named = profile.time("street names", groundText.loadStreets());
    const missing = await curtain.waitFor({
      "The ground's aerial photo": orthos, "The ground's textures": textured, "The streets": laid, "The street names": named, "The trees, buildings and bridges": profile.time("trees and structures", raiseOnce()),
    }, MAP_WAIT_MS);
    for (const name of missing.failed) app.report(new Error(`${name} did not load`), "The map");
    try { await Promise.race([renderer.compileAsync(scene, camera), new Promise((r) => setTimeout(r, 3000))]); } catch { /* the hidden frames compile what is left */ }
    await profile.time("first frame", drawUntilFinished(3000));
    curtain.show(); // the map and the controls, once
    profile.mark("reveal");
    if (profile.snapshot()) (window as Window & { __x12profile?: () => unknown }).__x12profile = profile.snapshot;
    app.state.terrainLoaded = true;
    app.setPhase("ground");
    requestRender();
    const note = sayWhatIsMissing(missing);
    if (note) app.status(note, "info"); else app.clearStatus();
    // what was late comes in later: the line that said so goes, but only that line, and only when nothing failed
    if (missing.late.length) void Promise.allSettled([orthos, textured, laid, named, raiseOnce()]).then(() => { requestRender(); if (!missing.failed.length && lastSaid === note) app.clearStatus(); });
  })().catch((e: unknown) => { curtain.show(); app.report(e, "The ground"); });

  // ── layers: the app holds which are on; the structures and the shading follow ──
  // The bridges' one switch carries the piers and the site's outlines too.
  async function setLayer(layer: LayerName, on: boolean): Promise<void> {
    app.setLayer(layer, on);
    if (layer === "bridges") { app.setLayer("piers", on); app.setLayer("features", on); }
  }
  // No selection recede (City Edit dims the ground while a drawing is selected): removed 2026-11-03, Eric: "the
  // lighting should never change. It should always remain the same."

  zoomLater = (dir) => { if (dir === "home") setView("start"); else rig.zoomBy(dir === "in" ? 0.7 : 1 / 0.7); };
  // how to move the view, said on every load (`?tip=0` keeps it away, for the checks' shots)
  explainTheCamera(app, container, params.get("tip") === "0", undefined, !FEATURES.multiSelect);
  for (const l of ["trees", "buildings", "bridges"] as const) if (params.get(l) === "0") void setLayer(l, false);

  // ── moments: the line and the rim flashed where a placement is refused, the easement's line pulsed when a tool is armed ──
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
    // the line widens and back over 0.75 s (until 2026-11-03 the easement's fill tinted up to 0.16 and stayed at 0.05)
    stopArm = animate((t) => { shared.uArmed.value = t < 0.625 ? Math.sin(Math.PI * t * 1.6) : 0; }, 1200);
  }

  async function raise(): Promise<Structures> {
    // every (re)build takes the tiers' look: a Columbia building in the neighbourhood greys, a tree on the ramp does not
    // nothing off the board is raised; every (re)build takes the tiers' look
    const shadeStructures = (root: Object3D) => {
      const bridges = root.getObjectByName("bridges");
      if (EXIT12N_PROFILE && bridges) shadeByTier(bridges, shared, 1, true);
      shadeByTier(root, shared);
    };
    const raised = await raiseStructures(app, grids, overlay, region.landmarks, () => { if (structures) shadeStructures(structures.group); requestRender(); },
      (x, y) => region.contains(x, y), EXIT12N_PROFILE ? region.outlines : undefined);
    structures = raised;
    // still on the first view: leave out the crowns that stand between the camera and the off-ramp's roadbed, so the
    // ramp reads as a strip up the screen with the park either side (the shepherd, 2026-11-10)
    const ramp = offRampOf(region.ramp);
    if (ramp && firstDetail.light(rig.pose)) {
      const eye = [camera.position.x, -camera.position.z, camera.position.y] as const;
      const targets = roadbedSamples(ramp, POSTER_AT).map(([x, y]) => [x, y, grids.heightAtLocal(x, y)] as const);
      // only trees in the box the sight lines span are worth asking
      const xs = [eye[0], ...targets.map((t) => t[0])], ys = [eye[1], ...targets.map((t) => t[1])];
      const [w, e, s, n] = [Math.min(...xs) - 20, Math.max(...xs) + 20, Math.min(...ys) - 20, Math.max(...ys) + 20];
      raised.stats.treesLeftOut = raised.leaveOutTrees((t) => t.x >= w && t.x <= e && t.y >= s && t.y <= n
        && crownInTheWay(eye, targets, { x: t.x, y: t.y, midZ: (t.crownBottomZ + t.baseZ + t.h) / 2, rXY: 1.15 * t.crownR, rZ: (t.baseZ + t.h - t.crownBottomZ) / 2 }));
      roadbedClear = true;
    }
    shadeStructures(raised.group);
    scene.add(raised.group);
    chromeParts.setCounts(raised.counts);
    groundText.setPlaces(COMPACT_STARTUP ? boardPlaceNames(namedPlaces(raised.site.features, region.landmarks), (x, y) => region.contains(x, y)) : namedPlaces(raised.site.features, region.landmarks));
    app.state.structuresLoaded = true;
    return raised;
  }

  return {
    grid, grids, region, overlay, scene, camera, canvas: renderer.domElement, rig, start: { ...views.start! }, requestRender, frameStats, performanceSnapshot, rail, chrome, pick, surfaceHeightAt,
    controls: chromeParts,
    screenOf(x, y) {
      const v = new Vector3(x, surfaceHeightAt(x, y), -y).project(camera), r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    sampleHeight: async (lat, lon) => { const [x, y] = grid.local.toLocal(lat, lon); return grids.heightAtLocal(x, y); },
    onFrame: (cb) => { frameHooks.add(cb); return () => frameHooks.delete(cb); },
    flashBoundary, setArmed, setView,
    shadeByTier: (root) => shadeByTier(root, shared, palette.objects.saturation),
    streets: () => streets,
    groundText,
    raiseStructures: raiseOnce,
  };
}

type ProbeTexture = { isTexture?: boolean; image?: { width?: number; height?: number; data?: { byteLength: number } }; generateMipmaps?: boolean };

/** A conservative CPU-side allocation estimate for live Three textures: browser images are RGBA, typed arrays exact. */
function textureMemory(scene: Scene, calls: number, triangles: number, rendererTextures: number): PerformanceSnapshot {
  const textures = new Set<ProbeTexture>();
  const see = (value: unknown) => {
    if (value && typeof value === "object" && (value as ProbeTexture).isTexture) textures.add(value as ProbeTexture);
  };
  see(scene.background);
  scene.traverse((object) => {
    const material = (object as unknown as { material?: unknown }).material;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (!m || typeof m !== "object") continue;
      for (const value of Object.values(m)) see(value);
      for (const uniform of Object.values((m as { uniforms?: Record<string, { value?: unknown }> }).uniforms ?? {})) see(uniform?.value);
    }
  });
  let textureBytes = 0, textureMipmappedBytes = 0;
  for (const texture of textures) {
    const image = texture.image;
    const pixels = Math.max(1, (image?.width ?? 1) * (image?.height ?? 1));
    const bytes = image?.data?.byteLength ?? pixels * 4;
    textureBytes += bytes;
    textureMipmappedBytes += texture.generateMipmaps === false ? bytes : Math.round(bytes * 1.33);
  }
  return { calls, triangles, textures: Math.max(rendererTextures, textures.size), textureBytes, textureMipmappedBytes };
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
