import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { areaForks, areaKeys, interfaceForks } from "./35-keep-one-map-library";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

describe("one library draws every area's map", () => {
  it("the tree has no area-specific copy of any map, ground or texture module", () => {
    expect(areaKeys(ROOT)).toContain("riverside-85-120");
    expect(areaForks(ROOT)).toEqual([]);
  });

  it("the interface (camera, controls, panels, cards, top bar, instructions) is one: no stylesheet rule keyed to an area, and only the listed files read the area", () => {
    expect(interfaceForks(ROOT)).toEqual([]);
  });

  it("the ground, texture and shader modules never read the area setting, so both areas build them from the same source", () => {
    // 41-hide-the-tiling and the surfaces' shaders are what Exit 12N's ground textures run through; no area can reach them
    const forks = areaForks(ROOT);
    for (const f of ["30-shape-the-terrain", "32-edge-the-board", "38-choose-the-palette", "40-drape-the-ortho", "41-hide-the-tiling", "42-texture-the-surfaces", "44-lay-the-streets", "45-paint-the-overlay", "54-shape-the-slabs", "56-raise-the-trees", "57-raise-the-buildings"]) {
      expect(existsSync(join(ROOT, "20-show-the-ground", `${f}.ts`)), `${f} exists`).toBe(true);
      expect(forks.filter((x) => x.startsWith(`20-show-the-ground/${f}`)), f).toEqual([]);
    }
  });

  it("both areas take 41-hide-the-tiling's choice the same way: it is made from the renderer and the page's ?tiling= alone", async () => {
    const t = await import("../20-show-the-ground/41-hide-the-tiling");
    expect(t.chooseTiling.length).toBe(2); // (renderer, override): no third input an area could be passed through
    for (const r of ["ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)", "Google SwiftShader", "llvmpipe (LLVM 15.0.7, 256 bits)", null]) {
      for (const o of [null, "hex", "plain"]) expect(t.chooseTiling(r, o)).toBe(t.chooseTiling(r, o)); // a pure function of its two inputs
    }
    expect(t.chooseTiling("Google SwiftShader", null)).toBe("plain");
    expect(t.chooseTiling("Google SwiftShader", "hex")).toBe("hex");
    expect(t.chooseTiling("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)", null)).toBe("hex");
  });

  describe("and it would notice a fork", () => {
    const tree = (files: Record<string, string>) => {
      const root = mkdtempSync(join(tmpdir(), "forks-"));
      mkdirSync(join(root, "10-fetch-the-ground", "areas"), { recursive: true });
      writeFileSync(join(root, "10-fetch-the-ground", "areas", "riverside-85-120.json"), "{}");
      for (const [p, t] of Object.entries(files)) { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), t); }
      return root;
    };
    const big = "const shader = `" + "vec3 grass(vec2 p) { return vec3(0.3, 0.5, 0.2) * p.x; }\n".repeat(20) + "`;\n";
    it("a module copied for an area", () => {
      const r = tree({ "20-show-the-ground/40-drape-the-ortho.ts": big, "20-show-the-ground/40-drape-the-riverside.ts": big });
      const found = areaForks(r);
      expect(found.some((f) => /40-drape-the-riverside\.ts: a file named for the area/.test(f))).toBe(true);
      expect(found.some((f) => /a copy of/.test(f))).toBe(true);
    });
    it("a map module that names the area or reads the setting", () => {
      const r = tree({ "20-show-the-ground/44-lay-the-streets.ts": "if (key === 'riverside-85-120') tint();\n", "20-show-the-ground/41-hide-the-tiling.ts": "const a = readTheArea(); // VITE_AREA\n" });
      const found = areaForks(r);
      expect(found.some((f) => /44-lay-the-streets\.ts: names the area riverside-85-120/.test(f))).toBe(true);
      expect(found.some((f) => /41-hide-the-tiling\.ts: reads the area setting/.test(f))).toBe(true);
    });
    it("an interface rule keyed to the area, or a control that reads it", () => {
      const r = tree({
        "20-show-the-ground/90-style-the-page.css": "body[data-area] .tool { height: 52px; }\n",
        "30-draw-proposals/70-offer-a-shortcut.ts": "import { AREA } from \"@show-the-ground/12-know-the-area\";\nif (AREA) hide();\n",
        "05-start-the-app.ts": "import { AREA } from \"@show-the-ground/12-know-the-area\";\n",
      });
      const found = interfaceForks(r);
      expect(found.some((f) => /90-style-the-page\.css: a rule keyed to the area/.test(f))).toBe(true);
      expect(found.some((f) => /70-offer-a-shortcut\.ts: reads the area/.test(f))).toBe(true);
      expect(found.some((f) => /05-start-the-app/.test(f))).toBe(false); // the page's title and logo: listed
    });
    it("a clean tree is clean, and the files that may read the area do", () => {
      const r = tree({ "20-show-the-ground/40-drape-the-ortho.ts": big, "20-show-the-ground/12-know-the-area.ts": "export const AREA_KEY = import.meta.env.VITE_AREA;\n" });
      expect(areaForks(r)).toEqual([]);
    });
  });
});
