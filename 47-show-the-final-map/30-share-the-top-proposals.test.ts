import { describe, expect, it } from "vitest";
import { asThePageReadsIt, decodeGround, encodeCover, topProposals } from "./30-share-the-top-proposals";
import { finalMapOf, type CoverGrid, type FinalSubmission } from "./10-choose-the-final-map";

const place = (id: string, x: number, createdAt: number, plus: number): FinalSubmission => ({
  id, kind: "point", typeId: "add-seating", label: `seat ${id}`, shape: "circle", widthM: 10, coords: [[x, 0, 0]], createdAt, votes: Array.from({ length: plus }, (_, i) => ({ voterId: `u${i}`, dir: 1 })),
});

describe("final/top-proposals.js", () => {
  it("reads GET /submissions only and returns the page's own selection", async () => {
    // as production serves them (every field the page's schema reads)
    const full = (p: FinalSubmission) => ({ ...p, color: "#888888", waypoints: null, authorId: "x", note: null, rotationDeg: 0, lengthM: null, othersVoted: false, forkedFrom: null, existing: null, from: null });
    const subs = [place("a", 0, 1, 1), place("b", 4, 2, 2), place("c", 100, 3, 1)].map(full);
    const asked: string[] = [];
    const fake = (async (url: string | URL | Request, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${String(url)}`);
      return new Response(JSON.stringify(subs), { status: 200 });
    }) as typeof fetch;
    const got = await topProposals({ api: "https://api.test/api/", ground: null, fetch: fake });
    expect(asked).toEqual(["GET https://api.test/api/submissions"]);
    expect(got.selected).toEqual(finalMapOf(asThePageReadsIt(subs)).selected);
    expect(got.rows.map((r) => r.id).sort()).toEqual(["b", "c"]);
    expect(got).toMatchObject({ api: "https://api.test/api", placed: false });
  });

  it("keeps the cover grid through its run-length coding", () => {
    const cells = new Uint8Array([255, 255, 0, 0, 0, 3, 255, 1, 1, 1, 1, 255]);
    const grid: CoverGrid = { minX: -2, minY: -4, cellM: 2, cols: 4, rows: 3, classes: ["roadbed", "sidewalk", "x", "lawn"], cells };
    const enc = encodeCover(grid);
    expect(enc.runs).toEqual([255, 2, 0, 3, 3, 1, 255, 1, 1, 4, 255, 1]);
    const back = decodeGround({ origin: { lat: 1, lon: 2 }, ramp: [], cover: enc });
    expect([...back.cover!.cells]).toEqual([...cells]);
    expect(() => decodeGround({ origin: { lat: 1, lon: 2 }, ramp: [], cover: { ...enc, runs: [0, 3] } })).toThrow(/3 cells/);
  });
});
