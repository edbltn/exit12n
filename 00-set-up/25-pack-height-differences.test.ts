import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { packHeightDifferences } from "./25-pack-height-differences";
import { restoreHeightDifferences } from "../20-show-the-ground/21-restore-height-differences";

function roundTrip(raw: Int16Array, width: number) {
  const root = mkdtempSync(join(tmpdir(), "x12-heights-"));
  try {
    const folder = join(root, "10-fetch-the-ground/data"); mkdirSync(folder, { recursive: true });
    const meta = { width, height: raw.length / width, int16: { file: "heights.i16", scale: 0.01, offset: 0, noData: -32768 } };
    writeFileSync(join(folder, "heights.json"), JSON.stringify(meta));
    writeFileSync(join(folder, "heights.i16.gz"), gzipSync(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)));
    packHeightDifferences(folder);
    const packed = JSON.parse(readFileSync(join(folder, "heights.json"), "utf8"));
    expect(packed.int16.file).toBe("heights.delta.i16");
    expect(existsSync(join(folder, "heights.i16.gz"))).toBe(false);
    const bytes = gunzipSync(readFileSync(join(folder, packed.int16.file + ".gz")));
    const decoded = restoreHeightDifferences(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), width);
    expect(Buffer.from(decoded.buffer).equals(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength))).toBe(true);
    expect(packed).toEqual({ ...meta, int16: { ...meta.int16, file: "heights.delta.i16" } });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

describe("lossless height differences", () => {
  it("restores rows, negative heights, nodata and signed overflow exactly", () => {
    roundTrip(new Int16Array([32767, -32768, -123, 0, 45, -32768, 32767, 18, -33, 440, 440, 1]), 4);
    roundTrip(new Int16Array([100, -200, 32767, -32768]), 1);
    roundTrip(new Int16Array([-32768]), 1);
  });
  it("preserves all 2,051,456 source height samples", () => {
    const bytes = gunzipSync(readFileSync(new URL("../10-fetch-the-ground/data/heights.i16.gz", import.meta.url)));
    roundTrip(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), 1457);
  });
});
