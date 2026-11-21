import { gzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
async function loader(prod = true, area = "") {
  vi.resetModules(); vi.stubEnv("PROD", prod); vi.stubEnv("VITE_AREA", area);
  return import("./15-read-the-data-files");
}
const schema = z.object({ name: z.string(), height: z.number() });
const value = { name: "Saint Clair — 桜", height: -0.0123456789 };
it("inflates early metadata before its reader and preserves every JSON value", async () => {
  const m = await loader();
  const fetcher = vi.fn(async () => new Response(gzipSync(JSON.stringify(value)))); vi.stubGlobal("fetch", fetcher);
  const url = m.GROUND_DATA_URL + "heights.json";
  const early = await m.downloadEarly(url, "high");
  expect(JSON.parse(new TextDecoder().decode(early.bytes))).toEqual(value);
  expect(await m.fetchJson(url, schema)).toEqual(value);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(url + ".gz", { priority: "high" });
});
it("inflates unprefetched files and accepts a host that already decompressed them", async () => {
  const m = await loader();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(gzipSync(JSON.stringify(value))))
    .mockResolvedValueOnce(new Response(JSON.stringify(value)));
  vi.stubGlobal("fetch", fetcher);
  for (const file of ["decks.json", "piers.json"]) {
    const url = m.SCAN_DATA_URL + file;
    expect(await m.fetchJson(url, schema)).toEqual(value);
    expect(fetcher).toHaveBeenLastCalledWith(url + ".gz", undefined);
  }
});
it("preserves missing-file handling and retries failed shared downloads", async () => {
  const m = await loader();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response("missing", { status: 404 }))
    .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    .mockResolvedValueOnce(new Response(gzipSync(JSON.stringify(value))));
  vi.stubGlobal("fetch", fetcher);
  expect(await m.fetchOptionalJson(m.SCAN_DATA_URL + "piers.json", schema)).toBeNull();
  const url = m.groundViewUrl("site.json");
  await expect(m.fetchJson(url, schema)).rejects.toThrow("503");
  expect(await m.fetchJson(url, schema)).toEqual(value);
  expect(await m.fetchJson(url, schema)).toEqual(value);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it.each([[false, ""], [true, "riverside-85-120"]])("keeps plain JSON for dev or another area: %s %s", async (prod, area) => {
  const m = await loader(prod, area);
  const fetcher = vi.fn(async () => new Response(JSON.stringify(value))); vi.stubGlobal("fetch", fetcher);
  const url = m.GROUND_DATA_URL + "region.json";
  expect(await m.fetchJson(url, schema)).toEqual(value);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(url);
});
it("does not rewrite API requests or build-update checks", async () => {
  const m = await loader();
  const fetcher = vi.fn(async () => new Response(JSON.stringify(value))); vi.stubGlobal("fetch", fetcher);
  for (const url of ["/api/state.json", "/build.json"]) {
    expect(await m.fetchJson(url, schema)).toEqual(value);
    expect(fetcher).toHaveBeenLastCalledWith(url);
  }
});
it("restores the prefetched production street bytes before the mesh reader", async () => {
  const m = await loader();
  const raw = new Uint8Array([0, 128, 255, 127, 255, 255, 12, 0, 0, 0, 253, 255, 244, 1, 6, 0]);
  const planes = new Uint8Array(raw.length);
  for (let lane = 0; lane < 8; lane++) for (let i = 0; i < 2; i++) planes[lane * 2 + i] = raw[i * 8 + lane]!;
  const fetcher = vi.fn(async () => new Response(gzipSync(planes))); vi.stubGlobal("fetch", fetcher);
  const url = m.SCAN_DATA_URL + "surfaces-ground.planes.i16";
  await m.downloadEarly(url + ".gz");
  expect(new Uint8Array(await m.fetchBinary(url))).toEqual(raw);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
