// Hide the tiling textures' repetition: hex-tiling (Mikkelsen 2022, "Practical Real-Time Hex-Tiling", JCGT 11(3)).
// The plane is cut into a triangle grid whose vertices are hexagon centres; each hexagon samples the texture turned by
// its own random angle and moved by its own random offset, and every point blends the three hexagons around it by its
// barycentric weights, sharpened (power 16, where Mikkelsen's demo uses 7: the transitions are half as wide and the
// fetches fewer, and on these grainy photos the narrower blend does not show; leaning toward the brighter sample as he
// does). The blend is
// variance-preserving about the texture's mean (the caller's constant, the same one its grain-over-mean grading divides
// by), so where hexagons meet the grain keeps its contrast instead of washing to grey.
// The gradients are the caller's, taken before any branch and turned with each hexagon, so textureGrad picks the same
// mip a plain fetch would and no seam shows at a hexagon's edge. Cost: a hexagon whose sharpened weight is under
// HEX_DROP of the whole is not fetched, so 61 % of the ground takes one fetch, 33 % two and 5 % three (1.44 on
// average; 3.07 in 2026-11-12's first version, power 7 with a fetch of the mean and three wherever any blend showed,
// which made the software renderer the checks use time out).
// All four textures are top-down photos with no direction (asphalt, concrete, grass, leaf litter): full turns.
// On a software rasterizer (SwiftShader, llvmpipe: a blocklisted GPU, a VM, the headless checks) the ground tiles
// plainly instead, as before 2026-11-12: there the anisotropic filter on textureGrad costs about four times the
// implicit fetch, which put check 12's frames 15-20 % over main's and made its click time out. `?tiling=hex` or
// `?tiling=plain` overrides the choice.
// The TypeScript below mirrors the GLSL for the tests.

/** Hexagon centres per texture tile along a row: 2 puts a hexagon every half tile, so each shows a fresh crop. */
export const HEX_PER_TILE = 2;
/** The weights' sharpening (Mikkelsen's g_exp; a power of two, so the GLSL squares instead of calling pow) and how much
 *  the brighter sample leans (his g_fallOffContrast). */
export const HEX_SHARPNESS = 16, HEX_LEAN = 0.6;
const SQUARINGS = Math.log2(HEX_SHARPNESS);
if (!Number.isInteger(SQUARINGS)) throw new Error(`HEX_SHARPNESS must be a power of two, not ${HEX_SHARPNESS}`);
/** A hexagon holding less than this share of the sharpened weight is left out (not fetched): at most two are, so the
 *  step where one drops stays under one 8-bit level on screen even through the grass's blue gain (the tests). */
export const HEX_DROP = 0.00025;
/** Added to a hexagon's index before the hash, so the GLSL's uint() never sees a negative int (the board's local
 *  metres run negative west and south of the ramp). */
export const HEX_INDEX_BIAS = 1 << 20;

/** Which tiling the ground's shaders are built with: set once from the renderer before the ground's materials are made
 *  (00-show-the-ground), read by the terrain's and the streets' materials through `tilingDefines()`. */
export const tiling: { mode: "hex" | "plain" } = { mode: "hex" };

/** Whether a WebGL renderer string (UNMASKED_RENDERER_WEBGL) names a software rasterizer. A masked or missing string
 *  is taken for a GPU. */
export function isSoftwareRenderer(renderer: string | null): boolean {
  return !!renderer && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}

/** Hex tiling on a GPU, plain tiling on a software renderer; `override` (the `?tiling=` parameter) wins when it is
 *  "hex" or "plain". */
export function chooseTiling(renderer: string | null, override: string | null): "hex" | "plain" {
  if (override === "hex" || override === "plain") return override;
  return isSoftwareRenderer(renderer) ? "plain" : "hex";
}

/** The defines a ground material compiles with: EXIT12N_HEX_TILING while hex tiling is chosen. */
export function tilingDefines(): Record<string, string> {
  return tiling.mode === "hex" ? { EXIT12N_HEX_TILING: "" } : {};
}

/** The renderer string of a WebGL context, or null where the browser masks it. */
export function rendererOf(gl: WebGLRenderingContext | WebGL2RenderingContext): string | null {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
}

const LUMA = [0.299, 0.587, 0.114] as const;
type V3 = readonly [number, number, number];

/** The triangle grid at `st` (texture tiles): the three hexagon centres around it and their weights (summing to 1). */
export function hexGrid(st: readonly [number, number]): { w: [number, number, number]; v: [number, number][] } {
  const x = st[0] * HEX_PER_TILE, y = st[1] * HEX_PER_TILE;
  const sx = x, sy = -0.57735027 * x + 1.15470054 * y;
  const bx = Math.floor(sx), by = Math.floor(sy);
  const tx = sx - bx, ty = sy - by, tz = 1 - tx - ty;
  const s = -tz >= 0 ? 1 : 0, s2 = 2 * s - 1;
  return {
    w: [-tz * s2, s - ty * s2, s - tx * s2],
    v: [[bx + s, by + s], [bx + s, by + 1 - s], [bx + 1 - s, by + s]],
  };
}

/** Hexagon `v`'s centre in texture tiles (the triangle grid's vertex, unskewed): where its weight is 1. */
export function hexCentre(v: readonly [number, number]): [number, number] {
  return [v[0] / HEX_PER_TILE, (0.5 * v[0] + 0.8660254 * v[1]) / HEX_PER_TILE];
}

const imul = Math.imul;
/** lowbias32 (Chris Wellons): a well-mixed 32-bit integer hash. */
function mix32(n: number): number {
  n = (n ^ (n >>> 16)) >>> 0; n = imul(n, 0x7feb352d) >>> 0;
  n = (n ^ (n >>> 15)) >>> 0; n = imul(n, 0x846ca68b) >>> 0;
  return (n ^ (n >>> 16)) >>> 0;
}
/** A hexagon's offset (x, y in tiles) and turn (in turns), each in [0, 1), the same in the GLSL. */
export function hexHash(ix: number, iy: number): [number, number, number] {
  const x = ix + HEX_INDEX_BIAS, y = iy + HEX_INDEX_BIAS;
  const a = mix32((imul(x >>> 0, 0x9e3779b9) ^ mix32((y + 0x632be5ab) >>> 0)) >>> 0), b = mix32(a), c = mix32(b);
  return [(a >>> 8) / 16777216, (b >>> 8) / 16777216, (c >>> 8) / 16777216];
}

/** How many hexagons a sample at weights `w` fetches (1 to 3). */
export function hexFetches(w: V3): number {
  return kept(w).filter((x) => x > 0).length;
}
function kept(w: V3): number[] {
  const sharp = w.map((wi) => Math.max(wi, 0) ** HEX_SHARPNESS), sum = sharp[0]! + sharp[1]! + sharp[2]!;
  return sharp.map((x) => (x >= HEX_DROP * sum ? x : 0));
}

/** The blend of three hexagons' samples `c` at barycentric weights `w` about the texture's mean `mean` (a left-out
 *  hexagon's sample is never read: its weight is zero). */
export function hexBlend(w: V3, c: readonly [V3, V3, V3], mean: V3): [number, number, number] {
  const sharp = kept(w);
  const lum = c.map((ci) => 1 + HEX_LEAN * (ci[0] * LUMA[0] + ci[1] * LUMA[1] + ci[2] * LUMA[2] - 1));
  const W = sharp.map((x, i) => lum[i]! * x);
  const sum = W[0]! + W[1]! + W[2]!;
  const n = W.map((x) => x / sum);
  const norm = Math.sqrt(n[0]! ** 2 + n[1]! ** 2 + n[2]! ** 2);
  return [0, 1, 2].map((k) => {
    const d = n[0]! * (c[0][k]! - mean[k]!) + n[1]! * (c[1][k]! - mean[k]!) + n[2]! * (c[2][k]! - mean[k]!);
    return mean[k]! + d / norm; // unclamped: a clamp would clip one side only and shift the junctions' mean
  }) as [number, number, number];
}

const f = (x: number) => x.toFixed(8);

/** GLSL (ES 3.00, which three's ShaderMaterial compiles to; the material's defines from `tilingDefines()`):
 *  `hexTexture(tex, mean, st, dSTdx, dSTdy)` and
 *  `tiled(tex, mean, p, dpdx, dpdy, metres)`, a texture tiled every `metres` over local metres `p`, `mean` its mean
 *  colour, its gradients `dpdx` and `dpdy` (take them with dFdx/dFdy at the top of main, before any branch or discard). */
export const HEX_TILING_GLSL = /* glsl */ `
uint hexMix(uint n) { n ^= n >> 16u; n *= 0x7feb352du; n ^= n >> 15u; n *= 0x846ca68bu; n ^= n >> 16u; return n; }
vec3 hexHash(ivec2 v) {
  uvec2 u = uvec2(v + ${HEX_INDEX_BIAS});
  uint a = hexMix(u.x * 0x9e3779b9u ^ hexMix(u.y + 0x632be5abu)), b = hexMix(a), c = hexMix(b);
  return vec3(uvec3(a, b, c) >> 8u) / 16777216.0;
}
vec3 hexTap(sampler2D tex, vec2 st, vec2 dx, vec2 dy, ivec2 v) {
  vec3 h = hexHash(v);
  float a = h.z * 6.28318531, cs = cos(a), sn = sin(a);
  mat2 r = mat2(cs, sn, -sn, cs);
  vec2 centre = vec2(float(v.x), 0.5 * float(v.x) + 0.8660254 * float(v.y)) / ${f(HEX_PER_TILE)}; // as hexCentre: it turns about it
  return textureGrad(tex, r * (st - centre) + centre + h.xy, r * dx, r * dy).rgb;
}
vec3 hexTexture(sampler2D tex, vec3 mean, vec2 st, vec2 dx, vec2 dy) {
  vec2 g = st * ${f(HEX_PER_TILE)};
  vec2 sk = vec2(g.x, -0.57735027 * g.x + 1.15470054 * g.y);
  ivec2 b = ivec2(floor(sk));
  vec3 t = vec3(fract(sk), 0.0); t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z), s2 = 2.0 * s - 1.0;
  vec3 w = max(vec3(-t.z * s2, s - t.y * s2, s - t.x * s2), 0.0);
  int si = int(s);
  ivec2 v1 = b + ivec2(si, si), v2 = b + ivec2(si, 1 - si), v3 = b + ivec2(1 - si, si);
  vec3 sharp = w; // w^${HEX_SHARPNESS}, by squaring
  ${"sharp *= sharp; ".repeat(SQUARINGS).trim()}
  // a hexagon that weighs next to nothing is left out, unfetched (its weight zero, its sample never read)
  sharp *= step(vec3(${f(HEX_DROP)} * (sharp.x + sharp.y + sharp.z)), sharp);
  vec3 c1 = mean, c2 = mean, c3 = mean;
  if (sharp.x > 0.0) c1 = hexTap(tex, st, dx, dy, v1);
  if (sharp.y > 0.0) c2 = hexTap(tex, st, dx, dy, v2);
  if (sharp.z > 0.0) c3 = hexTap(tex, st, dx, dy, v3);
  const vec3 LUMA = vec3(${LUMA.join(", ")});
  vec3 W = mix(vec3(1.0), vec3(dot(c1, LUMA), dot(c2, LUMA), dot(c3, LUMA)), ${f(HEX_LEAN)}) * sharp;
  W /= W.x + W.y + W.z;
  vec3 d = W.x * (c1 - mean) + W.y * (c2 - mean) + W.z * (c3 - mean);
  return mean + d * inversesqrt(dot(W, W)); // unclamped, as hexBlend
}
vec3 tiled(sampler2D tex, vec3 mean, vec2 p, vec2 dpdx, vec2 dpdy, float metres) {
#ifdef EXIT12N_HEX_TILING
  return hexTexture(tex, mean, p / metres, dpdx / metres, dpdy / metres);
#else
  return texture2D(tex, p / metres).rgb; // plain tiling (a software renderer): the look and cost from before the hexagons
#endif
}
`;
