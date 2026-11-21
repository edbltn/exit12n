import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { packJsonData } from "./26-pack-json-data";

it("adds lossless JSON transport copies without changing originals or other files", () => {
  const root = mkdtempSync(join(tmpdir(), "x12-json-"));
  try {
    const bytes = Buffer.from('{ "name": "Saint Clair — 桜", "n": -0.0123456789 }\n');
    writeFileSync(join(root, "region.json"), bytes);
    writeFileSync(join(root, "heights.i16.gz"), "binary");
    mkdirSync(join(root, "other-area"));
    writeFileSync(join(root, "other-area/region.json"), bytes);
    packJsonData(root);
    expect(gunzipSync(readFileSync(join(root, "region.json.gz")))).toEqual(bytes);
    expect(readFileSync(join(root, "region.json"))).toEqual(bytes);
    expect(existsSync(join(root, "heights.i16.gz.gz"))).toBe(false);
    expect(existsSync(join(root, "other-area/region.json.gz"))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
