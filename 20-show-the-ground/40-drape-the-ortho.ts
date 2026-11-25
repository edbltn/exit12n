// The ground's look, on a game board: the terrain drawn only inside the neighbourhood (cut at
// its outline with the exact distance there, the cut's pixels covered by alpha to coverage),
// textured as a muted lawn where the leaf-off ortho says lawn and a soft leaf litter elsewhere
// (the palette's colours, 38-choose-the-palette, the textures as grain), with the ortho over
// everything as a 15 % detail multiply (the streets' own surfaces, 44-lay-the-streets, cover
// the roadbed, sidewalks, lawns and the river); lit by a hillshade from the palette's sun (flat
// ground keeps its colour, slopes turned away darken), the overlay projected on top, and the
// study areas shaded: full colour in the easement, its outline one crisp solid line 2 px wide
// at any zoom in City Edit's cyan over a faint feathered glow inside (and a faint cyan fill
// while a tool is armed), the rest of the board desaturated 35 % and lifted a little toward a
// light grey so the easement reads as the subject, a light rim along the board's edge. Where a placement is refused, the easement's line and the rim near it
// flash for a moment. The shading is a GLSL chunk shared with the streets and the skirt; the
// tier shading alone is patched into the structures' and the objects' materials too.
import { Color, DataTexture, LinearSRGBColorSpace, RGBAFormat, type IUniform, type Object3D, type Mesh, Material, ShaderMaterial, type Texture, TextureLoader, UniformsLib, UniformsUtils, Vector2, Vector4, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from "three";
import { COMPACT_STARTUP, GROUND_PHOTO } from "./15-read-the-data-files";
import { glslColour, palette, toSun } from "./38-choose-the-palette";
import { HEX_TILING_GLSL, tilingDefines } from "./41-hide-the-tiling";
import { CONTOURS, EXAGGERATION } from "./19-exaggerate-the-heights";
import type { Bounds, Overlay } from "./45-paint-the-overlay";
import { EDGE_ROW, MAX_EDGES, edgeSegments, type Region } from "./25-mark-the-region";

/** Uniforms every surface shares: the overlay layers and the study-area shading. One object, many materials. */
export interface SurfaceUniforms {
  uOverlayBounds: IUniform<Vector4>;
  /** The fine drawings layer's box (the inner grid); the wide layer covers the rest of the overlay. */
  uDrawBounds: IUniform<Vector4>;
  uDraw: IUniform<Texture | null>;
  uDrawWide: IUniform<Texture | null>;
  uFeat: IUniform<Texture | null>;
  /** The cut mask (30-draw-proposals' painter): where a placed solid object's base or pad stands, the terrain and the
   *  streets draw nothing, so the map never shows through it. Over the inner grid (uCutBounds). */
  uCut: IUniform<Texture | null>;
  uCutBounds: IUniform<Vector4>;
  /** Red: signed metres to the easement's outline; green: signed metres to the neighbourhood's (negative inside). */
  uDist: IUniform<Texture | null>;
  uDistBounds: IUniform<Vector4>;
  /** The outlines' own segments (25-mark-the-region's edgeSegments), for the exact distance near an edge. */
  uEdges: IUniform<Texture | null>;
  uHoodSegs: IUniform<number>;
  uEaseStart: IUniform<number>;
  uEaseSegs: IUniform<number>;
  /** How far the board beyond the easement greys (0..1), and how far it is lifted toward a light grey (uHoodTone). */
  uHoodGrey: IUniform<number>;
  uHoodLift: IUniform<number>;
  uHoodTone: IUniform<Color>;
  /** The easement's line: its width on screen (px) and colour. */
  uLinePx: IUniform<number>;
  uLineColor: IUniform<Color>;
  /** The board's rim: its width (m, never under a pixel), colour and opacity. */
  uRimM: IUniform<number>;
  uRimColor: IUniform<Color>;
  uRimAlpha: IUniform<number>;
  /** The easement's edge glow (its strength and colour), and the line's pulse when a tool is armed (0..1; the line only,
   *  never the ground's fill: the light never changes, 2026-11-03). */
  uGlow: IUniform<number>;
  uGlowColor: IUniform<Color>;
  uArmed: IUniform<number>;
  /** A refused placement: the line and the rim flash near uFlashAt (uFlash 0..1). */
  uFlash: IUniform<number>;
  uFlashAt: IUniform<Vector2>;
  /** The tiling textures (42-texture-the-surfaces) and 0/1 once they are in. */
  uTexAsphalt: IUniform<Texture | null>;
  uTexConcrete: IUniform<Texture | null>;
  uTexGrass: IUniform<Texture | null>;
  uTexLitter: IUniform<Texture | null>;
  uSurfOn: IUniform<number>;
  /** The orthos as a detail layer for the streets' surfaces: the inner grid's and the neighbourhood's, and their boxes. */
  uDetailFine: IUniform<Texture | null>;
  uDetailFineBox: IUniform<Vector4>;
  uDetailWide: IUniform<Texture | null>;
  uDetailWideBox: IUniform<Vector4>;
}

/** A colour as its sRGB hex says, unconverted: the shaders here write what they compute straight to the screen
 *  (as they do the ortho's own texels), so #00c4d4 must arrive as 0, 0.77, 0.83. */
/** A number as a GLSL float literal. */
function glslFloat(v: number): string { const t = String(+v.toFixed(6)); return /[.e]/.test(t) ? t : `${t}.0`; }
export function rawColor(hex: string): Color { return new Color().setStyle(hex, LinearSRGBColorSpace); }

/** The cut mask's layer: its name (the painter asks the overlay for the same) and its side, over the inner grid. */
export const CUT_LAYER = "cut", CUT_PX = 4096;

/** The ortho's share of the look: a 15 % multiply over the surfaces. */
export const DETAIL = 0.15;

/** The shared uniforms. The overlay covers the neighbourhood; `fineBounds` (the inner grid) gets the fine drawings
 *  layer; the coarse distance fields cover `distBounds`. */
export function surfaceUniforms(overlay: Overlay, region: Region, fineBounds: Bounds, distBounds: Bounds, field = region.distanceField(distBounds)): SurfaceUniforms {
  const b = overlay.bounds, S = palette.study;
  const edges = edgeSegments(region);
  return {
    uOverlayBounds: { value: new Vector4(b[0], b[1], b[2], b[3]) },
    uDrawBounds: { value: new Vector4(...fineBounds) },
    // each layer is made by what first paints it (the drawings' painter, the site's outline); a clear texture until then
    uDraw: overlay.uniformOf("drawings"),
    uDrawWide: overlay.uniformOf("drawings-wide"),
    uFeat: overlay.uniformOf("features"),
    uCut: overlay.uniformOf(CUT_LAYER), uCutBounds: { value: new Vector4(...fineBounds) },
    uDist: { value: region.distanceTexture(distBounds, field.size, field) },
    uDistBounds: { value: new Vector4(...distBounds) },
    uEdges: { value: edges.texture }, uHoodSegs: { value: edges.hoodCount }, uEaseStart: { value: edges.easementStart }, uEaseSegs: { value: edges.easementCount },
    // greyed 35 % and lifted toward a light grey (until 2026-10-28 greyed 30 %, eased toward a mid grey and 12 % darker)
    uHoodGrey: { value: S.hoodGrey }, uHoodLift: { value: S.hoodLift }, uHoodTone: { value: rawColor(S.hoodTone) },
    uLinePx: { value: 2 }, uLineColor: { value: rawColor(S.line) },
    uRimM: { value: 0.6 }, uRimColor: { value: rawColor(S.rim) }, uRimAlpha: { value: S.rimAlpha },
    uGlow: { value: S.glowStrength }, uGlowColor: { value: rawColor(S.glow) }, uArmed: { value: 0 },
    uFlash: { value: 0 }, uFlashAt: { value: new Vector2() },
    uTexAsphalt: { value: null }, uTexConcrete: { value: null }, uTexGrass: { value: null }, uTexLitter: { value: null }, uSurfOn: { value: 0 },
    uDetailFine: { value: null }, uDetailFineBox: { value: new Vector4() }, uDetailWide: { value: null }, uDetailWideBox: { value: new Vector4() },
  };
}

/** GLSL: declarations for the shared uniforms and the study areas' shading. */
export const SURFACE_PARS = /* glsl */ `
uniform vec4 uOverlayBounds; uniform vec4 uDrawBounds; uniform sampler2D uDraw; uniform sampler2D uDrawWide; uniform sampler2D uFeat;
uniform sampler2D uCut; uniform vec4 uCutBounds;
uniform sampler2D uDist; uniform vec4 uDistBounds; uniform sampler2D uEdges; uniform int uHoodSegs; uniform int uEaseStart; uniform int uEaseSegs;
uniform float uHoodGrey; uniform float uHoodLift; uniform vec3 uHoodTone; uniform float uLinePx; uniform vec3 uLineColor;
uniform float uRimM; uniform vec3 uRimColor; uniform float uRimAlpha;
uniform float uGlow; uniform vec3 uGlowColor; uniform float uArmed;
uniform float uFlash; uniform vec2 uFlashAt;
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
  vec2 fine = (p - uDrawBounds.xy) / (uDrawBounds.zw - uDrawBounds.xy);
  if (fine.x >= 0.0 && fine.y >= 0.0 && fine.x <= 1.0 && fine.y <= 1.0) col = blendLayer(col, uDraw, fine);
  else col = blendLayer(col, uDrawWide, uv);
  return col;
}
// Whether the ground here lies under a placed solid object's base or pad (the cut mask over the inner grid, one
// channel: its paint's cover; the paint is the base shrunk 0.1 m, so the half-cover contour stays inside the object):
// the terrain and the streets discard it.
bool underSolid(vec3 world) {
  vec2 uv = (localOf(world) - uCutBounds.xy) / (uCutBounds.zw - uCutBounds.xy);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  return texture2D(uCut, uv).r > 0.5;
}
// The exact signed distance (negative inside, even-odd) to count of the outline segments from start.
float exactSigned(vec2 p, int start, int count) {
  float d = 1e9;
  bool inside = false;
  for (int i = 0; i < ${MAX_EDGES}; i++) {
    if (i >= count) break;
    int k = start + i;
    vec4 s = texelFetch(uEdges, ivec2(k % ${EDGE_ROW}, k / ${EDGE_ROW}), 0);
    vec2 a = s.xy, ab = s.zw - s.xy;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
    d = min(d, length(p - a - t * ab));
    if ((s.y > p.y) != (s.w > p.y) && p.x < s.x + (p.y - s.y) * (s.z - s.x) / (s.w - s.y)) inside = !inside;
  }
  return inside ? -d : d;
}
// red: signed metres to the easement's outline; green: to the board's edge (negative inside). Coarse from the
// texture, exact within a few texels of an edge.
vec2 tierDistances(vec2 p) {
  vec2 uv = (p - uDistBounds.xy) / (uDistBounds.zw - uDistBounds.xy);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return ${COMPACT_STARTUP ? "vec2(exactSigned(p, uEaseStart, uEaseSegs), exactSigned(p, 0, uHoodSegs))" : "vec2(1e5)"};
  vec2 d = texture2D(uDist, uv).rg;
  if (abs(d.r) < 14.0) d.r = exactSigned(p, uEaseStart, uEaseSegs);
  if (abs(d.g) < 14.0) d.g = exactSigned(p, 0, uHoodSegs);
  return d;
}
// How much of a pixel lies on the board (1 inside, 0 off it, smooth over the edge's pixel).
float boardCover(vec2 d) { return clamp(0.5 - d.g / max(fwidth(d.g), 1e-4), 0.0, 1.0); }
// The tiers' look on anything: full colour in the easement; beyond it the board greyed by uHoodGrey and lifted
// toward a light grey by uHoodLift, so the easement reads as the subject. The step at the easement's outline is a
// pixel wide; the line marks it.
vec3 shadeByTier(vec3 col, vec2 d) {
  float hood = clamp(0.5 + d.r / max(fwidth(d.r), 1e-4), 0.0, 1.0);   // 0 in the easement, 1 beyond it
  float grey = dot(col, vec3(0.299, 0.587, 0.114));
  return mix(col, mix(mix(col, vec3(grey), uHoodGrey), uHoodTone, uHoodLift), hood);
}
vec3 applyStudyAreas(vec3 col, vec3 world, vec2 d) {
  vec2 p = localOf(world);
  col = shadeByTier(col, d);
  // a soft glow feathered about 8 m in from the easement's outline (never under about 3 px)
  float feather = max(3.5, 3.0 * fwidth(d.r));
  float glow = exp(-pow((d.r + 0.85 * feather) / feather, 2.0)) * uGlow;
  col = mix(col, uGlowColor, clamp(glow, 0.0, 0.6));
  float flash = uFlash * (1.0 - smoothstep(150.0, 400.0, distance(p, uFlashAt)));
  // the easement's line: solid, uLinePx wide on screen at any zoom (up to twice that as a tool is armed; three times
  // that, and whiter, while it flashes)
  float px = max(fwidth(d.r), 1e-4);
  float halfW = 0.5 * mix(uLinePx, 3.0 * uLinePx, max(flash, 0.5 * uArmed));
  float line = 1.0 - smoothstep(halfW - 0.5, halfW + 0.5, abs(d.r) / px);
  col = mix(col, mix(uLineColor, vec3(1.0), 0.5 * flash), line);
  // the board's rim: a light band uRimM wide (never under a pixel) just inside the edge
  float pg = max(fwidth(d.g), 1e-4);
  float rimW = max(mix(uRimM, 4.0 * uRimM, flash), pg);
  float rim = clamp(0.5 + (d.g + rimW) / pg, 0.0, 1.0);
  col = mix(col, uRimColor, rim * mix(uRimAlpha, 1.0, flash));
  return col;
}
`;

/** GLSL: the textured ground off the streets, shared by the terrain and the streets' lawns. */
const GROUND_PARS = /* glsl */ `
uniform sampler2D uTexAsphalt; uniform sampler2D uTexConcrete; uniform sampler2D uTexGrass; uniform sampler2D uTexLitter; uniform float uSurfOn;
uniform sampler2D uDetailFine; uniform vec4 uDetailFineBox; uniform sampler2D uDetailWide; uniform vec4 uDetailWideBox;
// The lawn and the leaf litter in the palette's colours, the tiling textures over their own means (measured from the
// 512 px files) as grain.
// Both hex-tiled (41-hide-the-tiling): \`dpdx\` and \`dpdy\` are p's gradients, taken at the top of main.
${HEX_TILING_GLSL}
vec3 grassAt(vec2 p, vec2 dpdx, vec2 dpdy) {
  const vec3 MEAN = vec3(0.378, 0.426, 0.19);
  vec3 grain = clamp(tiled(uTexGrass, MEAN, p, dpdx, dpdy, 2.5) / MEAN, 0.4, 1.8);
  return ${glslColour(palette.ground.lawn)} * mix(vec3(1.0), grain, ${palette.ground.lawnGrain});
}
vec3 litterAt(vec2 p, vec2 dpdx, vec2 dpdy) {
  const vec3 MEAN = vec3(0.406, 0.353, 0.294);
  vec3 grain = clamp(tiled(uTexLitter, MEAN, p, dpdx, dpdy, 3.5) / MEAN, 0.4, 1.8);
  return ${glslColour(palette.ground.litter)} * mix(vec3(1.0), grain, ${palette.ground.litterGrain});
}
// The hillshade from the palette's sun: flat ground keeps its colour, slopes turned toward the sun lighten a little
// and slopes turned away darken, by the amount given.
const vec3 SUN = vec3(${toSun().map((v) => v.toFixed(4)).join(", ")});
float hillshadeBy(vec3 n, float amount) { return clamp(1.0 + amount * (max(0.0, dot(normalize(n), SUN)) - SUN.y), 0.5, 1.2); }
float hillshade(vec3 n) { return hillshadeBy(n, ${palette.light.hillshade}); }
// The contour lines (38-choose-the-palette's contours) by the true height, the drawn one unstretched (19): each line
// about its width in pixels at any zoom (the screen-space derivative of the height in steps), fading out once the steps
// come closer than a few pixels (a far or steep slope), so the minor lines go first and the major ones stay a while.
float contourLine(float steps, float px) {
  float w = max(fwidth(steps), 1e-5);
  float dist = abs(fract(steps + 0.5) - 0.5) / w;
  return (1.0 - smoothstep(0.5 * px - 0.5, 0.5 * px + 0.5, dist)) * (1.0 - smoothstep(0.08, 0.25, w));
}
// How much of the contours' colour lies on this pixel: taken at the top of main, before the discard and any branch
// (the derivatives), and laid on with applyContours.
float contoursAt(vec3 world) {${CONTOURS ? "" : "\n  return 0.0; // this area has none"}
  float h = ${glslFloat(EXAGGERATION.datum)} + (world.y - ${glslFloat(EXAGGERATION.datum)}) / ${glslFloat(EXAGGERATION.k)};
  float minor = contourLine(h / ${glslFloat(palette.contours.minorM)}, ${glslFloat(palette.contours.minorPx)}) * ${glslFloat(palette.contours.minorAlpha)};
  float major = contourLine(h / ${glslFloat(palette.contours.majorM)}, ${glslFloat(palette.contours.majorPx)}) * ${glslFloat(palette.contours.majorAlpha)};
  return max(minor, major);
}
vec3 applyContours(vec3 col, float amount) { return mix(col, ${glslColour(palette.contours.colour)}, amount); }
// The ortho as a detail layer: a ${DETAIL} multiply about its mean brightness.
vec3 detailOf(vec3 ortho) { return mix(vec3(1.0), clamp(ortho / 0.42, 0.0, 2.2), ${DETAIL}); }
vec3 orthoAt(vec2 p) {
  vec2 f = (p - uDetailFineBox.xy) / (uDetailFineBox.zw - uDetailFineBox.xy);
  if (f.x > 0.0 && f.y > 0.0 && f.x < 1.0 && f.y < 1.0) return texture2D(uDetailFine, f).rgb;
  vec2 w = (p - uDetailWideBox.xy) / (uDetailWideBox.zw - uDetailWideBox.xy);
  return texture2D(uDetailWide, clamp(w, 0.0, 1.0)).rgb;
}
`;

// The ortho's uv is linear in local metres over the grid's box, so the tiles carry no uv of their own.
// The terrain receives the placed objects' shadows (three's shadow-map chunks; the terrain casts none).
const VERT = /* glsl */ `
uniform vec4 uUvBounds;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  // the terrain's positions are its tile's 16-bit steps and its normals are the world's: the model matrix scales the one
  // and must not touch the other
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vUv = (vec2(worldPosition.x, -worldPosition.z) - uUvBounds.xy) / (uUvBounds.zw - uUvBounds.xy);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(normal);
  vec3 transformedNormal = (viewMatrix * vec4(normal, 0.0)).xyz; // view space, from the world normal (the shadow map's bias)
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;

const FRAG = /* glsl */ `
uniform sampler2D uOrtho; uniform float uGreen; uniform float uShade;
varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW;
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${SURFACE_PARS}
${GROUND_PARS}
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
void main() {
  vec2 p = localOf(vWorld);
  vec2 dpdx = dFdx(p), dpdy = dFdy(p); // before the discard and any branch: the hex tiling's gradients
  float contours = contoursAt(vWorld); // and the contours'
  vec2 d = tierDistances(p);
  float cover = boardCover(d);
  if (cover <= 0.0 || underSolid(vWorld)) discard; // off the board, or under a placed object's base: nothing
  vec3 ortho = texture2D(uOrtho, vUv).rgb;
  vec3 base = liven(ortho);
  // off the streets the ground is lawn where the ortho says so and leaf litter elsewhere, the ortho a detail over it;
  // until the textures are in, the ortho graded toward summer grass (always: the winter flight's lawns read green)
  vec3 col = summerGrass(base, uGreen);
  if (uSurfOn > 0.0) {
    float lawn = smoothstep(0.15, 0.6, lawnOf(rgb2hsl(base)));
    // only the texture that shows is fetched (a hex-tiled sample is up to four fetches)
    vec3 ground = lawn <= 0.0 ? litterAt(p, dpdx, dpdy) : lawn >= 1.0 ? grassAt(p, dpdx, dpdy) : mix(litterAt(p, dpdx, dpdy), grassAt(p, dpdx, dpdy), lawn);
    col = mix(col, ground * detailOf(ortho), uSurfOn);
  }
  col *= hillshadeBy(vNormalW, uShade) * mix(1.0, getShadowMask(), ${palette.light.groundShadow}); // the objects' shadows: soft
  col = applyContours(col, contours); // under the drawings
  col = applyOverlay(col, vWorld);
  col = applyStudyAreas(col, vWorld, d);
  gl_FragColor = vec4(col, cover);
}`;

export interface TerrainMaterialOptions {
  shared: SurfaceUniforms;
  /** The grid's box in local metres [west, south, east, north]: the ortho spans it. */
  uvBounds: Bounds;
  /** How far the ortho is graded toward summer grass before the textures are in (0..1). */
  green?: number;
  /** Hillshade strength, 0..1. */
  shade?: number;
}

/** The terrain material: cut at the board's edge (alpha to coverage over the cut's pixels), textured with the ortho
 *  as a detail, hillshade, overlay, the study areas. */
/** What the terrain shows where its ortho did not load: one lawn-coloured texel (hue ~54°, light ~0.42), so the
 *  summer-grass grading still turns it green and the detail layer stays neutral. Made once, on first need. */
let standIn: DataTexture | null = null;
export function orthoStandIn(): Texture {
  if (!standIn) { standIn = new DataTexture(new Uint8Array([120, 117, 92, 255]), 1, 1, RGBAFormat); standIn.needsUpdate = true; }
  return standIn;
}

export function terrainMaterial(orthoUrl: string, { shared, uvBounds, green = 0.85, shade = 0.35 }: TerrainMaterialOptions): ShaderMaterial & { ready: Promise<Texture | null> } {
  const tex = new TextureLoader();
  const uniforms = UniformsUtils.merge([UniformsLib.lights]) as Record<string, IUniform>;
  Object.assign(uniforms, shared, {
    uOrtho: { value: null },
    uUvBounds: { value: new Vector4(...uvBounds) },
    uGreen: { value: green },
    uShade: { value: shade },
  });
  const mat = new ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: GROUND_PHOTO ? FRAG : withoutGroundPhoto(FRAG), lights: true, alphaToCoverage: true, defines: tilingDefines() }) as ShaderMaterial & { ready: Promise<Texture | null> };
  if (!GROUND_PHOTO) {
    uniforms.uOrtho!.value = orthoStandIn();
    mat.ready = Promise.resolve(orthoStandIn());
    return mat;
  }
  // the ortho is the ground's photo: when it does not come (a 404, a dropped connection) the ground is still the
  // ground, so this resolves to null over the stand-in rather than failing the start-up
  mat.ready = new Promise<Texture | null>((resolve) => {
    tex.load(orthoUrl, (t) => {
      t.colorSpace = NoColorSpace; // sampled raw and written raw: no double conversion
      t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 8;
      uniforms.uOrtho!.value = t; resolve(t);
    }, undefined, () => {
      console.warn(`The ground's photo did not load (${orthoUrl}); the ground shows without it.`);
      uniforms.uOrtho!.value = orthoStandIn(); resolve(null);
    });
  });
  return mat;
}

/** GLSL for the materials that draw on the ground beside the terrain (the streets): the shared chunks. */
export const GROUND_SHADING = GROUND_PHOTO ? `${SURFACE_PARS}\n${GROUND_PARS}` : withoutGroundPhoto(`${SURFACE_PARS}\n${GROUND_PARS}`);


/** Patch a structure's or an object's material (Lambert, instanced or not) so it takes the tiers' look: greyed on the
 *  board beyond the easement like the ground under it, at full colour in the easement; `saturation` under 1 also
 *  quiets its colour (the placed objects'). Idempotent: the first patch of a material holds. */
export function patchTierMaterial(material: Material, shared: SurfaceUniforms, saturation = 1, clipToBoard = false): void {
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
      .replace("#include <color_fragment>", `#include <color_fragment>
${clipToBoard ? "if (tierDistances(localOf(vExitWorld)).g > 0.0) discard;" : ""}
diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), diffuseColor.rgb, ${saturation.toFixed(3)});
diffuseColor.rgb = shadeByTier(diffuseColor.rgb, tierDistances(localOf(vExitWorld)));`);
  };
  m.customProgramCacheKey = () => `exit12n-tier-${saturation.toFixed(3)}-${clipToBoard}`;
  m.needsUpdate = true;
}

/** Every material under an object, patched for the tiers' look (the ghost of a placement keeps its own, unpatched). */
export function shadeByTier(root: Object3D, shared: SurfaceUniforms, saturation = 1, clipToBoard = false): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || mesh.userData.ghost) return;
    for (const mat of ([] as Material[]).concat(mesh.material)) patchTierMaterial(mat, shared, saturation, clipToBoard);
  });
}

/** Remove aerial-photo samples from phone terrain and street shaders; the stochastic tiling stays. */
function withoutGroundPhoto(shader: string): string {
  return shader.replace("texture2D(uOrtho, vUv).rgb", "vec3(0.42)")
    .replace(/vec3 detailOf\(vec3 ortho\) \{[^}]+\}/, "vec3 detailOf(vec3 ortho) { return vec3(1.0); }")
    .replace(/vec3 orthoAt\(vec2 p\) \{[\s\S]*?\n\}/, "vec3 orthoAt(vec2 p) { return vec3(0.42); }");
}
