// The board's edge: the terrain ends at the neighbourhood's outline (40-drape-the-ortho cuts it
// there), and a skirt hangs from that cut down to well below the lowest ground, so the model
// reads as a game board standing in the sky rather than a floating sheet: dark slate with a
// slight vertical gradient, lit a little by which way it faces, with a light rim along its top.
import { BufferAttribute, BufferGeometry, type Color, DoubleSide, Mesh, ShaderMaterial, Vector3 } from "three";
import type { XY } from "./25-mark-the-region";
import { palette, toSun } from "./38-choose-the-palette";
import { rawColor } from "./40-drape-the-ortho";

/** The skirt's look: slate from the palette, a little lighter at the top and darker below, the rim (its depth in metres, colour and opacity). */
export const SKIRT = { top: palette.skirt.top, bottom: palette.skirt.bottom, rimM: 0.6, rim: palette.study.rim, rimAlpha: palette.study.rimAlpha, belowM: 25, stepM: 2, liftM: 0.08 };

/** The skirt's vertices along every ring: a pair (top, bottom) each `stepM` or less along the outline, the top on the
 *  ground (lifted a few centimetres to close the seam with the cut terrain), the bottom at `bottomZ`; each pair's
 *  outward normal is the average of its edges'. World frame: x east, y up, z south. */
export function skirtGeometry(rings: readonly XY[][], heightAt: (x: number, y: number) => number, bottomZ: number, stepM = SKIRT.stepM): BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], drop: number[] = [], idx: number[] = [];
  for (const ring of rings) {
    const n = ring.length;
    if (n < 3) continue;
    let area = 0;
    for (let i = 0; i < n; i++) { const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % n]!; area += ax * by - bx * ay; }
    const out = area > 0 ? 1 : -1; // counter-clockwise: the outside is on the right of each edge
    const pts: [number, number, number, number][] = []; // x, y, outward nx, ny
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % n]!;
      const len = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(len / stepM));
      const nx = (out * (by - ay)) / (len || 1), ny = (-out * (bx - ax)) / (len || 1);
      for (let s = 0; s < steps; s++) pts.push([ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps, nx, ny]);
    }
    const base = pos.length / 3;
    pts.forEach(([x, y, nx, ny], k) => {
      const prev = pts[(k - 1 + pts.length) % pts.length]!;
      const mx = nx + prev[2], my = ny + prev[3], ml = Math.hypot(mx, my) || 1;
      const top = heightAt(x, y) + SKIRT.liftM;
      pos.push(x, top, -y, x, bottomZ, -y);
      nrm.push(mx / ml, 0, -my / ml, mx / ml, 0, -my / ml);
      drop.push(0, top - bottomZ);
    });
    for (let k = 0; k < pts.length; k++) {
      const a = base + 2 * k, b = base + 2 * ((k + 1) % pts.length);
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("normal", new BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute("aDrop", new BufferAttribute(new Float32Array(drop), 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

const VERT = /* glsl */ `
attribute float aDrop;
varying float vDrop; varying vec3 vNormalW;
void main() {
  vDrop = aDrop;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;
const FRAG = /* glsl */ `
uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uRim; uniform float uRimM; uniform float uRimAlpha; uniform float uBelow;
uniform vec3 uSun;
varying float vDrop; varying vec3 vNormalW;
void main() {
  vec3 col = mix(uTop, uBottom, smoothstep(0.0, uBelow, vDrop));
  col *= 0.88 + 0.24 * max(0.0, dot(normalize(vNormalW), normalize(uSun)));
  // the rim: the top uRimM of the wall, never under a pixel, smooth at its foot
  float px = max(fwidth(vDrop), 1e-4);
  float rim = 1.0 - smoothstep(max(uRimM, px) - px, max(uRimM, px), vDrop);
  col = mix(col, uRim, rim * uRimAlpha);
  gl_FragColor = vec4(col, 1.0);
}`;

/** The skirt as one mesh (it casts and takes no shadow, and nothing dims it: the light never changes, 2026-11-03). */
export function edgeTheBoard(rings: readonly XY[][], heightAt: (x: number, y: number) => number, lowestZ: number): Mesh {
  const bottomZ = lowestZ - SKIRT.belowM;
  const mat = new ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, side: DoubleSide,
    uniforms: {
      uTop: { value: rawColor(SKIRT.top) }, uBottom: { value: rawColor(SKIRT.bottom) }, uRim: { value: rawColor(SKIRT.rim) },
      uRimM: { value: SKIRT.rimM }, uRimAlpha: { value: SKIRT.rimAlpha }, uBelow: { value: SKIRT.belowM },
      uSun: { value: new Vector3(...toSun()) },
    },
  });
  const mesh = new Mesh(skirtGeometry(rings, heightAt, bottomZ), mat);
  mesh.name = "skirt";
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** The compact Exit 12N board has no exposed cut wall; other areas retain their existing skirt. */
export function boardSkirtForArea(areaKey: string, rings: readonly XY[][], heightAt: (x: number, y: number) => number, lowestZ: number): Mesh | null {
  return areaKey ? edgeTheBoard(rings, heightAt, lowestZ) : null;
}
