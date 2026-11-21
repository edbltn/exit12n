import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { missingRequiredFiles } from "../00-set-up/20-carry-the-data";
import { downloadEarly, fetchBinary, fetchJson, groundFileList } from "./15-read-the-data-files";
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
