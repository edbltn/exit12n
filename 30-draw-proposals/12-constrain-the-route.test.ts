import { describe, expect, it } from 'vitest';
import { densify, shortestSurfacePath, shortestSurfacePathAnyway, type HeightField } from './10-route-over-the-surface';
import { domainAllows, type RouteDomain } from './12-constrain-the-route';
const f: HeightField = { width: 65, height: 65, cellEastM: 1, cellNorthM: 1, heights: new Float32Array(65 * 65) };
const corridor: RouteDomain = { corridor: { points: [[8,8],[8,45],[20,53],[48,53]], widthM: 8 }, widthM: 3 };
describe('surface containment', () => {
  it('follows a curved support in either direction, including the full ribbon and fractional ends', () => {
    for (const [a,b] of [[[8.2,8.1],[47.8,53.1]], [[47.8,53.1],[8.2,8.1]]] as [number[],number[]][]) {
      const path = shortestSurfacePath(f, a as [number,number], b as [number,number], corridor);
      expect(path.cells[0]).toEqual(a); expect(path.cells.at(-1)).toEqual(b);
      expect(path.lengthM).toBeGreaterThan(65);
      for (const [x,y] of densify(f,path.cells,.1)) expect(domainAllows(corridor,x,y)).toBe(true);
    }
  });
  it('rejects a ribbon wider than the supporting road', () => {
    expect(() => shortestSurfacePath(f,[8,8],[48,53],{...corridor,widthM:9})).toThrow(/surface|route|path/i);
  });
  it('does not jump or smooth through a thin forbidden gap', () => {
    const domain: RouteDomain = { widthM:0, forbidden: [[[[20.35,0],[20.45,0],[20.45,64],[20.35,64]]]] };
    expect(() => shortestSurfacePath(f,[8,30],[45,30],domain)).toThrow(/path|route/i);
  });
});

describe('a route that is laid anyway when the surface refuses it', () => {
  it('lays a ribbon wider than the support from where it starts to where it ends', () => {
    const wide = { ...corridor, widthM: 9 };
    expect(() => shortestSurfacePath(f, [8, 8], [48, 53], wide)).toThrow();
    const path = shortestSurfacePathAnyway(f, [8, 8], [48, 53], wide);
    expect(path.cells[0]).toEqual([8, 8]); expect(path.cells.at(-1)).toEqual([48, 53]);
    expect(path.lengthM).toBeGreaterThan(Math.hypot(40, 45) - 1e-6);
  });
  it('lays a path to an end dropped on a cell the surface forbids, the end where it was dropped', () => {
    const building: RouteDomain = { widthM: 0, forbidden: [[[[40, 20], [50, 20], [50, 30], [40, 30]]]] };
    expect(() => shortestSurfacePath(f, [8, 25], [45, 25], building)).toThrow(/permitted surface/);
    const path = shortestSurfacePathAnyway(f, [8, 25], [45, 25], building);
    expect(path.cells[0]).toEqual([8, 25]); expect(path.cells.at(-1)).toEqual([45, 25]);
  });
  it('routes an ordinary leg exactly as before (inside the surface, around what is forbidden)', () => {
    const wall: RouteDomain = { widthM: 0, forbidden: [[[[30, 0], [32, 0], [32, 40], [30, 40]]]] };
    const strict = shortestSurfacePath(f, [8, 20], [50, 20], wall);
    expect(shortestSurfacePathAnyway(f, [8, 20], [50, 20], wall)).toEqual(strict);
    expect(strict.cells.some(([c, r]) => c >= 30 && c <= 32 && r < 40)).toBe(false); // it went round, not through
  });
  it('still refuses ends that are off the routing surface altogether', () => {
    expect(() => shortestSurfacePathAnyway(f, [8, 8], [500, 8], corridor)).toThrow(/outside the routing surface/);
  });
});
