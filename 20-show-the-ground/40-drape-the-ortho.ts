// The ground's look: the leaf-off ortho draped on the terrain mesh, graded toward
// summer grass; near the camera, inside the easement and the neighbourhood, the ortho
// gives way to tiling surfaces (asphalt, concrete, grass, leaf litter, water) chosen
// by step 15's class rasters with a soft edge (42-texture-the-surfaces loads them);
// lit by a simple hillshade, with the overlay projected on top and the study areas
// shaded in two bands: full colour in the easement, its edge drawn as City Edit draws its
// city boundary (a crisp 2 px white line, dashed 6 px on 6 px over a fainter solid one,
// and everything outside darkened 12 %) over a soft cyan glow (and a faint cyan fill while
// a tool is armed), the neighbourhood greyed by about 45 % with lower contrast, the fog
// of war beyond. The neighbourhood's own ring shows only for a moment where a placement
// is refused, when the easement's line thickens too (or always with `?rings=1`). The overlay part is a GLSL chunk shared with the Google tile materials
// (50-toggle-google-3d) so drawings and the shading sit on both surfaces; the tier
// shading alone is patched into the structures' and the objects' materials too.
import { Color, type IUniform, type Object3D, type Mesh, Material, ShaderMaterial, type Texture, TextureLoader, UniformsLib, UniformsUtils, Vector2, Vector4, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from "three";
import type { Bounds, Overlay } from "./45-paint-the-overlay";
import type { Region } from "./25-mark-the-region";

/** Uniforms every surface shares: the overlay layers and the study-area shading. One object, many materials. */
export interface SurfaceUniforms {
  uOverlayBounds: IUniform<Vector4>;
  /** The fine drawings layer's box (the inner grid); the wide layer covers the rest of the overlay. */
  uDrawBounds: IUniform<Vector4>;
  uHeat: IUniform<Texture | null>;
  uDraw: IUniform<Texture | null>;
  uDrawWide: IUniform<Texture | null>;
  uFeat: IUniform<Texture | null>;
  /** Red: metres to the ramps; green: signed metres to the neighbourhood's outline (negative inside). */
  uDist: IUniform<Texture | null>;
  uDistBounds: IUniform<Vector4>;
  /** The easement's buffer (m), the width of its soft edge (m), and how far the neighbourhood greys (0..1). */
  uBuffer: IUniform<number>;
  uBand: IUniform<number>;
  uHoodGrey: IUniform<number>;
  /** How far the neighbourhood's contrast eases toward a light grey, and how much darker everything outside the
   *  easement is (City Edit's 12 % black wash beyond its city boundary), both 0..1. */
  uHoodFlat: IUniform<number>;
  uOutsideDim: IUniform<number>;
  /** The easement's boundary line: its width (px), its opacity on the dashes and between them, and the
   *  metres a screen pixel covers at the focus (set every frame; the dashes are 6 px long at the focus). */
  uLinePx: IUniform<number>;
  uLineOn: IUniform<number>;
  uLineOff: IUniform<number>;
  uPxM: IUniform<number>;
  uFogWidth: IUniform<number>;
  uFogColor: IUniform<Color>;
  uFogStrength: IUniform<number>;
  /** Selection focus: 0 = normal, 1 = the ground recedes behind the selection (City Edit's recede). */
  uRecede: IUniform<number>;
  /** The easement's edge glow (its strength and colour) and the faint fill while a tool is armed (0..1). */
  uGlow: IUniform<number>;
  uGlowColor: IUniform<Color>;
  uArmed: IUniform<number>;
  /** The boundary rings: always (1, `?rings=1`), or flashed near a refused point (uFlash 0..1 at uFlashAt). */
  uRings: IUniform<number>;
  uFlash: IUniform<number>;
  uFlashAt: IUniform<Vector2>;
  /** The surfaces near the camera (42-texture-the-surfaces): the class rasters (fine, then wide) and their boxes,
   *  the palette step, the tiling textures, the distances over which they give way to the ortho, and 0/1 once loaded. */
  uSurfFine: IUniform<Texture | null>;
  uSurfFineBox: IUniform<Vector4>;
  uSurfFineSize: IUniform<Vector2>;
  uSurfWide: IUniform<Texture | null>;
  uSurfWideBox: IUniform<Vector4>;
  uSurfWideSize: IUniform<Vector2>;
  uSurfStep: IUniform<number>;
  uTexAsphalt: IUniform<Texture | null>;
  uTexConcrete: IUniform<Texture | null>;
  uTexGrass: IUniform<Texture | null>;
  uTexLitter: IUniform<Texture | null>;
  uSurfNear: IUniform<number>;
  uSurfFar: IUniform<number>;
  uSurfOn: IUniform<number>;
}

/** The shared uniforms. The overlay covers the neighbourhood; `fineBounds` (the inner grid) gets the
 *  fine drawings layer; the distance fields cover `distBounds`, beyond which everything is fog. */
export function surfaceUniforms(overlay: Overlay, region: Region, fineBounds: Bounds, distBounds: Bounds): SurfaceUniforms {
  const b = overlay.bounds;
  return {
    uOverlayBounds: { value: new Vector4(b[0], b[1], b[2], b[3]) },
    uDrawBounds: { value: new Vector4(...fineBounds) },
    uHeat: { value: overlay.layer("heat", 2048).texture },
    uDraw: { value: overlay.layer("drawings", 4096, fineBounds).texture },
    uDrawWide: { value: overlay.layer("drawings-wide", 4096).texture },
    uFeat: { value: overlay.layer("features", 4096).texture },
    uDist: { value: region.distanceTexture(distBounds) },
    uDistBounds: { value: new Vector4(...distBounds) },
    uBuffer: { value: region.bufferM },
    uBand: { value: 3 },
    uHoodGrey: { value: 0.45 }, uHoodFlat: { value: 0.2 }, uOutsideDim: { value: 0.12 },
    uLinePx: { value: 2 }, uLineOn: { value: 0.9 }, uLineOff: { value: 0.35 }, uPxM: { value: 1 },
    uFogWidth: { value: 140 },
    uFogColor: { value: new Color("#b9c3cc") },
    uFogStrength: { value: 0.78 },
    uRecede: { value: 0 },
    uGlow: { value: 0.22 }, uGlowColor: { value: new Color("#00c4d4") }, uArmed: { value: 0 },
    uRings: { value: 0 }, uFlash: { value: 0 }, uFlashAt: { value: new Vector2() },
    uSurfFine: { value: null }, uSurfFineBox: { value: new Vector4() }, uSurfFineSize: { value: new Vector2(1, 1) },
    uSurfWide: { value: null }, uSurfWideBox: { value: new Vector4() }, uSurfWideSize: { value: new Vector2(1, 1) },
    uSurfStep: { value: 40 },
    uTexAsphalt: { value: null }, uTexConcrete: { value: null }, uTexGrass: { value: null }, uTexLitter: { value: null },
    uSurfNear: { value: 200 }, uSurfFar: { value: 300 }, uSurfOn: { value: 0 },
  };
}

/** GLSL: declarations for the shared uniforms. */
const SURFACE_PARS = /* glsl */ `
uniform vec4 uOverlayBounds; uniform vec4 uDrawBounds; uniform sampler2D uHeat; uniform sampler2D uDraw; uniform sampler2D uDrawWide; uniform sampler2D uFeat;
uniform sampler2D uDist; uniform vec4 uDistBounds; uniform float uBuffer; uniform float uBand; uniform float uHoodGrey;
uniform float uHoodFlat; uniform float uOutsideDim; uniform float uLinePx; uniform float uLineOn; uniform float uLineOff; uniform float uPxM;
uniform float uFogWidth; uniform vec3 uFogColor; uniform float uFogStrength;
uniform float uRecede; uniform float uGlow; uniform vec3 uGlowColor; uniform float uArmed;
uniform float uRings; uniform float uFlash; uniform vec2 uFlashAt;
vec3 blendLayer(vec3 col, sampler2D tex, vec2 uv) {
  vec4 t = texture2D(tex, uv);
  return mix(col, t.rgb, t.a);
}
// local metres (x east, y north) of a world position: world z points south
vec2 localOf(vec3 world) { return vec2(world.x, -world.z); }
vec3 applyOverlay(vec3 col, vec3 world) {
  vec2 p = localOf(world);
  vec2 uv = (p - uOverlayBounds.xy) / (uOverlayBounds.zw - uOverlayBounds.xy);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return col;
  col = blendLayer(col, uFeat, uv);
  // the heat is the overview's story; up close, among the objects, it steps back to a third
  vec4 heat = texture2D(uHeat, uv);
  col = mix(col, heat.rgb, heat.a * mix(0.35, 1.0, smoothstep(60.0, 350.0, distance(cameraPosition, world))));
  vec2 fine = (p - uDrawBounds.xy) / (uDrawBounds.zw - uDrawBounds.xy);
  if (fine.x >= 0.0 && fine.y >= 0.0 && fine.x <= 1.0 && fine.y <= 1.0) col = blendLayer(col, uDraw, fine);
  else col = blendLayer(col, uDrawWide, uv);
  return col;
}
// red: metres to the ramps; green: signed metres to the neighbourhood's outline (negative inside)
vec2 tierDistances(vec2 p) {
  vec2 uv = (p - uDistBounds.xy) / (uDistBounds.zw - uDistBounds.xy);
  return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec2(1e5) : texture2D(uDist, uv).rg;
}
// The tiers' look on anything: full colour in the easement; the neighbourhood greyed by uHoodGrey with its
// contrast eased toward a light grey (still alive) and darkened a little, as City Edit dims beyond its city
// boundary; the fog of war beyond. The step at the boundary is crisp (a few metres), the line marks it.
vec3 shadeByTier(vec3 col, vec2 d) {
  float hood = smoothstep(uBuffer - 0.5 * uBand, uBuffer + 0.5 * uBand, d.r);   // 0 in the easement, 1 beyond it
  float fog = smoothstep(0.0, uFogWidth, d.g);                                   // 0 inside the neighbourhood
  float grey = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, mix(mix(col, vec3(grey), uHoodGrey), vec3(0.62), uHoodFlat) * (1.0 - uOutsideDim), hood);
  return mix(col, mix(vec3(grey), uFogColor, 0.55), fog * uFogStrength);
}
vec3 applyFogOfWar(vec3 col, vec3 world) {
  vec2 p = localOf(world);
  vec2 d = tierDistances(p);
  col = shadeByTier(col, d);
  float fog = smoothstep(0.0, uFogWidth, d.g);
  // the easement's edge: a soft glow feathered about 8 m in from its boundary (and never under about 3 px wide,
  // so it still reads from 2 km); a faint fill while a tool is armed
  float edge = d.r - uBuffer, inside = 1.0 - smoothstep(-2.0, 2.0, edge);
  float feather = max(3.5, 3.0 * fwidth(d.r));
  float glow = exp(-pow((edge + 0.85 * feather) / feather, 2.0)) * uGlow;
  col = mix(col, uGlowColor, clamp(glow + inside * uArmed, 0.0, 0.6));
  // the rings: always with ?rings=1, else only near a refused point while it flashes
  float rings = max(uRings, uFlash * (1.0 - smoothstep(150.0, 400.0, distance(p, uFlashAt))));
  // City Edit's city boundary on the easement's edge: a crisp line uLinePx wide on screen (thicker while it
  // flashes), dashed 6 px on 6 px at the focus's scale (the dash length steps by powers of two as the zoom
  // changes, so the dashes stay put while it moves) over a fainter solid line, so it never breaks up
  float px = max(fwidth(d.r), 1e-4);
  float halfW = 0.5 * mix(uLinePx, 3.0 * uLinePx, uFlash * rings);
  float line = 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, abs(edge) / px);
  if (line > 0.0) {
    // along the boundary: the distance field's gradient turned a quarter (sampled a metre each way)
    vec2 g = vec2(tierDistances(p + vec2(1.0, 0.0)).r - tierDistances(p - vec2(1.0, 0.0)).r,
                  tierDistances(p + vec2(0.0, 1.0)).r - tierDistances(p - vec2(0.0, 1.0)).r);
    float along = dot(p, normalize(vec2(-g.y, g.x) + 1e-6));
    float dashM = exp2(floor(log2(12.0 * uPxM) + 0.5));
    float dash = step(0.5, fract(along / dashM));
    col = mix(col, vec3(1.0), line * mix(uLineOff, uLineOn, max(dash, uFlash * rings)) * (1.0 - fog));
  }
  float ringB = (1.0 - smoothstep(0.0, mix(2.4, 7.0, uFlash), abs(d.g))) * mix(0.18, 0.75, uFlash);
  col = mix(col, vec3(1.0), ringB * rings);
  col = mix(col, col * 0.55, uRecede);
  return col;
}
`;

// The ortho's uv is linear in local metres over the grid's box, so the tiles carry no uv of their own.
// The terrain receives the placed objects' shadows (three's shadow-map chunks; the terrain casts none).
const VERT = /* glsl */ `
uniform vec4 uUvBounds;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
void main() {
  vUv = (vec2(position.x, -position.z) - uUvBounds.xy) / (uUvBounds.zw - uUvBounds.xy);
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec3 transformedNormal = normalMatrix * normal;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform sampler2D uOrtho; uniform float uGreen; uniform vec3 uSun; uniform float uShade; uniform float uUseSurf;
uniform sampler2D uSurfFine; uniform vec4 uSurfFineBox; uniform vec2 uSurfFineSize;
uniform sampler2D uSurfWide; uniform vec4 uSurfWideBox; uniform vec2 uSurfWideSize; uniform float uSurfStep;
uniform sampler2D uTexAsphalt; uniform sampler2D uTexConcrete; uniform sampler2D uTexGrass; uniform sampler2D uTexLitter;
uniform float uSurfNear; uniform float uSurfFar; uniform float uSurfOn;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${SURFACE_PARS}
vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5, h = 0.0, s = 0.0;
  if (mx > mn) {
    float d = mx - mn;
    s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}
float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0; if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 c) {
  if (c.y == 0.0) return vec3(c.z);
  float q = c.z < 0.5 ? c.z * (1.0 + c.y) : c.z + c.y - c.z * c.y;
  float p = 2.0 * c.z - q;
  return vec3(hue2rgb(p, q, c.x + 1.0 / 3.0), hue2rgb(p, q, c.x), hue2rgb(p, q, c.x - 1.0 / 3.0));
}
// Dormant lawn in a spring ortho is tan: hue 18-76°, barely saturated (the whole flight is
// desaturated: median saturation of tan pixels is 0.05), mid lightness. Bare tree crowns are
// greyer and darker, asphalt and roofs are grey or very light: all of those stay as they are.
float lawnOf(vec3 hsl) {
  float hueBand = smoothstep(0.04, 0.08, hsl.x) * (1.0 - smoothstep(0.19, 0.24, hsl.x));
  float satBand = smoothstep(0.022, 0.05, hsl.y);
  float lightBand = smoothstep(0.28, 0.38, hsl.z) * (1.0 - smoothstep(0.74, 0.86, hsl.z));
  return hueBand * satBand * lightBand;
}
vec3 summerGrass(vec3 col, float amount) {
  vec3 hsl = rgb2hsl(col);
  float grass = lawnOf(hsl) * amount;
  hsl.x = mix(hsl.x, 0.25, grass);            // toward 90°, summer lawn
  hsl.y = min(1.0, hsl.y + 0.34 * grass);
  hsl.z = hsl.z - 0.09 * grass;
  return hsl2rgb(hsl);
}
// The flight is flat and grey; a little saturation and contrast brings it back to what the eye expects.
vec3 liven(vec3 col) {
  float grey = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(grey), col, 1.3);
  return clamp((col - 0.5) * 1.12 + 0.5, 0.0, 1.0);
}
// ── the surfaces near the camera ────────────────────────────────────────
// A class raster is nearest-filtered; its class k is drawn grey 40 k (uSurfStep). Each fragment weighs the
// 3 × 3 texels around it with a tent a cell and a half wide, then sharpens each class's share back to an
// edge (blur, then threshold): the raster's stair-stepped edges come out as smooth curves.
float classAt(sampler2D t, vec2 uv) { return floor(texture2D(t, uv).r * 255.0 / uSurfStep + 0.5); }
void addClass(float k, float w, inout vec3 a, inout vec3 b) {
  a += w * vec3(k == 1.0 ? 1.0 : 0.0, k == 2.0 ? 1.0 : 0.0, k == 3.0 ? 1.0 : 0.0);
  b += w * vec3(k == 4.0 ? 1.0 : 0.0, k == 5.0 ? 1.0 : 0.0, k == 0.0 ? 1.0 : 0.0);
}
// a: asphalt, concrete, grass; b: leaf litter, water, none (the ortho)
void classWeights(sampler2D t, vec4 box, vec2 size, vec2 p, out vec3 a, out vec3 b) {
  vec2 st = (p - box.xy) / (box.zw - box.xy) * size - 0.5;
  vec2 c = floor(st + 0.5);
  a = vec3(0.0); b = vec3(0.0);
  float total = 0.0;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec2 texel = c + vec2(float(dx), float(dy));
    vec2 d = abs(st - texel);
    float w = max(0.0, 1.5 - d.x) * max(0.0, 1.5 - d.y);
    addClass(classAt(t, (texel + 0.5) / size), w, a, b);
    total += w;
  }
  a /= total; b /= total;
  vec3 sa = smoothstep(0.3, 0.7, a), sb = smoothstep(0.3, 0.7, b);
  float sum = sa.x + sa.y + sa.z + sb.x + sb.y + sb.z;
  // where three or four classes meet none is sure of itself: keep the soft blend there
  if (sum > 0.5) { a = sa / sum; b = sb / sum; }
}
bool inBox(vec2 p, vec4 box) { return p.x > box.x && p.y > box.y && p.x < box.z && p.y < box.w; }
// The textures, tiled in metres; the ortho decides whether a park floor under the canopy is lawn or leaf
// litter (lawn: its summer-grass band); the grass follows the "Summer grass" switch.
vec3 surfaced(vec3 ortho, vec3 world, float lawn) {
  if (uUseSurf < 0.5 || uSurfOn <= 0.0) return ortho;
  float near = (1.0 - smoothstep(uSurfNear, uSurfFar, distance(cameraPosition, world))) * uSurfOn;
  if (near <= 0.0) return ortho;
  vec2 p = localOf(world);
  bool fine = inBox(p, uSurfFineBox);
  if (!fine && !inBox(p, uSurfWideBox)) return ortho;
  // and a little off, by a smooth noise, so an edge wavers a few decimetres as real surfaces meet
  float cellM = fine ? (uSurfFineBox.z - uSurfFineBox.x) / uSurfFineSize.x : (uSurfWideBox.z - uSurfWideBox.x) / uSurfWideSize.x;
  vec2 q = p + vec2(texture2D(uTexConcrete, p / 13.0).r - 0.5, texture2D(uTexConcrete, p / 11.0 + 0.61).r - 0.5) * 0.6 * cellM;
  vec3 a, b;
  if (fine) classWeights(uSurfFine, uSurfFineBox, uSurfFineSize, q, a, b);
  else classWeights(uSurfWide, uSurfWideBox, uSurfWideSize, q, a, b);
  float underTrees = b.x * lawn;
  a.z += underTrees; b.x -= underTrees;
  vec3 grass = texture2D(uTexGrass, p / 2.5).rgb;
  vec3 dormant = mix(vec3(dot(grass, vec3(0.333))), vec3(0.55, 0.48, 0.34), 0.55) * 1.15;
  grass = mix(dormant, grass * vec3(0.95, 1.0, 0.85), clamp(uGreen / 0.6, 0.0, 1.0));
  vec3 water = mix(ortho, vec3(0.22, 0.30, 0.34), 0.5);
  vec3 col = a.x * texture2D(uTexAsphalt, p / 6.0).rgb * 0.85 + a.y * texture2D(uTexConcrete, p / 3.0).rgb * 0.92
    + a.z * grass + b.x * texture2D(uTexLitter, p / 3.5).rgb + b.y * water + b.z * ortho;
  return mix(ortho, col, near);
}
void main() {
  vec3 base = liven(texture2D(uOrtho, vUv).rgb);
  float lawn = lawnOf(rgb2hsl(base));
  vec3 col = summerGrass(base, uGreen);
  col = surfaced(col, vWorld, lawn);
  float light = 1.0 - uShade + uShade * max(0.0, dot(normalize(vNormalW), normalize(uSun)));
  col *= light * mix(1.0, getShadowMask(), 0.5); // the objects' shadows: soft, half strength
  col = applyOverlay(col, vWorld);
  col = applyFogOfWar(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

export interface TerrainMaterialOptions {
  shared: SurfaceUniforms;
  /** Whether this grid gets the surfaces near the camera (the inner and the neighbourhood's grids; not the context). */
  surfaces?: boolean;
  /** The grid's box in local metres [west, south, east, north]: the ortho spans it. */
  uvBounds: Bounds;
  /** 0 = the ortho as flown, 1 = full summer-grass grading. */
  green?: number;
  /** Hillshade strength, 0..1. */
  shade?: number;
}

/** The terrain material: ortho texture, grading, hillshade, overlay, fog of war, scene fog. */
export function terrainMaterial(orthoUrl: string, { shared, uvBounds, green = 0.85, shade = 0.35, surfaces = false }: TerrainMaterialOptions): ShaderMaterial & { ready: Promise<void> } {
  const tex = new TextureLoader();
  const uniforms = UniformsUtils.merge([UniformsLib.fog, UniformsLib.lights]) as Record<string, IUniform>;
  Object.assign(uniforms, shared, {
    uOrtho: { value: null },
    uUvBounds: { value: new Vector4(...uvBounds) },
    uGreen: { value: green },
    uShade: { value: shade },
    uUseSurf: { value: surfaces ? 1 : 0 },
    uSun: { value: new Vector4(-0.45, 0.8, -0.35) },
  });
  const mat = new ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, fog: true, lights: true }) as ShaderMaterial & { ready: Promise<void> };
  mat.ready = new Promise<void>((resolve, reject) => {
    tex.load(orthoUrl, (t) => {
      t.colorSpace = NoColorSpace; // sampled raw and written raw: no double conversion
      t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 8;
      uniforms.uOrtho!.value = t; resolve();
    }, undefined, (e) => reject(new Error(`ortho failed to load: ${orthoUrl} ${String(e)}`)));
  });
  return mat;
}

/** Patch any built-in material (Google tiles are MeshBasic/MeshStandard) so it projects the overlay
 *  and the study-area shading (two bands, then the fog of war) onto its surface. Idempotent per material. */
export function patchSurfaceMaterial(material: Material, shared: SurfaceUniforms): void {
  const m = material as Material & { userData: { exit12nPatched?: boolean } };
  if (m.userData.exit12nPatched) return;
  m.userData.exit12nPatched = true;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vExitWorld;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvExitWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vExitWorld;\n${SURFACE_PARS}`)
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = applyFogOfWar(applyOverlay(diffuseColor.rgb, vExitWorld), vExitWorld);");
  };
  m.customProgramCacheKey = () => "exit12n-surface";
  m.needsUpdate = true;
}

/** Patch a structure's or an object's material (Lambert, instanced or not) so it takes the tiers' look: greyed in
 *  the neighbourhood and fogged beyond it like the ground under it, at full colour in the easement. Idempotent. */
export function patchTierMaterial(material: Material, shared: SurfaceUniforms): void {
  const m = material as Material & { userData: { exit12nTier?: boolean; exit12nPatched?: boolean } };
  if (m.userData.exit12nTier || m.userData.exit12nPatched) return;
  m.userData.exit12nTier = true;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vExitWorld;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vec4 exitWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
exitWorld = instanceMatrix * exitWorld;
#endif
vExitWorld = (modelMatrix * exitWorld).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vExitWorld;\n${SURFACE_PARS}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = shadeByTier(diffuseColor.rgb, tierDistances(localOf(vExitWorld)));");
  };
  m.customProgramCacheKey = () => "exit12n-tier";
  m.needsUpdate = true;
}

/** Every material under an object, patched for the tiers' look (the ghost of a placement keeps its own, unpatched). */
export function shadeByTier(root: Object3D, shared: SurfaceUniforms): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || mesh.userData.ghost) return;
    for (const mat of ([] as Material[]).concat(mesh.material)) patchTierMaterial(mat, shared);
  });
}
