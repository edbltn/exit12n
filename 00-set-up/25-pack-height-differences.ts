// Pack Exit 12N's copied height grids as lossless two-dimensional differences.
// Small differences gzip better than absolute centimetres. The source data and
// Riverside's build stay untouched; metadata names the new wire format.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";

/** Transform only grids reachable from the copied inner grid, after 20 carries them. */
export function packHeightDifferences(folder: string, metaFile = "heights.json", seen = new Set<string>()): void {
  if (seen.has(metaFile)) return;
  seen.add(metaFile);
  const path = join(folder, metaFile);
  const meta = JSON.parse(readFileSync(path, "utf8")) as { width: number; height: number; int16?: { file: string }; coarserFiles?: string[] };
  if (meta.int16 && !meta.int16.file.endsWith(".delta.i16")) {
    const old = join(folder, `${meta.int16.file}.gz`), bytes = gunzipSync(readFileSync(old));
    if (!Number.isInteger(meta.width) || meta.width < 1 || !Number.isInteger(meta.height) || meta.height < 1 || bytes.byteLength !== meta.width * meta.height * 2) throw new Error(`${metaFile}: height dimensions do not match its bytes`);
    const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    // Work backwards so each predictor still reads an unmodified value. Int16
    // wrapping is reversible even at nodata (-32768) and the signed limits.
    for (let i = raw.length - 1; i >= meta.width; i--) raw[i] = raw[i]! - raw[i - meta.width]!;
    for (let row = 0; row < raw.length; row += meta.width) for (let col = meta.width - 1; col > 0; col--) raw[row + col] = raw[row + col]! - raw[row + col - 1]!;
    meta.int16.file = meta.int16.file.replace(/\.i16$/, "") + ".delta.i16";
    writeFileSync(join(folder, `${meta.int16.file}.gz`), gzipSync(new Uint8Array(raw.buffer), { level: 9 }));
    writeFileSync(path, JSON.stringify(meta));
    unlinkSync(old);
  }
  for (const next of meta.coarserFiles ?? []) packHeightDifferences(folder, next, seen);
}
