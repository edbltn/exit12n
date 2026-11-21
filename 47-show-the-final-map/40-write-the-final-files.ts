// npx vite-node 47-show-the-final-map/40-write-the-final-files.ts -- --out <folder> [--api <votes API>] [--feed <saved feed.json>]
// Write the files that sit beside the final map's page for the results page (Eric's addendum, 11/21):
//   final-ground.json   the ground the rows are placed on: the origin, the ramp's centrelines (site.json) and the surface
//                       classes on a 2 m grid, rasterized from step 15's surfaces-ground mesh (run-length coded)
//   top-proposals.json  the final map as published: the very function the page and the module run (10), on the feed read
//                       once from the API (GET /submissions, read only) or from a saved copy, with the time it was read
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { decodeTile } from "@show-the-ground/44-lay-the-streets";
import { surfaceMeshSchema } from "@show-the-ground/15-read-the-data-files";
import { finalMapOf, type CoverGrid, type FinalGround, type FinalSubmission } from "./10-choose-the-final-map";
import { asThePageReadsIt, encodeCover } from "./30-share-the-top-proposals";

/** Rows and columns of the cover grid: 2 m cells. */
export const COVER_CELL_M = 2;
/** The classes that are not ground cover: the curbs' upright faces. */
const NOT_COVER = new Set(["curb"]);

/** The surface classes on a grid from step 15's mesh: each cell takes the class of the triangle over its centre (the
 *  last one laid where two overlap, as the renderer draws them). */
export function rasterizeTheSurfaces(dir: string, cellM = COVER_CELL_M): CoverGrid {
  const mesh = surfaceMeshSchema.parse(JSON.parse(readFileSync(join(dir, "surfaces-ground.json"), "utf8")));
  const v16 = gunzipSync(readFileSync(join(dir, `${mesh.vertexFile}.gz`))), i16 = gunzipSync(readFileSync(join(dir, `${mesh.indexFile}.gz`)));
  const vertices = new Int16Array(v16.buffer, v16.byteOffset, v16.byteLength / 2), indices = new Uint16Array(i16.buffer, i16.byteOffset, i16.byteLength / 2);
  const tiles = mesh.tiles.map((t) => decodeTile(t, vertices, indices));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of tiles) for (let i = 0; i < t.position.length; i += 3) {
    const x = t.position[i]!, y = -t.position[i + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  minX = Math.floor(minX / cellM) * cellM; minY = Math.floor(minY / cellM) * cellM;
  const cols = Math.ceil((maxX - minX) / cellM) + 1, rows = Math.ceil((maxY - minY) / cellM) + 1;
  const cells = new Uint8Array(cols * rows).fill(255);
  for (const t of tiles) {
    const P = t.position, I = t.index;
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k]!, b = I[k + 1]!, c = I[k + 2]!;
      const cls = Math.round(t.code[a]!);
      if (NOT_COVER.has(mesh.classes[cls] ?? "")) continue;
      const ax = P[3 * a]!, ay = -P[3 * a + 2]!, bx = P[3 * b]!, by = -P[3 * b + 2]!, cx = P[3 * c]!, cy = -P[3 * c + 2]!;
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-9) continue;
      const c0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - minX) / cellM - 0.5)), c1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx, cx) - minX) / cellM - 0.5));
      const r0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - minY) / cellM - 0.5)), r1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by, cy) - minY) / cellM - 0.5));
      for (let r = r0; r <= r1; r++) {
        const y = minY + (r + 0.5) * cellM;
        for (let q = c0; q <= c1; q++) {
          const x = minX + (q + 0.5) * cellM;
          const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, l3 = 1 - l1 - l2;
          if (l1 >= 0 && l2 >= 0 && l3 >= 0) cells[r * cols + q] = cls;
        }
      }
    }
  }
  return { minX, minY, cellM, cols, rows, classes: mesh.classes, cells };
}

/** The final map's ground from the data in the tree. */
export function theFinalGround(root = "."): FinalGround {
  const site = JSON.parse(readFileSync(join(root, "10-fetch-the-ground/data/site.json"), "utf8")) as { origin: { lat: number; lon: number }; ramp: [number, number][][] };
  return { origin: site.origin, ramp: site.ramp, cover: rasterizeTheSurfaces(join(root, "15-scan-the-structures/data")) };
}

// run as a script (vite-node passes no script path in argv): a test that imports this file sets VITEST
if (!process.env.VITEST) {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt("--out");
  if (!out) { console.error("usage: 40-write-the-final-files.ts --out <folder> [--api <url> | --feed <file>]"); process.exit(2); }
  mkdirSync(out, { recursive: true });
  const ground = theFinalGround();
  const encoded = { origin: ground.origin, ramp: ground.ramp, cover: encodeCover(ground.cover!) };
  writeFileSync(join(out, "final-ground.json"), JSON.stringify(encoded));
  console.log(`final-ground.json: ${ground.cover!.cols} x ${ground.cover!.rows} cells of ${COVER_CELL_M} m, ${encoded.cover.runs.length / 2} runs`);
  const api = opt("--api"), feed = opt("--feed");
  if (api || feed) {
    const at = new Date().toISOString();
    const subs: FinalSubmission[] = asThePageReadsIt(feed ? JSON.parse(readFileSync(feed, "utf8")) : await fetch(`${api!.replace(/\/$/, "")}/submissions`).then((r) => { if (!r.ok) throw new Error(`GET /submissions: ${r.status}`); return r.json(); }));
    const map = finalMapOf(subs, ground);
    writeFileSync(join(out, "top-proposals.json"), JSON.stringify({ at, api: api ?? null, ...map }, null, 1));
    console.log(`top-proposals.json: ${map.rows.length} of ${map.proposals} proposals shown, phase ${map.phase}${map.approximate ? ", approximate" : ""}, read ${at}`);
  }
}
