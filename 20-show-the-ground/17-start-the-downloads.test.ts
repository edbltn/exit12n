import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { missingRequiredFiles } from "../00-set-up/20-carry-the-data";
import { downloadEarly, fetchBinary, fetchJson, groundFileList, groundViewUrl, SCAN_DATA_URL } from "./15-read-the-data-files";
import { GROUND_FILES, SCAN_FILES } from "./17-start-the-downloads";

afterEach(() => { vi.unstubAllGlobals(); });

describe("the early list", () => {
  it("names only files a build carries (an early download of a file that is not there would be a 404 in the console)", () => {
    // with nothing on disk, the build's own list of the files it must carry comes back whole
    const carried = new Set(missingRequiredFiles(() => false, "riverside-85-120"));
    for (const f of SCAN_FILES) expect(carried, f).toContain(`15-scan-the-structures/data/riverside-85-120/${f}`);
    for (const f of groundFileList("riverside-85-120")) expect(carried, f).toContain(`10-fetch-the-ground/data/riverside-85-120/${f}`);
    const exit = new Set(missingRequiredFiles(() => false, ""));
    for (const f of GROUND_FILES) expect(exit, f).toContain(`10-fetch-the-ground/data/${f}`);
  });
});

describe("downloadEarly", () => {
  it("shares immutable site bytes across concurrent startup readers without sharing parsed objects", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ n: 1 }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const url = groundViewUrl("site.json"), schema = z.object({ n: z.number() });
    void downloadEarly(url);
    const [a, b] = await Promise.all([fetchJson(url, schema), fetchJson(url, schema)]);
    a.n = 9;
    expect(b.n).toBe(1);
    expect((await fetchJson(url, schema)).n).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shares repeated street reads even when the first reader beats prefetch", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ n: 2 }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const url = groundViewUrl("streets.json"), schema = z.object({ n: z.number() });
    expect(await fetchJson(url, schema)).toEqual({ n: 2 });
    expect(await fetchJson(url, schema)).toEqual({ n: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a failed shared static file instead of retaining its error", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockImplementation(async () => new Response(JSON.stringify({ n: 3 }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const url = SCAN_DATA_URL + "scan.json", schema = z.object({ n: z.number() });
    await expect(fetchJson(url, schema)).rejects.toThrow("503");
    expect(await fetchJson(url, schema)).toEqual({ n: 3 });
    expect(await fetchJson(url, schema)).toEqual({ n: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives the renderer and picker separate copies of one tree download", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal("fetch", fetchMock);
    const url = SCAN_DATA_URL + "trees.i16";
    const a = new Uint8Array(await fetchBinary(url)); a[0] = 99;
    expect([...new Uint8Array(await fetchBinary(url))]).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is the one download a reader joins; a second read asks again", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ n: 1 }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const schema = z.object({ n: z.number() });
    void downloadEarly("/data/a.json", "high");
    expect(await fetchJson("/data/a.json", schema)).toEqual({ n: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await fetchJson("/data/a.json", schema)).toEqual({ n: 1 }); // a reload or another step: fresh, not the early bytes
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to asking again when the early download failed", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { calls++; if (calls === 1) throw new Error("offline"); return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "application/octet-stream" } }); }));
    void downloadEarly("/data/b.i16.gz").catch(() => {});
    const bytes = new Uint8Array(await fetchBinary("/data/b.i16"));
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(calls).toBe(2);
  });
});

describe("the second download wave", () => {
  it.each([[true, false], [false, false], [false, true]])("starts when heights arrive; photo=%s production=%s", async (photo, prod) => {
    vi.resetModules();
    vi.stubEnv("VITE_AREA", ""); vi.stubEnv("PROD", prod);
    vi.useFakeTimers();
    let photos = 0;
    vi.stubGlobal("Image", class { constructor() { photos++; } crossOrigin = ""; src = ""; onload = null; onerror = null; });
    let finishHeights!: () => void;
    const heightsPending = new Promise<void>((resolve) => { finishHeights = resolve; });
    const download = vi.fn(async (url: string) => {
      if (url.endsWith("heights.delta.i16.gz")) await heightsPending;
      return { status: 200, statusText: "OK", type: "application/json", bytes: new TextEncoder().encode(JSON.stringify(url.endsWith("heights.json") ? { int16: { file: "heights.delta.i16" }, orthoFile: "ortho.jpg" } : {})).buffer };
    });
    vi.doMock("./15-read-the-data-files", () => ({ COMPACT_STARTUP: true, GROUND_PHOTO: photo, GROUND_DATA_URL: "/ground/", SCAN_DATA_URL: "/scan/", downloadEarly: download, groundFileList: () => ["region.json", "site-view.json"] }));
    vi.doMock("./42-texture-the-surfaces", () => ({ startTheTextures: () => {} }));
    vi.doMock("./55-raise-the-structures", () => ({ startTheTreeModels: () => {} }));
    try {
      const { startTheDownloads } = await import("./17-start-the-downloads");
      startTheDownloads();
      // Flush promise reactions without advancing the 8-second safety timer.
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect(download.mock.calls.some(([url]) => url === "/scan/surfaces-ground.i16.gz")).toBe(false);
      finishHeights();
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect(download.mock.calls.some(([url]) => url === `/scan/surfaces-ground${prod ? ".planes" : ""}.i16.gz`)).toBe(true);
      expect(photos).toBe(photo ? 1 : 0);
    } finally {
      vi.useRealTimers(); vi.unstubAllEnvs();
      vi.doUnmock("./15-read-the-data-files"); vi.doUnmock("./42-texture-the-surfaces"); vi.doUnmock("./55-raise-the-structures"); vi.resetModules();
    }
  });
});
