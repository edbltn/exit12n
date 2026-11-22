// Pure terrain simplification, shared by the phone worker and its tests.
/** `positions` in lattice order (x, height, z); a height is `heightStep` metres a unit (30's 16-bit tiles; 1 for metres). */
export interface PhoneTileBuffers { positions: Float32Array | Int16Array; nc: number; nr: number; gridVertices: number; indices: Record<number, Uint16Array>; heightStep?: number }
export function coarsenGroundBuffers(tiles: PhoneTileBuffers[]) {
  const stats = { trianglesBefore: 0, trianglesAfter: 0, maxErrorM: 0, rejected: 0 };
  for (const t of tiles) {
    const step = t.heightStep ?? 1, heightAt = (i: number) => t.positions[3 * i + 1]! * step;
    for (const [key, old] of Object.entries(t.indices)) {
      const stride = Number(key), twice = 2 * stride;
      const active = new Uint8Array(t.gridVertices);
      let end = 0;
      // Regular cell quads precede the vertical skirt, which is copied verbatim.
      while (end + 5 < old.length && old[end + 1]! < t.gridVertices && old[end + 5]! < t.gridVertices) {
        active[old[end]!] = 1;
        end += 6;
      }
      const out: number[] = [];
      for (let at = 0; at < end; at += 6) {
        const a = old[at]!;
        if (!active[a]) continue;
        const c = a % t.nc, r = Math.floor(a / t.nc);
        const b = a + twice, d = a + twice * t.nc, f = d + twice;
        let merged = false;
        if (c % twice === 0 && r % twice === 0 && c + twice < t.nc && r + twice < t.nr &&
            active[a + stride] && active[a + stride * t.nc] && active[a + stride * (t.nc + 1)]) {
          const ah = heightAt(a), bh = heightAt(b), dh = heightAt(d), fh = heightAt(f);
          let error = 0;
          for (let y = 0; y <= twice && error <= 0.025; y++) for (let x = 0; x <= twice; x++) {
            const u = x / twice, v = y / twice;
            const h = u + v <= 1 ? ah + u * (bh - ah) + v * (dh - ah) : fh + (1 - u) * (dh - fh) + (1 - v) * (bh - fh);
            error = Math.max(error, Math.abs(heightAt(a + y * t.nc + x) - h));
          }
          if (error <= 0.025) {
            // Keep each edge midpoint so adjacent unmerged cells share the same edge.
            // Both the original surface and these six faces stay within `error` of
            // the two coarse planes, so their difference is bounded by twice it.
            const top = a + stride, left = a + stride * t.nc;
            const right = b + stride * t.nc, bottom = d + stride;
            out.push(a, left, top, top, left, b, b, left, d,
                     b, d, right, d, bottom, right, right, bottom, f);
            active[a + stride] = active[a + stride * t.nc] = active[a + stride * (t.nc + 1)] = 0;
            stats.maxErrorM = Math.max(stats.maxErrorM, 2 * error);
            merged = true;
          } else stats.rejected++;
        }
        if (!merged) for (let k = 0; k < 6; k++) out.push(old[at + k]!);
      }
      for (let at = end; at < old.length; at++) out.push(old[at]!);
      t.indices[stride] = new Uint16Array(out);
      // Keep the existing conservative vertex budget, avoiding a Set over the mesh.
      stats.trianglesBefore += old.length / 3;
      stats.trianglesAfter += out.length / 3;
    }
  }
  return { stats, tiles };
}
