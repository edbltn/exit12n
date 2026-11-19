import { describe, expect, it } from 'vitest';
import { densify, shortestSurfacePath, type HeightField } from './10-route-over-the-surface';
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
