// The streets as a city builder draws them: step 15's vector surfaces draped on the ground
// (roadbed, sidewalks and medians on a 15 cm curb, footways, lawns, the river, OSM's courts,
// pitches, playgrounds and plazas) and the markings over the roadbed (lane lines, the double
// yellow, zebras, stop bars, a darker wear band along each lane, the tennis courts' lines) with
// the railways among them (Amtrak's track in the open cut and on its viaduct as a grey ballast
// bed, two steel rails at standard gauge and ties every 60 cm; its tunnel's course not drawn),
// one mesh per 200 m tile so three.js culls the tiles out of view. Each surface takes its
// colour from the palette (38-choose-the-palette) with its texture as grain: warm mid-grey
// asphalt, pale concrete with subtle 1.5 m joints on Manhattan's grid, lighter curbs, muted
// lawns, park paths in a warm gravel, the courts' blue and warm red, pitches a little greener,
// soft play surfaces, pale plazas and a pale blue-grey river with a faint sheen toward the
// horizon, the ortho a 15 % detail over them, lit and shaded by study area like the terrain; the markings smooth
// their own edges and fade as they narrow under a pixel. They load after the ground has
// shown; without step 15's surfaces-ground.json the terrain shows its own grass and litter.
import { BufferAttribute, BufferGeometry, Group, InterleavedBuffer, InterleavedBufferAttribute, type IUniform, Matrix4, Mesh, ShaderMaterial, UniformsLib, UniformsUtils } from "three";
import { SCAN_DATA_URL, fetchBinary, fetchOptionalJson, surfaceMeshSchema, type SurfaceMesh } from "./15-read-the-data-files";
import { sinkTheGroundUnder } from "./30-shape-the-terrain";
import { glslColour as glsl, palette } from "./38-choose-the-palette";
import { GROUND_SHADING, type SurfaceUniforms } from "./40-drape-the-ortho";
import { tilingDefines } from "./41-hide-the-tiling";

/** One tile's geometry from the delta-coded buffers: positions in the world frame (x east, y up, z south), the
 *  class (or the markings' class · 2 + side) per vertex, uint16 indices. */
export function decodeTile(tile: SurfaceMesh["tiles"][number], vertices: Int16Array, indices: Uint16Array): { position: Float32Array; code: Float32Array; index: Uint16Array } {
  const n = tile.vertexCount, [ox, oy, oz] = tile.origin;
  const position = new Float32Array(3 * n), code = new Float32Array(n);
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i++) {
    const o = 4 * (tile.vertexOffset + i);
    // each of x, y, z is the difference from the vertex before, wrapping in 16 bits
    x = ((x + vertices[o]!) << 16) >> 16; y = ((y + vertices[o + 1]!) << 16) >> 16; z = ((z + vertices[o + 2]!) << 16) >> 16;
    position[3 * i] = ox + x / 100; position[3 * i + 1] = oz + z / 100; position[3 * i + 2] = -(oy + y / 100);
    code[i] = vertices[o + 3]!;
  }
  const index = new Uint16Array(tile.indexCount);
  let a = 0;
  for (let t = 0; t < tile.indexCount; t += 3) {
    const k = tile.indexOffset + t;
    a = (a + indices[k]!) & 0xffff;
    index[t] = a; index[t + 1] = (a + indices[k + 1]!) & 0xffff; index[t + 2] = (a + indices[k + 2]!) & 0xffff;
  }
  return { position, code, index };
}

/** A tile's vertices moved up by what the exaggeration (19) moved the ground under each (`lift` at a local point), in place:
 *  each vertex's centimetres about the tile's origin, written back as the 16-bit steps from the one before. */
export function liftTheTile(tile: SurfaceMesh["tiles"][number], vertices: Int16Array, lift: (x: number, y: number) => number): void {
  const [ox, oy] = tile.origin;
  let x = 0, y = 0, z = 0, written = 0;
  for (let i = 0; i < tile.vertexCount; i++) {
    const o = 4 * (tile.vertexOffset + i);
    x = ((x + vertices[o]!) << 16) >> 16; y = ((y + vertices[o + 1]!) << 16) >> 16; z = ((z + vertices[o + 2]!) << 16) >> 16;
    const lifted = Math.max(-32768, Math.min(32767, z + Math.round(100 * lift(ox + x / 100, oy + y / 100))));
    vertices[o + 2] = ((lifted - written) << 16) >> 16;
    written = lifted;
  }
}

/** A unit normal (y up) as two numbers in −1..1, octahedrally (every direction, a face turned down too): the shader's
 *  octDecode undoes it. */
export function octEncode(x: number, y: number, z: number): [number, number] {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let ex = x / l, ez = z / l;
  if (y < 0) { const ox = ex; ex = (1 - Math.abs(ez)) * (ox >= 0 ? 1 : -1); ez = (1 - Math.abs(ox)) * (ez >= 0 ? 1 : -1); }
  return [ex, ez];
}

/** A tile as the GPU holds it: the file's own 16 bits, not floats. Per vertex an int16 x, up and south in centimetres
 *  about the tile's origin (`matrix`, the mesh's own, scales and places them: world = origin + v / 100) and the class;
 *  the lit surfaces carry the unit normal too, octahedrally in two numbers (`octEncode`).
 *  That is 12 bytes a surface vertex and 8 a marking's where a float position, a float class and a float normal took
 *  28 and 16 (13 MB of the 30 the streets held on a phone's GPU, and as much again in the page). `world` is the tile
 *  in world floats, for lowering the terrain under it; nothing keeps it afterwards. */
export function streetGeometry(tile: SurfaceMesh["tiles"][number], vertices: Int16Array, indices: Uint16Array, lines: boolean): { geometry: BufferGeometry; matrix: number[]; world: ReturnType<typeof decodeTile> } {
  const world = decodeTile(tile, vertices, indices);
  const n = tile.vertexCount, stride = lines ? 4 : 6, packed = new Int16Array(stride * n);
  let normal: ArrayLike<number> | null = null;
  if (!lines) {
    // the same normals as before (three's, area-weighted, from the world floats), kept as two 16-bit numbers
    const lit = new BufferGeometry();
    lit.setAttribute("position", new BufferAttribute(world.position, 3));
    lit.setIndex(new BufferAttribute(world.index, 1));
    lit.computeVertexNormals();
    normal = lit.getAttribute("normal").array;
  }
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i++) {
    const o = 4 * (tile.vertexOffset + i), p = stride * i;
    x = ((x + vertices[o]!) << 16) >> 16; y = ((y + vertices[o + 1]!) << 16) >> 16; z = ((z + vertices[o + 2]!) << 16) >> 16;
    packed[p] = x; packed[p + 1] = z; packed[p + 2] = Math.min(32767, -y); packed[p + 3] = vertices[o + 3]!;
    if (normal) { const [ex, ez] = octEncode(normal[3 * i]!, normal[3 * i + 1]!, normal[3 * i + 2]!); packed[p + 4] = Math.round(ex * 32767); packed[p + 5] = Math.round(ez * 32767); }
  }
  const buffer = new InterleavedBuffer(packed, stride), geometry = new BufferGeometry();
  geometry.setAttribute("position", new InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute("aCode", new InterleavedBufferAttribute(buffer, 1, 3));
  if (!lines) geometry.setAttribute("aNormalXZ", new InterleavedBufferAttribute(buffer, 2, 4, true));
  geometry.setIndex(new BufferAttribute(world.index, 1));
  geometry.computeBoundingSphere();
  const [ox, oy, oz] = tile.origin;
  return { geometry, matrix: new Matrix4().makeScale(0.01, 0.01, 0.01).setPosition(ox, oz, -oy).toArray(), world };
}

/** Whether the terrain is lowered under a surface class where it stands over it (30-shape-the-terrain's
 *  sinkTheGroundUnder; Brook, 2026-11-20: ground showing through the road at a berm): every class but the river (5: flat,
 *  and its shore is the terrain's to draw) and the curbs' faces (6: upright). */
export function sinksTheGround(code: number): boolean {
  const k = Math.round(code);
  return k !== 5 && k !== 6;
}

/** The draw order: the surfaces, then the markings over them (the ground's names, 62-letter-the-ground, come after). */
export const STREETS_ORDER = { surfaces: 1, markings: 2 } as const;

// the position is in the tile's centimetres (its mesh's matrix makes them world metres); the normal comes octahedrally in two numbers (octEncode), a face turned down kept down
const VERT = /* glsl */ `
attribute float aCode; attribute vec2 aNormalXZ;
varying float vCode; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  vCode = aCode;
  // octahedral (44's octEncode): every direction, a face turned down too
  vec3 unitNormal = vec3(aNormalXZ.x, 1.0 - abs(aNormalXZ.x) - abs(aNormalXZ.y), aNormalXZ.y);
  if (unitNormal.y < 0.0) unitNormal.xz = (1.0 - abs(unitNormal.zx)) * vec2(unitNormal.x >= 0.0 ? 1.0 : -1.0, unitNormal.z >= 0.0 ? 1.0 : -1.0);
  unitNormal = normalize(unitNormal);
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(mat3(modelMatrix) * unitNormal);
  vec3 transformedNormal = normalize(normalMatrix * unitNormal);
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;

// the markings are unlit and take no shadow: no shadow-map chunk (its uniforms come only with the lights)
const LINES_VERT = /* glsl */ `
attribute float aCode;
varying float vCode; varying vec3 vWorld;
void main() {
  vCode = aCode;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}`;

const G = palette.ground;
/** A tiling texture's mean brightness (measured from the 512 px files; both are grey, so it is each channel's mean
 *  too, and the hex tiling blends about it): a surface is its palette colour times the texture over its mean, `grain`
 *  of the way. */
const MEAN = { asphalt: 0.471, concrete: 0.723 } as const;

// classes (15-scan-the-structures/70-lay-the-streets.py): 0 roadbed, 1 median, 2 sidewalk, 3 footway, 4 lawn, 5 water, 6 curb,
// 7 tennis, 8 basketball, 9 pitch, 10 playground, 11 plaza
const GROUND_FRAG = /* glsl */ `
varying float vCode; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${GROUND_SHADING}
// the sidewalks' expansion joints, every 1.5 m along and across Manhattan's grid (29° east of north), faded out
// once they are thinner than a pixel
const vec2 AVENUE = vec2(0.4848, 0.8746);
float joints(vec2 p) {
  vec2 q = vec2(dot(p, AVENUE), dot(p, vec2(AVENUE.y, -AVENUE.x))) / 1.5;
  vec2 g = abs(fract(q + 0.5) - 0.5) * 1.5;
  vec2 aa = max(fwidth(q) * 1.5, vec2(1e-4));
  vec2 l = 1.0 - smoothstep(vec2(0.015), vec2(0.015) + aa, g);
  return max(l.x, l.y) * (1.0 - smoothstep(0.03, 0.12, max(aa.x, aa.y)));
}
float grainOf(vec3 tex, float mean, float amount) { return mix(1.0, dot(tex, vec3(0.333)) / mean, amount); }
// the concrete's grain: under the sidewalks, plazas and curbs, and (finer) under the play surfaces' paint; called only
// where it shows, since a hex-tiled sample is up to four fetches
float concreteGrain(vec2 p, vec2 dpdx, vec2 dpdy, float metres, float amount) {
  return grainOf(tiled(uTexConcrete, vec3(${MEAN.concrete}), p, dpdx, dpdy, metres), ${MEAN.concrete}, amount);
}
void main() {
  vec2 p = localOf(vWorld);
  vec2 dpdx = dFdx(p), dpdy = dFdy(p); // before the discard and the branches: the hex tiling's gradients (41)
  float contours = contoursAt(vWorld); // and the contours' (40)
  vec2 d = tierDistances(p);
  float cover = boardCover(d);
  if (cover <= 0.0 || underSolid(vWorld)) discard; // under a placed object's base the streets draw nothing (40's cut)
  int k = int(vCode + 0.5);
  vec3 ortho = orthoAt(p);
  vec3 col;
  if (k == 0) col = ${glsl(G.asphalt)} * grainOf(tiled(uTexAsphalt, vec3(${MEAN.asphalt}), p, dpdx, dpdy, 6.0), ${MEAN.asphalt}, ${G.asphaltGrain});
  else if (k == 1 || k == 4) col = grassAt(p, dpdx, dpdy);
  else if (k == 2) col = ${glsl(G.sidewalk)} * concreteGrain(p, dpdx, dpdy, 3.0, 0.6) * (1.0 - ${G.sidewalkJoints} * joints(p));
  else if (k == 3) col = ${glsl(G.footway)} * concreteGrain(p, dpdx, dpdy, 2.0, 0.35);
  else if (k == 5) {
    // the river: pale blue-grey, a little of the ortho's ripple, a faint sheen of the sky's horizon at a glancing look
    vec3 view = normalize(cameraPosition - vWorld);
    col = ${glsl(G.water)} * mix(1.0, clamp(dot(ortho, vec3(0.333)) / 0.3, 0.6, 1.4), 0.12);
    col = mix(col, ${glsl(G.waterSheen)}, 0.25 * pow(1.0 - clamp(view.y, 0.0, 1.0), 3.0));
  }
  else if (k == 7) col = ${glsl(G.courts.tennis)} * concreteGrain(p, dpdx, dpdy, 2.0, 0.35);
  else if (k == 8) col = ${glsl(G.courts.basketball)} * concreteGrain(p, dpdx, dpdy, 2.0, 0.35);
  // pitches: a mown green in 5 m stripes along the grid
  else if (k == 9) col = grassAt(p, dpdx, dpdy) * (${glsl(G.pitch)} / ${glsl(G.lawn)}) * (1.0 + 0.04 * sign(sin(dot(p, AVENUE) * 0.628)));
  else if (k == 10) col = ${glsl(G.playground)} * concreteGrain(p, dpdx, dpdy, 2.0, 0.35);
  else if (k == 11) col = ${glsl(G.plaza)} * concreteGrain(p, dpdx, dpdy, 3.0, 0.6);
  else col = ${glsl(G.curb)} * concreteGrain(p, dpdx, dpdy, 1.5, 0.5);
  if (k != 5) col *= detailOf(ortho);
  float light = k == 5 ? 1.0 : hillshade(vNormalW);
  col *= light * mix(1.0, getShadowMask(), ${palette.light.groundShadow});
  if (k == 1 || k == 3 || k == 4 || k == 9) col = applyContours(col, contours); // the lawns, footways and pitches carry the terrain's contours; the paved streets stay clean
  col = applyOverlay(col, vWorld);
  col = applyStudyAreas(col, vWorld, d);
  gl_FragColor = vec4(col, cover);
}`;

/** The markings' classes in 70-lay-the-streets.py's order (LINE_CLASSES, surfaces-lines.json's `classes`), each with
 *  its colour and opacity: the road markings, then the railways (the ballast first, so it draws under the steel and
 *  the ties; the tunnel's course not drawn at all: only the rail above ground shows). */
export const LINE_KINDS = [
  { name: "white", colour: G.laneWhite, alpha: 0.92 },
  { name: "yellow", colour: G.laneYellow, alpha: 0.92 },
  { name: "wear", colour: G.wear, alpha: G.wearAlpha },
  { name: "ballast", colour: palette.rail.ballast, alpha: palette.rail.ballastAlpha },
  { name: "steel", colour: palette.rail.steel, alpha: 0.95 },
  { name: "tie", colour: palette.rail.tie, alpha: 0.95 },
  { name: "tunnel", colour: palette.railTunnel.colour, alpha: 0 }, // not drawn (Eric, 11/2: only the rail above ground); the class stays so the codes keep their order
] as const;

/** GLSL picking the colour and opacity of class k (a float) from LINE_KINDS. */
const lineKindGlsl = LINE_KINDS.map(({ colour, alpha }, i) =>
  `${i ? " else " : ""}${i < LINE_KINDS.length - 1 ? `if (k < ${i}.5) ` : ""}{ col = ${glsl(colour)}; alpha = ${alpha.toFixed(3)}; }`).join("");

// markings: code = class · 2 + side (class: LINE_KINDS' index); side runs 0 to 1 across the strip
const LINES_FRAG = /* glsl */ `
varying float vCode; varying vec3 vWorld;
${GROUND_SHADING}
void main() {
  vec2 p = localOf(vWorld);
  vec2 d = tierDistances(p);
  float cover = boardCover(d);
  float k = floor(vCode * 0.5 + 0.001), side = clamp(vCode - 2.0 * k, 0.0, 1.0);
  float px = max(fwidth(side), 1e-4);
  // smooth edges, and a strip narrower than a pixel fades instead of breaking up
  float a = clamp(min(side, 1.0 - side) / px * 2.0, 0.0, 1.0) * clamp(1.0 / px, 0.0, 1.0);
  vec3 col; float alpha;
  ${lineKindGlsl}
  a *= alpha * cover;
  if (a <= 0.003 || underSolid(vWorld)) discard;
  col = applyStudyAreas(col, vWorld, d);
  gl_FragColor = vec4(col, a);
}`;

function streetMaterial(shared: SurfaceUniforms, lines: boolean): ShaderMaterial {
  const uniforms = UniformsUtils.merge([UniformsLib.lights]) as Record<string, IUniform>;
  Object.assign(uniforms, shared);
  const mat = new ShaderMaterial({
    uniforms, vertexShader: lines ? LINES_VERT : VERT, fragmentShader: lines ? LINES_FRAG : GROUND_FRAG, lights: !lines,
    transparent: lines, depthWrite: !lines, alphaToCoverage: !lines, defines: lines ? {} : tilingDefines(),
    // the surfaces stand a few centimetres over the terrain; the offset settles what the centimetres cannot far off
    polygonOffset: true, polygonOffsetFactor: lines ? -3 : -1, polygonOffsetUnits: lines ? -6 : -2,
  });
  return mat;
}

async function loadMeshes(file: string, shared: SurfaceUniforms, lines: boolean, lift?: (x: number, y: number) => number): Promise<Group | null> {
  const meta = await fetchOptionalJson(SCAN_DATA_URL + file, surfaceMeshSchema);
  if (!meta) return null;
  const [v, i] = await Promise.all([fetchBinary(SCAN_DATA_URL + meta.vertexFile), fetchBinary(SCAN_DATA_URL + meta.indexFile)]);
  const vertices = new Int16Array(v), indices = new Uint16Array(i);
  if (vertices.length !== 4 * meta.vertexCount) throw new Error(`${meta.vertexFile}: ${vertices.length / 4} vertices, ${file} says ${meta.vertexCount}`);
  const mat = streetMaterial(shared, lines);
  const group = new Group();
  group.name = lines ? "markings" : "surfaces";
  let done = 0;
  let sunk = 0, sinkMs = 0;
  for (const tile of meta.tiles) {
    if (lift) liftTheTile(tile, vertices, lift);
    const { geometry: geo, matrix, world: { position, code, index } } = streetGeometry(tile, vertices, indices, lines); // the markings are unlit: no normals
    // the terrain's own vertices that stand over this tile's surfaces go just under them (a few thousand in all)
    if (!lines) {
      const t0 = performance.now();
      sunk += sinkTheGroundUnder(position, index, (at) => sinksTheGround(code[index[at]!]!));
      sinkMs += performance.now() - t0;
      if (++done % 4 === 0) await new Promise((r) => setTimeout(r, 0)); // a breath for the page between tiles
    }
    const mesh = new Mesh(geo, mat);
    mesh.matrix.fromArray(matrix); // the tile's centimetres about its origin, as world metres
    mesh.matrixWorldNeedsUpdate = true;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = !lines;
    mesh.renderOrder = lines ? STREETS_ORDER.markings : STREETS_ORDER.surfaces;
    group.add(mesh);
  }
  if (!lines) { group.userData.groundVerticesSunk = sunk; group.userData.groundSinkMs = Math.round(sinkMs); } // for the probes
  return group;
}

export interface Streets { group: Group; triangles: number }

/** Load the streets' surfaces and markings (null when step 15 has not laid them), each vertex moved by `lift` (19). */
export async function layTheStreets(shared: SurfaceUniforms, lift?: (x: number, y: number) => number): Promise<Streets | null> {
  const [ground, lines] = await Promise.all([loadMeshes("surfaces-ground.json", shared, false, lift), loadMeshes("surfaces-lines.json", shared, true, lift)]);
  if (!ground) return null;
  const group = new Group();
  group.name = "streets";
  group.add(ground);
  if (lines) group.add(lines);
  let triangles = 0;
  group.traverse((o) => { const m = o as Mesh; if (m.isMesh) triangles += (m.geometry.index?.count ?? 0) / 3; });
  return { group, triangles };
}
