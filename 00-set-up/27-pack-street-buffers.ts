// Group matching street-buffer bytes before gzip, losslessly. Rewrite only the copied
// production files and their filenames; source geometry and other areas stay unchanged.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { streetWireName } from "../20-show-the-ground/22-restore-street-buffers";

export function packStreetBuffers(folder: string, files = ["surfaces-ground.json", "surfaces-lines.json"]): void {
  for (const file of files) {
    const path = join(folder, file), meta = JSON.parse(readFileSync(path, "utf8")) as { vertexFile: string; indexFile: string };
    for (const field of ["vertexFile", "indexFile"] as const) {
      const before = meta[field], after = streetWireName(before);
      if (before === after) continue;
      const old = join(folder, before + ".gz"), raw = gunzipSync(readFileSync(old));
      const lanes = field === "vertexFile" ? 8 : 2, count = raw.length / lanes;
      if (!Number.isInteger(count)) throw new Error(`${before}: length does not match its byte lanes`);
      const packed = new Uint8Array(raw.length);
      for (let lane = 0; lane < lanes; lane++) for (let i = 0; i < count; i++) packed[lane * count + i] = raw[i * lanes + lane]!;
      writeFileSync(join(folder, after + ".gz"), gzipSync(packed, { level: 9 }));
      meta[field] = after;
      unlinkSync(old);
    }
    writeFileSync(path, JSON.stringify(meta));
  }
}
