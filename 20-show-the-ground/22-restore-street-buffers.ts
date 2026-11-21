// Restore production street byte lanes to the exact interleaved vertex/index buffers that
// 44 decodes. Grouping matching bytes before gzip changes transport only, never geometry.
export function streetWireName(file: string): string {
  return file.replace(/^(surfaces-(?:ground|lines))\.(i16|u16)(\.gz)?$/, "$1.planes.$2$3");
}

export function restoreStreetBuffers(bytes: Uint8Array, lanes: 2 | 8): Uint8Array<ArrayBuffer> {
  if (bytes.length % lanes) throw new Error("Street buffer length does not match its byte lanes");
  const count = bytes.length / lanes, restored = new Uint8Array(bytes.length);
  for (let lane = 0; lane < lanes; lane++) {
    const start = lane * count;
    for (let i = 0; i < count; i++) restored[i * lanes + lane] = bytes[start + i]!;
  }
  return restored;
}
