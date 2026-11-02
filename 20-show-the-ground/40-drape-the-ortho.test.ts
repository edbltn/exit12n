import { afterEach, describe, expect, it, vi } from "vitest";

// The loader stands in for the network: `outcome` says whether the next ortho arrives or fails.
const loader = vi.hoisted(() => ({ outcome: "fail" as "fail" | "ok" }));
vi.mock("three", async (importOriginal) => {
  const three = await importOriginal<typeof import("three")>();
  class TextureLoader {
    load(_url: string, onLoad: (t: InstanceType<typeof three.Texture>) => void, _p: unknown, onError: (e: unknown) => void) {
      queueMicrotask(() => (loader.outcome === "ok" ? onLoad(new three.Texture()) : onError({ type: "error" })));
    }
  }
  return { ...three, TextureLoader };
});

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
