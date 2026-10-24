// The streets as a city builder draws them: step 15's vector surfaces draped on the ground
// (roadbed, sidewalks and medians on a 15 cm curb, footways, lawns, the river, OSM's courts,
// pitches, playgrounds and plazas) and the markings over the roadbed (lane lines, the double
// yellow, zebras, stop bars, a darker wear band along each lane, the tennis courts' lines),
// one mesh per 200 m tile so three.js culls the tiles out of view. Asphalt, concrete with
// 1.5 m joints on Manhattan's grid, grass, park paths in a warm gravel, tennis courts in a
// court blue, basketball courts a warm red, pitches a fresh green, playgrounds a rubber tan,
// plazas a pale concrete and calm water, the ortho a 15 % detail over them, lit and shaded by study area like the terrain; the markings smooth
// their own edges and fade as they narrow under a pixel. They load after the ground has
// shown; without step 15's surfaces-ground.json the terrain shows its own grass and litter.
import { BufferAttribute, BufferGeometry, Group, type IUniform, Mesh, ShaderMaterial, UniformsLib, UniformsUtils, Vector3 } from "three";
import { SCAN_DATA_URL, fetchBinary, fetchOptionalJson, surfaceMeshSchema, type SurfaceMesh } from "./15-read-the-data-files";
import { GROUND_SHADING, rawColor, type SurfaceUniforms } from "./40-drape-the-ortho";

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

const VERT = /* glsl */ `
attribute float aCode;
varying float vCode; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  vCode = aCode;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec3 transformedNormal = normalMatrix * normal;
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

/** The courts' colours (sRGB hex, written raw): step 40's "Tennis court" and "Basketball court" presets use the same. */
export const COURT_COLOURS = { tennis: "#3b7fb8", basketball: "#b8643c" } as const;
const glsl = (hex: string) => { const c = rawColor(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

// classes (15-scan-the-structures/70-lay-the-streets.py): 0 roadbed, 1 median, 2 sidewalk, 3 footway, 4 lawn, 5 water, 6 curb,
// 7 tennis, 8 basketball, 9 pitch, 10 playground, 11 plaza
const GROUND_FRAG = /* glsl */ `
uniform vec3 uSun; uniform float uShade;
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
void main() {
  vec2 p = localOf(vWorld);
  vec2 d = tierDistances(p);
  float cover = boardCover(d);
  if (cover <= 0.0) discard;
  int k = int(vCode + 0.5);
  vec3 ortho = orthoAt(p);
  vec3 col;
  // the concrete a touch warmer than the texture's grey; the play surfaces take its grain under their paint
  vec3 concrete = texture2D(uTexConcrete, p / 3.0).rgb * vec3(1.04, 1.0, 0.94);
  float grain = dot(texture2D(uTexConcrete, p / 2.0).rgb, vec3(0.333)) / 0.62;
  if (k == 0) col = texture2D(uTexAsphalt, p / 6.0).rgb * 0.88;
  else if (k == 1 || k == 4) col = grassAt(p);
  else if (k == 2) col = concrete * (1.0 - 0.3 * joints(p));
  else if (k == 3) col = mix(texture2D(uTexConcrete, p / 2.0).rgb, vec3(0.78, 0.68, 0.52), 0.6);
  else if (k == 5) col = mix(ortho, vec3(0.22, 0.30, 0.34), 0.5);
  else if (k == 7) col = ${glsl(COURT_COLOURS.tennis)} * mix(0.94, 1.04, grain);
  else if (k == 8) col = ${glsl(COURT_COLOURS.basketball)} * mix(0.94, 1.04, grain);
  // pitches: a fresh mown green in 5 m stripes along the grid
  else if (k == 9) col = grassAt(p) * vec3(0.92, 1.12, 0.86) * (1.0 + 0.05 * sign(sin(dot(p, AVENUE) * 0.628)));
  else if (k == 10) col = vec3(0.80, 0.65, 0.50) * mix(0.92, 1.05, grain);
  else if (k == 11) col = texture2D(uTexConcrete, p / 3.0).rgb * vec3(1.14, 1.12, 1.07);
  else col = texture2D(uTexConcrete, p / 1.5).rgb * vec3(1.16, 1.12, 1.06);
  if (k != 5) col *= detailOf(ortho);
  float light = k == 5 ? 1.0 : 1.0 - uShade + uShade * max(0.0, dot(normalize(vNormalW), normalize(uSun)));
  col *= light * mix(1.0, getShadowMask(), 0.5);
  col = applyOverlay(col, vWorld);
  col = applyStudyAreas(col, vWorld, d);
  gl_FragColor = vec4(col, cover);
}`;

// markings: code = class · 2 + side (0 white, 1 yellow, 2 wear); side runs 0 to 1 across the strip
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
  vec3 col = k < 0.5 ? vec3(0.92) : k < 1.5 ? vec3(0.93, 0.72, 0.16) : vec3(0.06);
  a *= (k < 1.5 ? 0.92 : 0.07) * cover;
  if (a <= 0.003) discard;
  col = applyStudyAreas(col, vWorld, d);
  gl_FragColor = vec4(col, a);
}`;

function streetMaterial(shared: SurfaceUniforms, lines: boolean): ShaderMaterial {
  const uniforms = UniformsUtils.merge([UniformsLib.lights]) as Record<string, IUniform>;
  Object.assign(uniforms, shared, { uSun: { value: new Vector3(-0.45, 0.8, -0.35) }, uShade: { value: 0.35 } });
  const mat = new ShaderMaterial({
    uniforms, vertexShader: lines ? LINES_VERT : VERT, fragmentShader: lines ? LINES_FRAG : GROUND_FRAG, lights: !lines,
    transparent: lines, depthWrite: !lines, alphaToCoverage: !lines,
    // the surfaces stand a few centimetres over the terrain; the offset settles what the centimetres cannot far off
    polygonOffset: true, polygonOffsetFactor: lines ? -3 : -1, polygonOffsetUnits: lines ? -6 : -2,
  });
  return mat;
}

async function loadMeshes(file: string, shared: SurfaceUniforms, lines: boolean): Promise<Group | null> {
  const meta = await fetchOptionalJson(SCAN_DATA_URL + file, surfaceMeshSchema);
  if (!meta) return null;
  const [v, i] = await Promise.all([fetchBinary(SCAN_DATA_URL + meta.vertexFile), fetchBinary(SCAN_DATA_URL + meta.indexFile)]);
  const vertices = new Int16Array(v), indices = new Uint16Array(i);
  if (vertices.length !== 4 * meta.vertexCount) throw new Error(`${meta.vertexFile}: ${vertices.length / 4} vertices, ${file} says ${meta.vertexCount}`);
  const mat = streetMaterial(shared, lines);
  const group = new Group();
  group.name = lines ? "markings" : "surfaces";
  for (const tile of meta.tiles) {
    const { position, code, index } = decodeTile(tile, vertices, indices);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(position, 3));
    geo.setAttribute("aCode", new BufferAttribute(code, 1));
    geo.setIndex(new BufferAttribute(index, 1));
    if (!lines) geo.computeVertexNormals(); // the markings are unlit
    geo.computeBoundingSphere();
    const mesh = new Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = !lines;
    mesh.renderOrder = lines ? 2 : 1;
    group.add(mesh);
  }
  return group;
}

export interface Streets { group: Group; triangles: number }

/** Load the streets' surfaces and markings (null when step 15 has not laid them). */
export async function layTheStreets(shared: SurfaceUniforms): Promise<Streets | null> {
  const [ground, lines] = await Promise.all([loadMeshes("surfaces-ground.json", shared, false), loadMeshes("surfaces-lines.json", shared, true)]);
  if (!ground) return null;
  const group = new Group();
  group.name = "streets";
  group.add(ground);
  if (lines) group.add(lines);
  let triangles = 0;
  group.traverse((o) => { const m = o as Mesh; if (m.isMesh) triangles += (m.geometry.index?.count ?? 0) / 3; });
  return { group, triangles };
}
