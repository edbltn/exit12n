import { afterEach, describe, expect, it, vi } from "vitest";

// The loader stands in for the network: `outcome` says whether the next ortho arrives or fails.
const loader = vi.hoisted(() => ({ outcome: "fail" as "fail" | "ok", calls: 0, photo: true }));
vi.mock("three", async (importOriginal) => {
  const three = await importOriginal<typeof import("three")>();
  class TextureLoader {
    load(_url: string, onLoad: (t: InstanceType<typeof three.Texture>) => void, _p: unknown, onError: (e: unknown) => void) {
      loader.calls++;
      queueMicrotask(() => (loader.outcome === "ok" ? onLoad(new three.Texture()) : onError({ type: "error" })));
    }
  }
  return { ...three, TextureLoader };
});

vi.mock("./15-read-the-data-files", async (original) => ({ ...await original<typeof import("./15-read-the-data-files")>(), get GROUND_PHOTO() { return loader.photo; } }));

const { terrainMaterial } = await import("./40-drape-the-ortho");
type Shared = Parameters<typeof terrainMaterial>[1]["shared"];

describe("terrainMaterial's ortho", () => {
  afterEach(() => vi.restoreAllMocks());
  const make = () => terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0, 0, 1, 1] });

  it("resolves to the texture when it loads", async () => {
    loader.outcome = "ok";
    const mat = make();
    const t = await mat.ready;
    expect(t).not.toBeNull();
    expect(mat.uniforms.uOrtho!.value).toBe(t);
  });

  it("resolves to null when it fails (no rejection), says the URL once, and keeps a lawn-coloured stand-in", async () => {
    loader.outcome = "fail";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mat = make();
    await expect(mat.ready).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("data/ortho-web.jpg");
    expect(String(warn.mock.calls[0]![0])).not.toContain("[object");
    expect(mat.uniforms.uOrtho!.value).not.toBeNull();
  });
});

it("reads no heat layer: nothing paints one since the hotspots went (2026-11-21)", () => {
  const mat = terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0, 0, 1, 1] });
  expect(mat.fragmentShader).not.toContain("uHeat");
});

it("reads the cut mask's one channel", () => {
  const mat = terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0, 0, 1, 1] });
  expect(mat.fragmentShader).toContain("texture2D(uCut, uv).r > 0.5");
});

it("keeps terrain faces unchanged on Exit 12N and Riverside", () => {
  const mat = terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0, 0, 1, 1] });
  expect(mat.fragmentShader).not.toContain("cutEdgeWall");
});

it("clips bridge fragments to the board without changing ordinary structure materials", async () => {
  const { MeshLambertMaterial } = await import("three");
  const { patchTierMaterial } = await import("./40-drape-the-ortho");
  const shader = () => ({ uniforms: {}, vertexShader: "#include <common>\n#include <begin_vertex>", fragmentShader: "#include <common>\n#include <color_fragment>" });
  const bridge = new MeshLambertMaterial(), regular = new MeshLambertMaterial();
  patchTierMaterial(bridge, {} as Shared, 1, true); patchTierMaterial(regular, {} as Shared);
  const a = shader(), b = shader();
  bridge.onBeforeCompile(a as never, {} as never); regular.onBeforeCompile(b as never, {} as never);
  expect(a.fragmentShader).toContain("if (tierDistances(localOf(vExitWorld)).g > 0.0) discard;");
  expect(b.fragmentShader).not.toContain("if (tierDistances(localOf(vExitWorld)).g > 0.0) discard;");
  expect(bridge.customProgramCacheKey()).not.toBe(regular.customProgramCacheKey());
});

it("omits photo loading and photo sampling on the phone, while retaining tiled grain", async () => {
  loader.photo = false; loader.calls = 0;
  try {
    const mat = terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0,0,1,1] });
    await mat.ready;
    expect(loader.calls).toBe(0);
    expect(mat.fragmentShader).not.toContain("texture2D(uOrtho");
    expect(mat.fragmentShader).not.toContain("texture2D(uDetailFine");
    expect(mat.fragmentShader).toContain("tiled(uTexGrass");
    expect(mat.fragmentShader).toContain("tiled(uTexLitter");
  } finally { loader.photo = true; }
});
it("uses real edge distances outside the field, avoiding false cyan antialiased lines", () => {
  const mat = terrainMaterial("data/ortho-web.jpg", { shared: {} as Shared, uvBounds: [0,0,1,1] });
  expect(mat.fragmentShader).not.toContain("return vec2(1e5)");
  expect(mat.fragmentShader).toContain("return vec2(exactSigned(p, uEaseStart, uEaseSegs), exactSigned(p, 0, uHoodSegs))");
});

it("makes none of the overlay's layers itself: each is made by what first paints it (an empty layer was 14 MB on a phone)", async () => {
  const { surfaceUniforms } = await import("./40-drape-the-ortho");
  const { Overlay } = await import("./45-paint-the-overlay");
  const { Region } = await import("./25-mark-the-region");
  const region = new Region([[[0, 0], [10, 0]]], [[[40, -5], [60, -5], [60, 5], [40, 5]]], [[[-50, -50], [150, -50], [150, 50], [-50, 50]]]);
  const overlay = new Overlay([-60, -60, 160, 60], 2048);
  const u = surfaceUniforms(overlay, region, [-50, -50, 50, 50], [-60, -60, 160, 60]);
  expect(overlay.layers.size).toBe(0);
  for (const k of ["uDraw", "uDrawWide", "uFeat", "uCut"] as const) expect(u[k].value).toBe(Overlay.blank);
});
