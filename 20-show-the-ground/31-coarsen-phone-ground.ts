// Merge four nearly planar ground cells on phones, after roads have sunk the terrain.
// Height queries keep the original DEM. Every vertex of a merged patch stays within
// five centimetres of its new triangles; steep ground and holes keep their old faces.
import { BufferAttribute } from "three";
import type { TerrainTile } from "./30-shape-the-terrain";

export const PHONE_GROUND_ERROR_M = 0.05;
export function coarsenPhoneGround(tiles: readonly TerrainTile[]) {
  const stats = { trianglesBefore: 0, trianglesAfter: 0, maxErrorM: 0, rejected: 0 };
  for (const t of tiles) {
    const pos = t.mesh.geometry.getAttribute("position");
    for (const [key, original] of Object.entries(t.indexFor)) {
      const stride = Number(key), twice = 2 * stride, old = original.array;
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
          const ah = pos.getY(a), bh = pos.getY(b), dh = pos.getY(d), fh = pos.getY(f);
          let error = 0;
          for (let y = 0; y <= twice && error <= PHONE_GROUND_ERROR_M; y++) for (let x = 0; x <= twice; x++) {
            const u = x / twice, v = y / twice;
            const h = u + v <= 1 ? ah + u * (bh - ah) + v * (dh - ah) : fh + (1 - u) * (dh - fh) + (1 - v) * (bh - fh);
            error = Math.max(error, Math.abs(pos.getY(a + y * t.nc + x) - h));
          }
          if (error <= PHONE_GROUND_ERROR_M) {
            out.push(a, d, b, b, d, f);
            active[a + stride] = active[a + stride * t.nc] = active[a + stride * (t.nc + 1)] = 0;
            stats.maxErrorM = Math.max(stats.maxErrorM, error);
            merged = true;
          } else stats.rejected++;
        }
        if (!merged) for (let k = 0; k < 6; k++) out.push(old[at + k]!);
      }
      for (let at = end; at < old.length; at++) out.push(old[at]!);
      const index = new BufferAttribute(new Uint16Array(out), 1);
      t.indexFor[stride] = index;
      if (t.stride === stride) t.mesh.geometry.setIndex(index);
      // Keep the existing conservative vertex budget, avoiding a Set over the mesh.
      stats.trianglesBefore += old.length / 3;
      stats.trianglesAfter += out.length / 3;
    }
  }
  return stats;
}
