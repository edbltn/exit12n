// node check-it-works/98-weigh-the-scene.mjs --url http://127.0.0.1:5640/ [--profile phone|small-2|small-3|desktop]
//   [--out weigh.json] [--shots dir] [--reference dir] [--admin boss@example.org] [--expect-proposals 104]
//   [--gl metal|swiftshader] [--tree] [--no-path] [--session seconds] [--budget phone|file.json]
// Weigh the 3D scene as a phone holds it: how much GPU memory the page asks for (every buffer, texture and
// renderbuffer the page allocates through WebGL, counted at the call, with the high-water mark, plus the drawing
// buffer at the profile's pixel ratio), how many triangles and draw calls each fixed view draws and which kind of
// thing they belong to (ground, streets, trees, buildings, bridges, proposals, pins and names), how long a frame takes on
// the real GPU with the phone's CPU throttle, the JS heap and the array buffers the page keeps, and the bytes it
// downloads. One JSON out; `gpu_mb: N` and the other headline numbers on stdout for a keep-or-revert loop.
// It exits 1, with no `gpu_mb` line, when the page is not the page it should be: an error in the console, the admin
// not signed in, a proposal missing from the map, a view that draws nothing, or (with --budget) a number over budget.
// Run it against a production build served by 04-serve-a-build.mjs with an API that has EXIT12N_FAKE_AUTH=1 and the
// admin's address in EXIT12N_ADMIN_EMAILS, inside the machine's headless lock. No real phone is involved: this is
// headless Chromium on this Mac's GPU (ANGLE Metal) at a phone's viewport, pixel ratio and a throttled CPU.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const has = (n) => args.includes(n);

/** The devices measured: a phone as the brief names it, the smallest phone at two pixel ratios with a slower CPU, a desk. */
export const PROFILES = {
  phone: { width: 390, height: 844, dpr: 3, throttle: 4, mobile: true },
  "small-2": { width: 320, height: 568, dpr: 2, throttle: 6, mobile: true },
  "small-3": { width: 320, height: 568, dpr: 3, throttle: 6, mobile: true },
  desktop: { width: 1280, height: 800, dpr: 1, throttle: 1, mobile: false },
};

/** The fixed views, as camera poses in the board's local metres (x east, y north; the pitch follows the distance).
 *  `first` is the page's own opening view, measured as it opens (its lighter first-view detail) and is not set here. */
export const VIEWS = [
  // the whole board from above (the rectangle's centre, its long side up a phone's screen)
  { name: "board", pose: { x: -122.8, y: -464.8, headingDeg: 209.1, distance: 2050 } },
  // the densest stretch of proposals (25 of production's 104 within 60 m, 2026-11-21): the courts and the stage
  { name: "dense", pose: { x: -280, y: -425, headingDeg: 209, distance: 150 } },
  // street level, down a tree-lined street: trunks and crowns against the sky
  { name: "trees", pose: { x: -75, y: -405, headingDeg: 209, distance: 30 } },
  // the avenue with the most trees around it (20 in 30 m), crowns filling the frame
  { name: "avenue", pose: { x: 105, y: -435, headingDeg: 29, distance: 40 } },
  // the opening view again after the camera has moved (full detail from then on)
  { name: "first-full", pose: null },
];

/** The budgets `--budget phone` holds the phone profile to (every proposal shown): what was measured on 2026-11-21
 *  after the night's memory work (79.45 MB, 26.44 and 31.41 MB, 476,991 triangles and 235 calls as opened; 173.53 MB,
 *  81.37, 70.55, 877,331 and 237 before it), plus about 5 %. A layer made for nothing, a format widened, a mesh
 *  grown or a thinning undone fails here before it reaches a phone. */
export const BUDGETS = { phone: { gpu_mb: 84, textures_mb: 28, buffers_mb: 33.5, triangles_first_as_opened: 501000, calls_first_as_opened: 250 } };

/** Bytes a pixel takes on a GPU by WebGL internal format (three-channel formats are padded to four: no phone GPU and
 *  no Metal has a 24-bit texture). */
const BPP = {
  0x8058: 4, 0x8c43: 4, 0x8051: 4, 0x8c41: 4, 0x8229: 1, 0x822b: 2, 0x822d: 2, 0x822f: 4, 0x881a: 8, 0x881b: 8, 0x822e: 4, 0x8230: 8,
  0x8814: 16, 0x8815: 16, 0x8c3a: 4, 0x8059: 4, 0x8d62: 2, 0x8056: 2, 0x8057: 2, 0x81a5: 2, 0x81a6: 4, 0x8cac: 4, 0x88f0: 4, 0x8cad: 8,
  0x8d48: 1, 0x8232: 1, 0x8231: 1, 0x8234: 2, 0x8233: 2, 0x8236: 4, 0x8235: 4, 0x8238: 2, 0x8237: 2, 0x823a: 4, 0x8239: 4, 0x823c: 8, 0x823b: 8,
  0x8d7c: 4, 0x8d8e: 4, 0x8d76: 8, 0x8d88: 8, 0x8d70: 16, 0x8d82: 16, 0x8f94: 1, 0x8f95: 2, 0x8f97: 4,
};

/** Runs in the page before anything else: count what WebGL is asked to allocate, per context, as it is asked. */
function trackTheGpu(BPP) {
  const T = (window.__gl = { contexts: [], peak: 0, peakParts: null, total: 0, unknown: [], errors: [], marks: {} });
  const CH = { 0x1908: 4, 0x1907: 4, 0x1909: 1, 0x1906: 1, 0x190a: 2, 0x1902: 1, 0x84f9: 1, 0x1903: 1, 0x8227: 2, 0x8d94: 1, 0x8228: 2, 0x8d98: 4, 0x8d99: 4 };
  const perPixel = (internal, format, type) => {
    if (BPP[internal]) return BPP[internal];
    const ch = CH[internal] ?? CH[format];
    if (ch) {
      if (type === 0x1406) return ch * 4;                       // FLOAT
      if (type === 0x140b || type === 0x8d61) return ch * 2;    // HALF_FLOAT
      if (type === 0x8363 || type === 0x8033 || type === 0x8034 || type === 0x1403) return 2;
      if (type === 0x1405 || type === 0x84fa) return 4;
      return ch;
    }
    if (!T.unknown.includes(internal)) T.unknown.push(internal);
    return 4;
  };
  const sum = () => {
    let b = 0, t = 0, r = 0;
    for (const c of T.contexts) { b += c.bufferBytes; t += c.textureBytes; r += c.renderbufferBytes; }
    T.total = b + t + r;
    if (T.total > T.peak) { T.peak = T.total; T.peakParts = { buffers: b, textures: t, renderbuffers: r, at: performance.now() }; }
  };
  const track = (gl, canvas, type) => {
    const c = { type, canvas, buffers: new Map(), textures: new Map(), renderbuffers: new Map(), bufferBytes: 0, textureBytes: 0, renderbufferBytes: 0, bound: new Map(), boundTex: new Map(), unit: 0x84c0, rb: null, created: performance.now() };
    T.contexts.push(c);
    const before = (name, fn) => {
      const orig = gl[name];
      if (typeof orig !== "function") return;
      gl[name] = function (...a) { try { fn(a); } catch (e) { if (T.errors.length < 20) T.errors.push(`${name}: ${e}`); } return orig.apply(this, a); };
    };
    const setBuffer = (buf, bytes) => { if (!buf) return; c.bufferBytes += bytes - (c.buffers.get(buf) ?? 0); c.buffers.set(buf, bytes); sum(); };
    const texTarget = (t) => (t >= 0x8515 && t <= 0x851a ? 0x8513 : t);
    const cur = (t) => c.boundTex.get(`${c.unit}:${texTarget(t)}`);
    const retotal = (tex) => {
      const i = c.textures.get(tex);
      if (!i) return;
      let bytes = 0;
      if (i.storage) bytes = i.storage;
      else { for (const v of Object.values(i.levels)) bytes += v; if (i.mip && Object.keys(i.levels).length <= (i.cube ? 6 : 1)) bytes = Math.round(bytes * 4 / 3); }
      c.textureBytes += bytes - i.bytes; i.bytes = bytes; sum();
    };
    const info = (tex, t) => { let i = c.textures.get(tex); if (!i) { i = { w: 0, h: 0, d: 1, fmt: 0, levels: {}, storage: 0, mip: false, bytes: 0, cube: texTarget(t) === 0x8513 }; c.textures.set(tex, i); } return i; };
    before("bindBuffer", ([t, b]) => c.bound.set(t, b));
    before("bufferData", ([t, d]) => setBuffer(c.bound.get(t), typeof d === "number" ? d : (d?.byteLength ?? 0)));
    before("deleteBuffer", ([b]) => { if (c.buffers.has(b)) { c.bufferBytes -= c.buffers.get(b); c.buffers.delete(b); sum(); } });
    before("activeTexture", ([u]) => { c.unit = u; });
    before("bindTexture", ([t, tex]) => c.boundTex.set(`${c.unit}:${t}`, tex));
    before("texStorage2D", ([t, levels, f, w, h]) => {
      const tex = cur(t); if (!tex) return;
      const i = info(tex, t); i.w = w; i.h = h; i.fmt = f; i.mips = levels;
      let px = 0; for (let l = 0; l < levels; l++) px += Math.max(1, w >> l) * Math.max(1, h >> l);
      i.storage = px * perPixel(f) * (i.cube ? 6 : 1); retotal(tex);
    });
    before("texStorage3D", ([t, levels, f, w, h, d]) => {
      const tex = cur(t); if (!tex) return;
      const i = info(tex, t); i.w = w; i.h = h; i.d = d; i.fmt = f; i.mips = levels;
      let px = 0; for (let l = 0; l < levels; l++) px += Math.max(1, w >> l) * Math.max(1, h >> l) * d;
      i.storage = px * perPixel(f); retotal(tex);
    });
    before("texImage2D", (a) => {
      const [t, level, f] = a; const tex = cur(t); if (!tex) return;
      let w, h, format, type;
      if (a.length >= 9) { w = a[3]; h = a[4]; format = a[6]; type = a[7]; }
      else { const s = a[5]; format = a[3]; type = a[4]; w = s?.videoWidth || s?.naturalWidth || s?.displayWidth || s?.width || 0; h = s?.videoHeight || s?.naturalHeight || s?.displayHeight || s?.height || 0; }
      const i = info(tex, t); if (level === 0) { i.w = w; i.h = h; i.fmt = f; }
      i.levels[`${t}:${level}`] = w * h * perPixel(f, format, type); retotal(tex);
    });
    before("texImage3D", ([t, level, f, w, h, d, , format, type]) => {
      const tex = cur(t); if (!tex) return;
      const i = info(tex, t); if (level === 0) { i.w = w; i.h = h; i.d = d; i.fmt = f; }
      i.levels[`${t}:${level}`] = w * h * d * perPixel(f, format, type); retotal(tex);
    });
    before("compressedTexImage2D", (a) => {
      const [t, level, f, w, h] = a; const tex = cur(t); if (!tex) return;
      const i = info(tex, t); if (level === 0) { i.w = w; i.h = h; i.fmt = f; }
      const data = a[6]; i.levels[`${t}:${level}`] = typeof data === "number" ? data : (data?.byteLength ?? 0); retotal(tex);
    });
    before("copyTexImage2D", ([t, level, f, , , w, h]) => {
      const tex = cur(t); if (!tex) return;
      const i = info(tex, t); if (level === 0) { i.w = w; i.h = h; i.fmt = f; }
      i.levels[`${t}:${level}`] = w * h * perPixel(f); retotal(tex);
    });
    before("generateMipmap", ([t]) => { const tex = cur(t); const i = tex && c.textures.get(tex); if (i) { i.mip = true; retotal(tex); } });
    before("deleteTexture", ([tex]) => { const i = c.textures.get(tex); if (i) { c.textureBytes -= i.bytes; c.textures.delete(tex); sum(); } });
    before("bindRenderbuffer", ([, rb]) => { c.rb = rb; });
    const setRb = (bytes, w, h, f, samples) => { if (!c.rb) return; c.renderbufferBytes += bytes - (c.renderbuffers.get(c.rb)?.bytes ?? 0); c.renderbuffers.set(c.rb, { bytes, w, h, f, samples }); sum(); };
    before("renderbufferStorage", ([, f, w, h]) => setRb(w * h * perPixel(f), w, h, f, 1));
    before("renderbufferStorageMultisample", ([, samples, f, w, h]) => setRb(w * h * perPixel(f) * Math.max(1, samples), w, h, f, samples));
    before("deleteRenderbuffer", ([rb]) => { const i = c.renderbuffers.get(rb); if (i) { c.renderbufferBytes -= i.bytes; c.renderbuffers.delete(rb); sum(); } });
  };
  for (const proto of [HTMLCanvasElement.prototype, typeof OffscreenCanvas === "undefined" ? null : OffscreenCanvas.prototype]) {
    if (!proto) continue;
    const getContext = proto.getContext;
    proto.getContext = function (type, ...rest) {
      const gl = getContext.call(this, type, ...rest);
      if (gl && /webgl/.test(String(type)) && !gl.__weighed) { Object.defineProperty(gl, "__weighed", { value: true }); track(gl, this, type); }
      return gl;
    };
  }
  // when the page first drew, showed the map and was ready (ms since navigation)
  const m = (window.__marks = { first: null, shown: null, ready: null });
  const tick = () => {
    if (!m.first && window.exit12n?.frameStats?.frames > 0) m.first = performance.now();
    if (!m.shown && document.body?.dataset.map === "shown") m.shown = performance.now();
    if (!m.ready && window.exit12n?.state?.phase === "ready") m.ready = performance.now();
    if (!m.ready || !m.shown) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ }
  // a seeded scene: the page's random choices (which proposal the suggestion offers, and its dotted ring on the map)
  // fall the same way every run, so two runs of one build draw the same pictures
  let seed = 0x12f00d;
  Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Runs in the page: what the GPU tracker has counted so far. */
function readTheGpu() {
  const T = window.__gl;
  const contexts = T.contexts.map((c) => {
    const cv = c.canvas, gl = cv.getContext(c.type), attrs = gl.getContextAttributes?.() ?? {};
    const samples = attrs.antialias ? gl.getParameter(gl.SAMPLES) || 4 : 1;
    const px = gl.drawingBufferWidth * gl.drawingBufferHeight;
    // the drawing buffer: colour and depth at `samples`, the resolved colour, and the buffer on screen
    const drawingBufferBytes = px * 4 * (samples > 1 ? 2 * samples + 2 : (attrs.depth === false ? 2 : 3));
    const textures = [...c.textures.values()].map((i) => ({ w: i.w, h: i.h, d: i.d, fmt: i.fmt, mips: i.mips ?? (i.mip ? "generated" : 1), bytes: i.bytes })).sort((a, b) => b.bytes - a.bytes);
    return {
      type: c.type, inPage: cv instanceof HTMLCanvasElement && cv.isConnected, id: cv.id || cv.parentElement?.id || "", width: cv.width, height: cv.height,
      drawingBuffer: { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, samples, bytes: drawingBufferBytes }, lost: gl.isContextLost(),
      buffers: c.buffers.size, bufferBytes: c.bufferBytes, textures: c.textures.size, textureBytes: c.textureBytes, renderbuffers: c.renderbuffers.size, renderbufferBytes: c.renderbufferBytes,
      largestTextures: textures.slice(0, 40), largestBuffers: [...c.buffers.values()].sort((a, b) => b - a).slice(0, 25),
      renderbufferList: [...c.renderbuffers.values()],
    };
  });
  return { total: T.total, peak: T.peak, peakParts: T.peakParts, unknownFormats: T.unknown, errors: T.errors, contexts };
}

/** Runs in the page: catch the app's renderer (three hands it to the scene's onBeforeRender) and wait until the picture stands still. */
async function settle(ms = 6000) {
  const x = window.exit12n;
  if (!window.__renderer) {
    const scene = x.scene, was = Object.getOwnPropertyDescriptor(scene, "onBeforeRender");
    scene.onBeforeRender = function (r, s, cam) { window.__renderer = r; window.__camera = cam; if (was) Object.defineProperty(scene, "onBeforeRender", was); else delete scene.onBeforeRender; };
  }
  const until = performance.now() + ms;
  let quiet = 0, last = "";
  while (quiet < 3 && performance.now() < until) {
    x.requestRender();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const sig = `${x.frameStats.triangles}:${x.frameStats.calls}:${x.frameStats.pixelRatio}`;
    quiet = !x.state.moving && sig === last ? quiet + 1 : 0;
    last = sig;
  }
  return { quiet, frames: x.frameStats.frames };
}

/** Runs in the page: the census. Every drawable thing by kind (its triangles as loaded and as drawn in this view), the
 *  geometry bytes by kind (each attribute once), the textures by kind (each texture once, by its first user). */
async function weigh(tree) {
  const x = window.exit12n, scene = x.scene, r = window.__renderer;
  const kindOf = (o) => {
    const names = [];
    for (let p = o; p; p = p.parent) if (p.name) names.push(p.name);
    const path = names.reverse().join("/");
    const has = (re) => re.test(path);
    if (has(/ghost|^live-/i)) return ["ghosts", path];
    if (has(/camera-marker|figure|person/i)) return ["figure", path];
    if (has(/pin|badge|cluster/i)) return ["pins", path];
    if (has(/proposal|drawing|^changes|object|preset|placed|kite|selection|handle|box/i)) return ["proposals", path];
    if (has(/^terrain\/terrain-|skirt/)) return ["ground", path];
    if (has(/street|marking|curb|road|kerb|lane/i)) return ["streets", path];
    if (has(/tree|crown|trunk|canopy/i)) return ["trees", path];
    if (has(/building/i)) return ["buildings", path];
    if (has(/bridge|deck|pier|viaduct|slab|structure|site|feature|outline/i)) return ["structures", path];
    if (has(/text|label|name|letter/i)) return ["names", path];
    return ["other", path];
  };
  const visible = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const kinds = {}, paths = {};
  const kind = (k) => (kinds[k] ??= { objects: 0, visibleObjects: 0, triangles: 0, visibleTriangles: 0, drawnTriangles: 0, drawnCalls: 0, drawnLines: 0, drawnPoints: 0, geometryBytes: 0, textureBytes: 0, textures: 0, instances: 0 });
  const seenAttr = new Set(), seenTex = new Map();
  const bytesOf = (a) => {
    const store = a.isInterleavedBufferAttribute ? a.data : a;
    if (seenAttr.has(store)) return 0;
    seenAttr.add(store);
    const arr = store.array;
    return arr ? arr.byteLength : 0;
  };
  const TEXEL = (t) => {
    // three's constants: RGBAFormat 1023, RGBFormat 1022, RedFormat 1028, RGFormat 1030, DepthFormat 1026; UnsignedByteType 1009, HalfFloatType 1016, FloatType 1015
    const ch = t.format === 1028 || t.format === 1026 || t.format === 1021 || t.format === 1024 ? 1 : t.format === 1030 || t.format === 1025 ? 2 : 4;
    const per = t.type === 1015 ? 4 : t.type === 1016 ? 2 : t.type === 1012 || t.type === 1014 ? 4 : 1;
    return ch * per;
  };
  const texBytes = (t) => {
    const im = t.image; if (!im) return 0;
    const w = im.videoWidth || im.naturalWidth || im.width || 0, h = im.videoHeight || im.naturalHeight || im.height || 0, d = im.depth || 1;
    const base = w * h * d * TEXEL(t);
    return t.generateMipmaps || (t.mipmaps && t.mipmaps.length > 1) ? Math.round(base * 4 / 3) : base;
  };
  const seeTex = (v, k, path) => {
    if (!v || typeof v !== "object" || !v.isTexture || seenTex.has(v)) return;
    const im = v.image, bytes = texBytes(v);
    seenTex.set(v, { kind: k, path, name: v.name || "", w: im?.width ?? 0, h: im?.height ?? 0, format: v.format, type: v.type, mips: !!v.generateMipmaps, bytes, source: im?.currentSrc?.split("/").pop() ?? im?.constructor?.name ?? "" });
    kind(k).textureBytes += bytes; kind(k).textures++;
  };
  const count = (o, geometry, group) => {
    const index = geometry.index, position = geometry.attributes.position;
    if (!position && !index) return 0;
    let start = geometry.drawRange.start, end = start + geometry.drawRange.count;
    if (group) { start = Math.max(start, group.start); end = Math.min(end, group.start + group.count); }
    const n = index ? index.count : position.isInstancedBufferAttribute ? 0 : position.count;
    start = Math.max(start, 0); end = Math.min(end, n);
    return Math.max(0, end - start);
  };
  // each proposal's object is a child of the `proposals` group standing at its point: its type is its proposal's
  const typeAt = new Map();
  for (const sub of x.state.submissions) if (sub.kind === "point") typeAt.set(`${Math.round(sub.coords[0][0] * 10)},${Math.round(sub.coords[0][1] * 10)}`, sub.typeId);
  const proposals = scene.getObjectByName("proposals"), types = {};
  const typeOf = (o) => {
    let top = o;
    while (top.parent && top.parent !== proposals) top = top.parent;
    if (top.parent !== proposals) return o.name && /existing-courts/.test(o.parent?.name ?? "") ? "(removals of what is there)" : "(other)";
    return typeAt.get(`${Math.round(top.position.x * 10)},${Math.round(-top.position.z * 10)}`) ?? (Math.abs(top.position.x) + Math.abs(top.position.z) < 1e-6 ? "(paths)" : "(unmatched)");
  };
  const drawables = [];
  scene.traverse((o) => {
    if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite) || !o.geometry) return;
    const [k, path] = kindOf(o), K = kind(k), g = o.geometry;
    const instances = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? Math.min(g.instanceCount ?? Infinity, g._maxInstanceCount ?? Infinity) : 1;
    const tris = o.isMesh || o.isSprite ? Math.floor(count(o, g, null) / 3) * (Number.isFinite(instances) ? instances : 1) : 0;
    K.objects++; K.triangles += tris; K.instances += o.isInstancedMesh ? o.count : 0;
    if (visible(o)) { K.visibleObjects++; K.visibleTriangles += tris; }
    for (const a of Object.values(g.attributes)) K.geometryBytes += bytesOf(a);
    if (g.index) K.geometryBytes += bytesOf(g.index);
    if (o.isInstancedMesh) { K.geometryBytes += bytesOf(o.instanceMatrix); if (o.instanceColor) K.geometryBytes += bytesOf(o.instanceColor); }
    if (g.morphAttributes) for (const list of Object.values(g.morphAttributes)) for (const a of list) K.geometryBytes += bytesOf(a);
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      for (const v of Object.values(m)) seeTex(v, k, path);
      for (const u of Object.values(m.uniforms ?? {})) { seeTex(u?.value, k, path); if (Array.isArray(u?.value)) for (const v of u.value) seeTex(v, k, path); }
    }
    const p = (paths[path] ??= { kind: k, objects: 0, triangles: 0, visibleTriangles: 0, drawnTriangles: 0, drawnCalls: 0 });
    p.objects++; p.triangles += tris; if (visible(o)) p.visibleTriangles += tris;
    const type = k === "proposals" ? typeOf(o) : null;
    if (type) { const T = (types[type] ??= { meshes: 0, triangles: 0, drawnTriangles: 0, drawnCalls: 0 }); T.meshes++; T.triangles += tris; }
    drawables.push({ o, k, path, instances, type });
  });
  seeTex(scene.background, "sky", "background");
  seeTex(scene.environment, "sky", "environment");
  // what this view draws, by kind: three calls each drawn item's onBeforeRender (one per material group)
  const restore = [];
  for (const d of drawables) {
    const { o } = d, own = Object.getOwnPropertyDescriptor(o, "onBeforeRender"), prior = o.onBeforeRender;
    o.onBeforeRender = function (rr, s, cam, geometry, material, group) {
      const n = count(o, geometry, group) * (material?.wireframe ? 2 : 1);
      const inst = o.isInstancedMesh ? o.count : geometry.isInstancedBufferGeometry ? (Number.isFinite(geometry.instanceCount) ? geometry.instanceCount : (geometry._maxInstanceCount ?? 1)) : 1;
      const K = kinds[d.k], p = paths[d.path];
      K.drawnCalls++; p.drawnCalls++;
      if (d.type) types[d.type].drawnCalls++;
      if (o.isMesh || o.isSprite) { const t = Math.floor(n / 3) * inst; K.drawnTriangles += t; p.drawnTriangles += t; if (d.type) types[d.type].drawnTriangles += t; }
      else if (o.isLine) K.drawnLines += n; else K.drawnPoints += n;
      return prior.call(this, rr, s, cam, geometry, material, group);
    };
    restore.push(() => { if (own) Object.defineProperty(o, "onBeforeRender", own); else delete o.onBeforeRender; });
  }
  const sceneOwn = Object.getOwnPropertyDescriptor(scene, "onBeforeRender"), scenePrior = scene.onBeforeRender;
  scene.onBeforeRender = function (...a) { for (const K of Object.values(kinds)) { K.drawnTriangles = 0; K.drawnCalls = 0; K.drawnLines = 0; K.drawnPoints = 0; } for (const p of Object.values(paths)) { p.drawnTriangles = 0; p.drawnCalls = 0; } for (const T of Object.values(types)) { T.drawnTriangles = 0; T.drawnCalls = 0; } return scenePrior.apply(this, a); };
  const before = x.frameStats.frames;
  x.requestRender();
  for (let i = 0; i < 30 && x.frameStats.frames === before; i++) await new Promise((res) => requestAnimationFrame(res));
  if (sceneOwn) Object.defineProperty(scene, "onBeforeRender", sceneOwn); else delete scene.onBeforeRender;
  for (const undo of restore) undo();
  const info = r ? { render: { ...r.info.render }, memory: { ...r.info.memory }, programs: r.info.programs?.length ?? 0, pixelRatio: r.getPixelRatio() } : null;
  const drawn = Object.values(kinds).reduce((n, K) => n + K.drawnTriangles, 0);
  const out = {
    pose: x.rig.state(), frame: { triangles: x.frameStats.triangles, calls: x.frameStats.calls, pixelRatio: x.frameStats.pixelRatio, verticesInView: x.frameStats.verticesInView },
    info, drawnTrianglesCounted: drawn, kinds, proposalTypes: types,
    dom: { labels: document.querySelectorAll("#labels *").length, pins: document.querySelectorAll("#labels .pin, #labels [class*=pin]").length, nodes: document.querySelectorAll("*").length },
    textures: [...seenTex.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 60),
    geometryBytes: Object.values(kinds).reduce((n, K) => n + K.geometryBytes, 0), textureBytes: [...seenTex.values()].reduce((n, t) => n + t.bytes, 0),
  };
  if (tree) out.paths = Object.fromEntries(Object.entries(paths).sort((a, b) => b[1].triangles - a[1].triangles));
  return out;
}

/** Runs in the page: time `n` renders of the scene as it stands, each waited for with a one-pixel read (the GPU's own time). */
function timeTheGpu(n) {
  const r = window.__renderer, scene = window.exit12n.scene, cam = window.__camera, gl = r.getContext(), px = new Uint8Array(4), ms = [];
  for (let i = 0; i < n + 3; i++) {
    const t0 = performance.now();
    r.render(scene, cam);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (i >= 3) ms.push(performance.now() - t0);
  }
  window.exit12n.requestRender();
  return ms;
}

const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((s.length - 1) * q + 0.5))] : null; };
const stats = (list) => ({ n: list.length, p50: round(quantile(list, 0.5)), p95: round(quantile(list, 0.95)), max: round(Math.max(...list)), mean: round(list.reduce((a, b) => a + b, 0) / (list.length || 1)) });
const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const MB = (bytes) => round(bytes / 1048576, 2);

async function main() {
  const url = new URL(opt("--url", "http://127.0.0.1:5640/"));
  const profileName = opt("--profile", "phone"), profile = PROFILES[profileName];
  if (!profile) throw new Error(`no profile ${profileName}`);
  const throttle = Number(opt("--throttle", profile.throttle)), admin = opt("--admin", "boss@example.org"), expect = Number(opt("--expect-proposals", "0"));
  const out = opt("--out", null), shots = opt("--shots", null), gl = opt("--gl", "metal");
  const launchArgs = gl === "metal" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"];
  console.error(`[weigh ${new Date().toISOString()}] ${profileName} ${profile.width}x${profile.height}@${profile.dpr} cpu/${throttle} gl ${gl} load ${loadavg().map((v) => v.toFixed(1)).join(" ")}`);
  const browser = await chromium.launch({ headless: true, args: [...launchArgs, "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
  const failures = [], errors = [];
  const result = { url: url.href, profile: { name: profileName, ...profile, throttle }, gl, startedAt: new Date().toISOString(), loadAtStart: loadavg(), views: {} };
  try {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, deviceScaleFactor: profile.dpr, isMobile: profile.mobile, hasTouch: profile.mobile });
    await context.addInitScript(trackTheGpu, BPP);
    // The strip under the bar offers a proposal in view, drawn at random, and rings it on the map: every such offer is
    // put on the page's own "not again this session" list up front, so two runs of one build draw the same pictures.
    let offers = [];
    try {
      const build = await (await fetch(new URL("build.json", url))).json().catch(() => ({}));
      const api = String(build.api ?? new URL("api", url).href).replace(/\/$/, "");
      offers = (await (await fetch(`${api}/submissions`)).json()).map((sub) => `vote:${sub.id}`);
    } catch (e) { console.error(`[weigh] the proposals could not be read to put their offers away: ${e.message}`); }
    await context.addInitScript((ids) => { try { sessionStorage.setItem("exit12n-closed-suggestions", JSON.stringify(ids)); } catch { /* storage off */ } }, offers);
    result.offersPutAway = offers.length;
    const READY = () => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.scene;
    // sign in as the admin on a page of its own, so the measured load is one load
    if (admin) {
      const first = await context.newPage();
      const signIn = new URL(url); signIn.searchParams.set("fakeEmail", admin); signIn.searchParams.set("fakeSub", "weigh-the-scene"); signIn.searchParams.set("tip", "0");
      await first.goto(signIn.href, { waitUntil: "load", timeout: 120_000 });
      await first.waitForFunction(() => !!localStorage.getItem("exit12n.session"), null, { timeout: 120_000 });
      await first.waitForLoadState("load").catch(() => {});
      await first.waitForFunction(READY, null, { timeout: 240_000 });
      await first.waitForFunction(() => window.exit12n.state.me?.admin === true, null, { timeout: 60_000 }).catch(() => failures.push("the admin is not signed in"));
      await first.close();
    }
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_CONNECTION_RESET/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    let bytes = 0; const files = {};
    cdp.on("Network.responseReceived", (e) => { files[e.requestId] = { url: e.response.url.replace(url.origin, ""), bytes: 0 }; });
    cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; if (files[e.requestId]) files[e.requestId].bytes = e.encodedDataLength; });
    if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    const open = new URL(url); open.searchParams.set("tip", "0");
    await page.goto(open.href, { waitUntil: "commit", timeout: 120_000 });
    await page.waitForFunction(() => window.__marks?.shown && window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
    await page.evaluate(settle);
    const heapAt = async (label) => {
      await cdp.send("HeapProfiler.collectGarbage"); await cdp.send("HeapProfiler.collectGarbage");
      const h = await cdp.send("Runtime.getHeapUsage");
      const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
      return { label, usedMB: MB(h.usedSize), totalMB: MB(h.totalSize), arrayBuffersMB: MB(h.backingStorageSize ?? 0), embedderMB: MB(h.embedderHeapUsedSize ?? 0), nodes: m.Nodes, listeners: m.JSEventListeners, documents: m.Documents };
    };
    await cdp.send("Performance.enable");
    result.load = { marks: await page.evaluate(() => window.__marks), bytes, files: Object.values(files).filter((f) => f.bytes > 20_000).sort((a, b) => b.bytes - a.bytes).map((f) => `${f.url} ${f.bytes}`) };
    result.heap = [await heapAt("after load")];
    result.me = await page.evaluate(() => ({ admin: window.exit12n.state.me?.admin === true, signedIn: !!window.exit12n.state.me?.signedIn, submissions: window.exit12n.state.submissions.length, storeKind: window.exit12n.state.storeKind, keys: Object.keys(window.exit12n) }));
    if (admin && !result.me.admin) failures.push("the measured page is not the admin's");
    // the first view as the page opens on it, before the camera has moved and before the admin shows everything
    let drawingMax = 0;
    const gpuNow = async () => { const g = await page.evaluate(readTheGpu); const drawing = g.contexts.reduce((n, c) => n + (c.lost ? 0 : c.drawingBuffer.bytes), 0); drawingMax = Math.max(drawingMax, drawing); return { ...g, drawing }; };
    result.views["first-as-opened"] = await page.evaluate(weigh, false);
    result.gpuAsOpened = await gpuNow();
    if (admin) {
      await page.evaluate(() => window.exit12n.app.setShowAll(true));
      await page.waitForTimeout(300);
      await page.evaluate(settle);
    }
    result.shown = await page.evaluate(() => {
      const x = window.exit12n, rows = x.tools?.eligibleRows?.() ?? null;
      return { showAll: x.state.showAll, submissions: x.state.submissions.length, removals: x.state.submissions.filter((s) => s.existing || s.kind === "remove").length, eligibleRows: rows ? rows.length : null, topMap: x.state.topMap ? Object.keys(x.state.topMap) : null };
    });
    if (expect && result.shown.submissions !== expect) failures.push(`${result.shown.submissions} proposals loaded, not ${expect}`);
    const firstPose = await page.evaluate(() => { const s = window.exit12n.rig.pose; return { x: s.x, y: s.y, headingDeg: s.headingDeg, distance: s.distance }; });
    result.views.first = await page.evaluate(weigh, has("--tree"));
    const hide = "body > *:not(#scene) { visibility: hidden !important } #scene { visibility: visible !important }";
    const shoot = async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      const style = await page.addStyleTag({ content: hide });
      await page.evaluate(settle);
      await page.screenshot({ path: join(shots, `${name}-${profile.width}.png`) });
      await style.evaluate((n) => n.remove());
    };
    const timeView = async (name) => {
      const ms = await page.evaluate(timeTheGpu, 40);
      result.views[name].gpuMs = stats(ms);
    };
    await timeView("first"); await shoot("first");
    for (const v of VIEWS) {
      const pose = v.pose ?? firstPose;
      await page.evaluate((p) => { window.exit12n.rig.goTo(p, false); window.exit12n.requestRender(); }, pose);
      await page.evaluate(settle);
      await page.waitForTimeout(400);
      await page.evaluate(settle);
      result.views[v.name] = await page.evaluate(weigh, false);
      result.views[v.name].gpuBytes = (await gpuNow()).total;
      await timeView(v.name); await shoot(v.name);
      if (!(result.views[v.name].frame.triangles > 0)) failures.push(`the ${v.name} view draws nothing`);
    }
    // the camera path, driven as the app drives it: flights between the views, then (on a phone) a touch pan, pinch and turn
    if (!has("--no-path")) {
      await page.evaluate(() => {
        const x = window.exit12n, P = (window.__path = { raf: [], cpu: [], frames: x.frameStats.frames, on: true });
        let last = 0, lastFrames = x.frameStats.frames;
        const tick = (t) => {
          if (!P.on) return;
          const f = x.frameStats.frames;
          if (f !== lastFrames && last) { P.raf.push(t - last); P.cpu.push(x.frameStats.cpuMs); }
          lastFrames = f; last = t;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const legs = [VIEWS[1].pose, { ...VIEWS[1].pose, headingDeg: 150, distance: 260 }, VIEWS[2].pose, { ...VIEWS[2].pose, headingDeg: 250, distance: 90 }, VIEWS[3].pose, VIEWS[0].pose, firstPose];
      for (const pose of legs) {
        await page.evaluate((p) => { window.exit12n.rig.goTo(p, true); window.exit12n.requestRender(); }, pose);
        await page.waitForFunction(() => !window.exit12n.state.moving, null, { timeout: 30_000, polling: 100 }).catch(() => {});
        await page.waitForTimeout(250);
      }
      const flights = await page.evaluate(() => { const P = window.__path; const o = { raf: P.raf.slice(), cpu: P.cpu.slice() }; P.raf.length = 0; P.cpu.length = 0; return o; });
      result.path = { flights: { frameMs: stats(flights.raf), cpuMs: stats(flights.cpu) } };
      if (profile.mobile) {
        const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
        const w = profile.width, h = profile.height, x = w * 0.53, y = h * 0.6;
        const start = await page.evaluate(() => window.exit12n.rig.state());
        await touch("touchStart", [[x, y]]); for (let j = 0; j < 35; j++) { await touch("touchMove", [[x + Math.sin(j / 34 * Math.PI) * 80, y + j * 0.6]]); await page.waitForTimeout(25); } await touch("touchEnd", []);
        await page.waitForTimeout(300);
        await touch("touchStart", [[x - 55, y], [x + 55, y]]); for (let j = 0; j < 70; j++) { const a = j / 69 * 0.6, d = 55 + Math.sin(j / 69 * Math.PI) * 45; await touch("touchMove", [[x - Math.cos(a) * d, y - Math.sin(a) * d], [x + Math.cos(a) * d, y + Math.sin(a) * d]]); await page.waitForTimeout(25); } await touch("touchEnd", []);
        await page.waitForTimeout(300);
        const end = await page.evaluate(() => window.exit12n.rig.state());
        const touched = await page.evaluate(() => { const P = window.__path; return { raf: P.raf.slice(), cpu: P.cpu.slice() }; });
        result.path.touch = { frameMs: stats(touched.raf), cpuMs: stats(touched.cpu), moved: JSON.stringify(start) !== JSON.stringify(end), start, end };
        if (!result.path.touch.moved) failures.push("the touch gestures did not move the camera");
      }
      await page.evaluate(() => { window.__path.on = false; });
    }
    // a scripted session: fly, select, open and close panes, over and over; growth after it is a leak
    const sessionS = Number(opt("--session", "0"));
    if (sessionS > 0) {
      const t0 = Date.now(); let rounds = 0;
      const ids = await page.evaluate(() => window.exit12n.state.submissions.map((s) => s.id));
      result.gpuBeforeSession = (await page.evaluate(readTheGpu)).total;
      while (Date.now() - t0 < sessionS * 1000) {
        const id = ids[rounds % ids.length];
        await page.evaluate((id) => window.exit12n.tools?.select?.(id), id).catch(() => {});
        await page.waitForTimeout(250);
        const pose = [VIEWS[1].pose, VIEWS[2].pose, VIEWS[3].pose, VIEWS[0].pose, firstPose][rounds % 5];
        await page.evaluate((p) => { window.exit12n.rig.goTo(p, true); window.exit12n.requestRender(); }, pose);
        await page.waitForFunction(() => !window.exit12n.state.moving, null, { timeout: 30_000, polling: 100 }).catch(() => {});
        await page.evaluate(() => { document.getElementById("bar-account-button")?.click(); });
        await page.waitForTimeout(200);
        await page.evaluate(() => { document.querySelector("#rail .pane-close, #rail [data-close], #panel-close")?.click(); window.exit12n.tools?.select?.(null); });
        if (rounds % 3 === 0) await page.evaluate(() => { const b = document.getElementById("layers-button"); b?.click(); b?.click(); });
        if (rounds % 5 === 0) await page.evaluate(() => { const a = window.exit12n.app; a.setShowAll(false); a.setShowAll(true); });
        rounds++;
        if (rounds % 20 === 0) result.heap.push(await heapAt(`session ${Math.round((Date.now() - t0) / 1000)} s`));
      }
      await page.evaluate((p) => { window.exit12n.rig.goTo(p, false); window.exit12n.requestRender(); }, firstPose);
      await page.evaluate(settle);
      result.heap.push(await heapAt(`after a ${sessionS} s session (${rounds} rounds)`));
      result.session = { seconds: sessionS, rounds, gpuAfter: (await page.evaluate(readTheGpu)).total };
    } else result.heap.push(await heapAt("after the views and the path"));
    await page.evaluate(settle);
    result.gpu = await gpuNow();
    result.gpu.drawingMax = drawingMax;
    // the processes, as the system sees them (resident memory)
    try {
      const b = await browser.newBrowserCDPSession(), procs = (await b.send("SystemInfo.getProcessInfo")).processInfo;
      result.processes = procs.map((p) => { let rss = null; try { rss = Number(execFileSync("ps", ["-o", "rss=", "-p", String(p.id)]).toString().trim()) * 1024; } catch { /* gone */ } return { type: p.type, rssMB: rss ? MB(rss) : null }; });
    } catch (e) { result.processes = `not read: ${e.message}`; }
    result.renderer = await page.evaluate(() => { const g = window.__renderer.getContext(), e = g.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); });
    await context.close();
  } finally { await browser.close(); }
  result.errors = errors;
  if (errors.length) failures.push(`${errors.length} console or page error(s): ${errors[0]}`);
  if (result.gpu?.errors?.length) failures.push(`the GPU tracker failed: ${result.gpu.errors[0]}`);
  // the headline numbers
  const g = result.gpu, drawing = g ? g.drawingMax : 0;
  const peak = g ? g.peak + drawing : 0;
  const v = result.views;
  result.headline = g && {
    gpu_mb: MB(peak), gpu_now_mb: MB(g.total + drawing), buffers_mb: MB(g.contexts.reduce((n, c) => n + c.bufferBytes, 0)), textures_mb: MB(g.contexts.reduce((n, c) => n + c.textureBytes, 0)),
    renderbuffers_mb: MB(g.contexts.reduce((n, c) => n + c.renderbufferBytes, 0)), drawing_buffer_mb: MB(drawing),
    gpu_as_opened_mb: result.gpuAsOpened ? MB(result.gpuAsOpened.total + result.gpuAsOpened.drawing) : null,
    scene_geometry_mb: MB(v.first.geometryBytes), scene_textures_mb: MB(v.first.textureBytes),
    triangles_first_as_opened: v["first-as-opened"].frame.triangles, calls_first_as_opened: v["first-as-opened"].frame.calls,
    triangles_first: v.first.frame.triangles, triangles_board: v.board?.frame.triangles, triangles_dense: v.dense?.frame.triangles, triangles_trees: v.trees?.frame.triangles, triangles_avenue: v.avenue?.frame.triangles, triangles_first_full: v["first-full"]?.frame.triangles,
    calls_first: v.first.frame.calls, calls_board: v.board?.frame.calls, calls_dense: v.dense?.frame.calls, calls_trees: v.trees?.frame.calls, calls_avenue: v.avenue?.frame.calls,
    triangles_loaded: Object.values(v.first.kinds).reduce((n, K) => n + K.triangles, 0),
    gpu_ms_p50_worst_view: Math.max(...Object.values(v).map((x) => x.gpuMs?.p50 ?? 0)), gpu_ms_p95_worst_view: Math.max(...Object.values(v).map((x) => x.gpuMs?.p95 ?? 0)),
    path_frame_ms_p50: result.path?.flights.frameMs.p50 ?? null, path_frame_ms_p95: result.path?.flights.frameMs.p95 ?? null, path_cpu_ms_p50: result.path?.flights.cpuMs.p50 ?? null, path_cpu_ms_p95: result.path?.flights.cpuMs.p95 ?? null,
    touch_frame_ms_p95: result.path?.touch?.frameMs.p95 ?? null, touch_cpu_ms_p95: result.path?.touch?.cpuMs.p95 ?? null,
    heap_mb: result.heap.at(-1).usedMB, array_buffers_mb: result.heap.at(-1).arrayBuffersMB, heap_after_load_mb: result.heap[0].usedMB, array_buffers_after_load_mb: result.heap[0].arrayBuffersMB,
    load_bytes: result.load.bytes, shown_ms: round(result.load.marks.shown, 0), first_frame_ms: round(result.load.marks.first, 0),
  };
  result.loadAtEnd = loadavg(); result.failures = failures;
  // budgets: a file of { name: most } over the headline numbers
  const budgetFile = opt("--budget", null);
  if (budgetFile && result.headline) {
    const budget = BUDGETS[budgetFile] ?? JSON.parse(readFileSync(budgetFile, "utf8"));
    for (const [name, most] of Object.entries(budget.most ?? budget)) {
      const value = result.headline[name];
      if (typeof most === "number" && typeof value === "number" && value > most) failures.push(`${name} is ${value}, over its budget of ${most}`);
    }
  }
  if (out) writeFileSync(out, JSON.stringify(result, null, 1));
  if (failures.length || !result.headline) { for (const f of failures) console.error(`FAIL ${f}`); process.exit(1); }
  for (const [k, value] of Object.entries(result.headline)) if (k !== "gpu_mb") console.log(`${k}: ${value}`);
  console.log(`gpu_mb: ${result.headline.gpu_mb}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main().catch((e) => { console.error(`FAIL ${e?.stack ?? e}`); process.exit(1); });
