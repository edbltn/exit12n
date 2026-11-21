import { readFileSync, mkdtempSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { packStreetBuffers } from "./27-pack-street-buffers";
import { restoreStreetBuffers, streetWireName } from "../20-show-the-ground/22-restore-street-buffers";

it("restores all bytes of the actual ground and line vertex/index buffers", () => {
  const root = mkdtempSync(join(tmpdir(), "x12-streets-"));
  try {
    for (const layer of ["ground", "lines"]) {
      const metaFile = `surfaces-${layer}.json`;
      const original = JSON.parse(readFileSync(new URL(`../15-scan-the-structures/data/${metaFile}`, import.meta.url), "utf8"));
      writeFileSync(join(root, metaFile), JSON.stringify(original));
      const raw = new Map<string, Buffer>();
      for (const field of ["vertexFile", "indexFile"]) {
        const file = original[field] as string;
        copyFileSync(new URL(`../15-scan-the-structures/data/${file}.gz`, import.meta.url), join(root, file + ".gz"));
        raw.set(field, gunzipSync(readFileSync(join(root, file + ".gz"))));
      }
      packStreetBuffers(root, [metaFile]);
      const packed = JSON.parse(readFileSync(join(root, metaFile), "utf8"));
      for (const field of ["vertexFile", "indexFile"]) {
        expect(packed[field]).toBe(streetWireName(original[field]));
        const bytes = gunzipSync(readFileSync(join(root, packed[field] + ".gz")));
        const restored = restoreStreetBuffers(new Uint8Array(bytes), field === "vertexFile" ? 8 : 2);
        expect(Buffer.from(restored).equals(raw.get(field)!)).toBe(true);
      }
      expect({ ...packed, vertexFile: original.vertexFile, indexFile: original.indexFile }).toEqual(original);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("rejects an incomplete vertex before publishing a packed file", () => {
  const root = mkdtempSync(join(tmpdir(), "x12-bad-street-"));
  try {
    writeFileSync(join(root, "surfaces-ground.json"), JSON.stringify({ vertexFile: "surfaces-ground.i16", indexFile: "surfaces-ground.u16" }));
    writeFileSync(join(root, "surfaces-ground.i16.gz"), gzipSync(new Uint8Array(7)));
    expect(() => packStreetBuffers(root, ["surfaces-ground.json"])).toThrow(/length/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
