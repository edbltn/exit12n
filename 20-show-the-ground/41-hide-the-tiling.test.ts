import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HEX_DROP, HEX_INDEX_BIAS, HEX_LEAN, HEX_PER_TILE, HEX_SHARPNESS, HEX_TILING_GLSL, chooseTiling, hexBlend, hexCentre, hexFetches, hexGrid, hexHash, isSoftwareRenderer, tiling, tilingDefines } from "./41-hide-the-tiling";

describe("hexGrid", () => {
  const spots: [number, number][] = [];
  for (let i = 0; i < 400; i++) spots.push([Math.sin(i * 12.9898) * 37.1, Math.cos(i * 78.233) * 41.7]);

  it("gives three weights, none negative, summing to one", () => {
    for (const st of spots) {
      const { w } = hexGrid(st);
      expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 6);
    }
  });

  it("puts each hexagon's centre where its weight is 1 (the point a hexagon turns about)", () => {
    for (const st of spots.slice(0, 50)) {
      for (const v of hexGrid(st).v) {
        const c = hexCentre(v as [number, number]);
        const at = hexGrid([c[0] + 1e-7, c[1] + 1e-7]);
        const i = at.v.findIndex((u) => u[0] === v[0] && u[1] === v[1]);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(at.w[i]!).toBeCloseTo(1, 4);
      }
    }
  });

  it("is continuous: a hex's weight changes smoothly as the point moves, and a hex enters or leaves at weight zero", () => {
    const byHex = (st: [number, number]) => {
      const { w, v } = hexGrid(st);
      return new Map(v.map((h, i) => [`${h[0]},${h[1]}`, w[i]!]));
    };
    for (const [x, y] of spots) {
      const a = byHex([x, y]), b = byHex([x + 1e-4, y + 7e-5]);
      for (const k of new Set([...a.keys(), ...b.keys()])) expect(Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0))).toBeLessThan(2e-3);
    }
  });
});

describe("hexHash", () => {
  it("is the same for the same hex and spreads over [0, 1) in every channel", () => {
    expect(hexHash(3, -7)).toEqual(hexHash(3, -7));
    const all: number[][] = [[], [], []];
    for (let x = -8; x < 8; x++) for (let y = -8; y < 8; y++) hexHash(x, y).forEach((h, i) => all[i]!.push(h));
    for (const ch of all) {
      expect(Math.min(...ch)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ch)).toBeLessThan(1);
      expect(ch.reduce((s, h) => s + h, 0) / ch.length).toBeGreaterThan(0.4);
      expect(ch.reduce((s, h) => s + h, 0) / ch.length).toBeLessThan(0.6);
      // every eighth of the circle gets a turn: no hex orientation is favoured
      const bins = new Set(ch.map((h) => Math.floor(h * 8)));
      expect(bins.size).toBe(8);
    }
    expect(hexHash(0, 0)).not.toEqual(hexHash(1, 0));
    expect(hexHash(0, 1)).not.toEqual(hexHash(1, 0));
  });
});

describe("hexBlend", () => {
  // three independent grain samples around the texture's mean, blended at evenly weighted junctions
  const rand = (() => { let s = 1; return () => ((s = Math.imul(s, 48271) % 2147483647) & 0xffff) / 0x10000; })();
  const mean = 0.47;
  const sample = () => { const g = mean + (rand() - 0.5) * 0.4; return [g, g, g] as [number, number, number]; };
  const sd = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };

  it("keeps the grain's mean and contrast where three hexes meet (no wash to grey)", () => {
    const raw: number[] = [], blended: number[] = [], linear: number[] = [];
    for (let i = 0; i < 4000; i++) {
      const c = [sample(), sample(), sample()] as const;
      raw.push(c[0][0]);
      blended.push(hexBlend([1 / 3, 1 / 3, 1 / 3], c, [mean, mean, mean])[0]);
      linear.push((c[0][0] + c[1][0] + c[2][0]) / 3);
    }
    const avg = blended.reduce((a, b) => a + b, 0) / blended.length;
    expect(avg).toBeCloseTo(mean, 1.5);
    expect(sd(linear) / sd(raw)).toBeLessThan(0.65); // a plain blend washes it out...
    expect(sd(blended) / sd(raw)).toBeGreaterThan(0.85); // ...this one does not
    expect(sd(blended) / sd(raw)).toBeLessThan(1.25);
  });

  it("leaves no visible step on screen where a hexagon is left out (worst-case colours, the grass's gain)", () => {
    // the largest gain from a raw texel to the screen: the grass's blue over its mean (0.19, 40-drape-the-ortho),
    // lawnGrain 0.8 of the way, times the lawn's blue (#a5b787: 0x87 / 255)
    const gain = (1 / 0.19) * 0.8 * (0x87 / 255);
    const c = [[0.05, 0.05, 0.05], [1, 1, 1], [1, 1, 1]] as const;
    // across a hexagon's edge: two hexagons, the third at zero
    let prev = hexBlend([0.5, 0.5, 0], c, [0.5, 0.5, 0.5])[0], worst = 0;
    for (let i = 1; i <= 100_000; i++) { // fine enough that the smooth blend moves far less than a level a step
      const a = 0.5 + (0.5 * i) / 100_000;
      const v = hexBlend([a, 1 - a, 0], c, [0.5, 0.5, 0.5])[0];
      worst = Math.max(worst, Math.abs(v - prev)); prev = v;
    }
    expect(worst * gain).toBeLessThan(1 / 255);
  });

  it("is the sample itself well inside a hex", () => {
    const c = [[0.3, 0.4, 0.5], [0.9, 0.9, 0.9], [0.1, 0.1, 0.1]] as const;
    const out = hexBlend([0.98, 0.01, 0.01], c, [0.5, 0.5, 0.5]);
    out.forEach((v, i) => expect(v).toBeCloseTo(c[0][i]!, 2));
  });
});

describe("the cost", () => {
  const ws: [number, number, number][] = [];
  for (let i = 0; i < 300; i++) for (let j = 0; j < 300; j++) ws.push(hexGrid([i / 97.3, j / 101.7]).w);

  it("fetches 1.5 hexagons or fewer on average, one on more than half the ground (check 12 timed out at about three)", () => {
    const n = ws.map(hexFetches);
    expect(n.reduce((a, b) => a + b, 0) / n.length).toBeLessThan(1.5);
    expect(n.filter((k) => k === 1).length / n.length).toBeGreaterThan(0.5);
  });

  it("stays continuous on screen across real hexagons, corners included (worst-case colours, the grass's gain)", () => {
    const gain = (1 / 0.19) * 0.8 * (0x87 / 255);
    // each hexagon black or white by its hash: the largest contrast a texel can have
    const colourOf = (v: [number, number]) => { const g = hexHash(v[0], v[1])[0] < 0.5 ? 0.02 : 0.98; return [g, g, g] as const; };
    const at = (st: [number, number]) => { const { w, v } = hexGrid(st); return hexBlend(w, [colourOf(v[0]!), colourOf(v[1]!), colourOf(v[2]!)], [0.5, 0.5, 0.5])[0]; };
    const step = 2e-5; // tiles: a pixel's footprint at the closest zoom is ~3e-3, so this is far finer than a pixel
    let worst = 0;
    for (const [x0, y0, dx, dy] of [[0.013, 0.37, 1, 0], [0.2, 0.011, 0.6, 0.8], [3.1, -2.2, -0.31, 0.95]] as const) {
      let prev = at([x0, y0]);
      for (let i = 1; i < 150_000; i++) {
        const v = at([x0 + dx * i * step, y0 + dy * i * step]);
        worst = Math.max(worst, Math.abs(v - prev)); prev = v;
      }
    }
    expect(worst * gain).toBeLessThan(1 / 255);
  });
});

describe("the shaders", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

  it("sample every tiling texture through the hex tiling, none with a plain tiled fetch", () => {
    for (const f of ["./40-drape-the-ortho.ts", "./44-lay-the-streets.ts"]) {
      expect(read(f)).not.toMatch(/texture2D\(\s*uTex(Asphalt|Concrete|Grass|Litter)/);
    }
    for (const t of ["uTexAsphalt", "uTexConcrete"]) expect(read("./44-lay-the-streets.ts")).toMatch(new RegExp(`tiled\\(${t},`));
    for (const t of ["uTexGrass", "uTexLitter"]) expect(read("./40-drape-the-ortho.ts")).toMatch(new RegExp(`tiled\\(${t},`));
  });

  it("carry the same grid, hash and blend constants as the TypeScript mirror the tests check", () => {
    const g = HEX_TILING_GLSL, src = read("./41-hide-the-tiling.ts"), mirror = src.slice(0, src.indexOf("export const HEX_TILING_GLSL"));
    for (const c of ["-0.57735027", "1.15470054", "0.8660254", "0x7feb352d", "0x846ca68b", "0x9e3779b9", "0x632be5ab"]) {
      expect(g).toContain(c);
      expect(mirror).toContain(c); // and the mirror uses it too
    }
    for (const x of [HEX_PER_TILE, HEX_LEAN, HEX_DROP]) expect(g).toContain(x.toFixed(8));
    expect(g).toContain(`w^${HEX_SHARPNESS}, by squaring`);
    expect(g.split("sharp *= sharp;").length - 1).toBe(Math.log2(HEX_SHARPNESS));
    expect(g).toContain(`uvec2(v + ${HEX_INDEX_BIAS})`);
    // the shift amounts of lowbias32, in order
    expect(g).toMatch(/n \^= n >> 16u; n \*= 0x7feb352du; n \^= n >> 15u; n \*= 0x846ca68bu; n \^= n >> 16u;/);
    // the vertices in the same order as their weights: (s, s), (s, 1 - s), (1 - s, s)
    expect(g).toMatch(/v1 = b \+ ivec2\(si, si\), v2 = b \+ ivec2\(si, 1 - si\), v3 = b \+ ivec2\(1 - si, si\)/);
    expect(g).toMatch(/w = max\(vec3\(-t\.z \* s2, s - t\.y \* s2, s - t\.x \* s2\), 0\.0\)/);
    expect(g).toMatch(/centre = vec2\(float\(v\.x\), 0\.5 \* float\(v\.x\) \+ 0\.8660254 \* float\(v\.y\)\)/);
  });

  it("take the gradients before the per-hex turn (textureGrad), never an implicit-derivative fetch inside a hex", () => {
    expect(HEX_TILING_GLSL).toMatch(/textureGrad\(/);
    // the hexagons' own code; the plain fallback for a software renderer (in tiled()'s #else) is a plain fetch on purpose
    expect(HEX_TILING_GLSL.slice(0, HEX_TILING_GLSL.indexOf("vec3 tiled("))).not.toMatch(/texture2D\(|texture\(/);
  });
});

describe("the software renderer's fallback", () => {
  it("knows a software rasterizer by its renderer string, and a GPU by its", () => {
    for (const r of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)", "Google SwiftShader",
      "llvmpipe (LLVM 15.0.7, 256 bits)", "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)", "Software Rasterizer"]) expect(isSoftwareRenderer(r)).toBe(true);
    for (const r of ["ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max, Unspecified Version)", "Apple GPU", "Mali-G78", "Adreno (TM) 740",
      "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)", "WebKit WebGL", ""]) expect(isSoftwareRenderer(r)).toBe(false);
    expect(isSoftwareRenderer(null)).toBe(false); // a masked renderer string: assume a GPU
  });

  it("hex-tiles on a GPU, tiles plainly on a software renderer, and ?tiling= overrides either way", () => {
    const gpu = "ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Max)", sw = "Google SwiftShader";
    expect(chooseTiling(gpu, null)).toBe("hex");
    expect(chooseTiling(sw, null)).toBe("plain");
    expect(chooseTiling(sw, "hex")).toBe("hex");
    expect(chooseTiling(gpu, "plain")).toBe("plain");
    expect(chooseTiling(gpu, "nonsense")).toBe("hex");
  });

  it("gives the ground's materials the hex define only while hex tiling is chosen", () => {
    const was = tiling.mode;
    try {
      tiling.mode = "hex"; expect(tilingDefines()).toEqual({ EXIT12N_HEX_TILING: "" });
      tiling.mode = "plain"; expect(tilingDefines()).toEqual({});
    } finally { tiling.mode = was; }
  });

  it("falls back to the plain tiled fetch (main's look and cost) without the define, and both ground materials take it", () => {
    expect(HEX_TILING_GLSL).toMatch(/#ifdef EXIT12N_HEX_TILING\s+return hexTexture\(tex, mean, p \/ metres, dpdx \/ metres, dpdy \/ metres\);\s+#else\s+return texture2D\(tex, p \/ metres\)\.rgb;/);
    const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    expect(read("./40-drape-the-ortho.ts")).toMatch(/new ShaderMaterial\(\{[^}]*defines: tilingDefines\(\)/);
    expect(read("./44-lay-the-streets.ts")).toMatch(/defines: lines \? \{\} : tilingDefines\(\)/);
    expect(read("./00-show-the-ground.ts")).toMatch(/tiling\.mode = chooseTiling\(/);
  });
});
