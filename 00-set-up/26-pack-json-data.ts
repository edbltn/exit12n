// Add lossless gzip copies of the production JSON data. The loader inflates them before parsing;
// plain copies stay available, and source files and other areas are never rewritten.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

export function packJsonData(folder: string): void {
  for (const file of readdirSync(folder, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    const path = join(folder, file.name);
    writeFileSync(path + ".gz", gzipSync(readFileSync(path), { level: 9 }));
  }
}
