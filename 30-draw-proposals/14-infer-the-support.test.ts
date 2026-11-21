import { gunzipSync } from 'node:zlib';
import { GroundGrid } from '@show-the-ground/20-load-the-ground';
import { decodeInt16 } from '@show-the-ground/15-read-the-data-files';
import { domainOnGrid } from './30-request-a-route';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inferDomain, surfaceMapFromData, type SurfaceMap } from './14-infer-the-support';
import { domainAllows, lineDistance, type XY } from './12-constrain-the-route';
import { densify, shortestSurfacePath, type HeightField } from './10-route-over-the-surface';
const map:SurfaceMap={features:[{id:'curved promenade',points:[[10,10],[10,40],[40,40]],widthM:8}],board:[[[0,0],[60,0],[60,60],[0,60]]],forbidden:[]};
describe('support inference',()=>{
  it('infers a differently named curve on every fresh request, including edited legs',()=>{
    expect(inferDomain(map,[10,10],[40,40],2).corridor?.points).toEqual(map.features[0]!.points);
    expect(inferDomain(map,[10,20],[40,40],2).corridor).toBeDefined();
    expect(inferDomain(map,[25,10],[40,40],2).corridor).toBeUndefined();
  });
  it('refuses a mapped raised level rather than treating the DEM as its deck',()=>{
    expect(()=>inferDomain({...map,features:[{...map.features[0]!,raised:true}]},[10,10],[40,40],2)).toThrow(/level/);
  });
  it('allows a mapped ground support beneath a crossing bridge without switching decks',()=>{
    const crossing={id:'overpass',points:[[0,25],[60,25]] as XY[],widthM:7,raised:true};
    const d=inferDomain({...map,features:[...map.features,crossing]},[10,10],[40,40],2);
    expect(domainAllows(d,10,25)).toBe(true);
  });
  it('keeps free ground available while excluding buildings, water and board edges',()=>{
    const d=inferDomain({...map,forbidden:[[[[20,20],[25,20],[25,25],[20,25]]]]},[5,5],[50,50],2);
    expect(domainAllows(d,15,15)).toBe(true);expect(domainAllows(d,22,22)).toBe(false);expect(domainAllows(d,.5,30)).toBe(false);
  });
  it('follows the actual mapped off-ramp instead of the 22.3 m chord',()=>{
    const streets=JSON.parse(readFileSync('10-fetch-the-ground/data/streets.json','utf8'));
    const region=JSON.parse(readFileSync('10-fetch-the-ground/data/region.json','utf8'));
    // Match the ramp to its authoritative OSM way by geometry, not array position.
    const ramp=region.easement.ramp.find((r:XY[])=>r.some(p=>p[1]<-700)) as XY[];
    const way=streets.ways.find((w:{pts:XY[]})=>JSON.stringify(w.pts)===JSON.stringify(ramp));
    expect(way).toBeDefined();
    const shift=(p:XY):XY=>[p[0]+550,p[1]+820];
    const domain=inferDomain({features:[{id:`way:${way.id}`,points:way.pts.map(shift),widthM:way.lanes*3.5}],board:[[[0,0],[600,0],[600,900],[0,900]]],forbidden:[]},shift([-490.3,-740.77]),shift([-24.2,-15.8]),1.5);
    const f:HeightField={width:600,height:900,cellEastM:1,cellNorthM:1,heights:new Float32Array(600*900)};
    // The retained off-ramp starts inside the compact board; include its real board, buildings, water and raised roads.
    const site=JSON.parse(readFileSync('10-fetch-the-ground/data/site.json','utf8'));
    const full=surfaceMapFromData(region.neighbourhood.outlines,site,streets);
    const localDomain=inferDomain(full,[-490.3,-740.77],[-24.2,-15.8],1.5);
    expect(domainAllows(localDomain,-521.1,-789.1)).toBe(true); // the rectangle board (11/21) includes the mapped mainline taper
    domain.board=localDomain.board!.map(r=>r.map(shift));
    domain.forbidden=localDomain.forbidden!.map(rs=>rs.map(r=>r.map(shift)));
    const t=performance.now();const path=shortestSurfacePath(f,shift([-490.3,-740.77]),shift([-24.2,-15.8]),domain);
    const points=densify(f,path.cells,.25);
    const worst=Math.max(...points.map(([x,y])=>lineDistance(x,y,domain.corridor!.points)));
    expect(worst).toBeLessThanOrEqual((7-1.5)/2);expect(points.every(([x,y])=>domainAllows(domain,x,y))).toBe(true);
    expect(points[0]!.slice(0,2)).toEqual(shift([-490.3,-740.77]));
    expect(points.at(-1)!.slice(0,2)).toEqual(shift([-24.2,-15.8]));
    console.info(`actual ramp: ${path.lengthM.toFixed(2)} m, max deviation ${worst.toFixed(3)} m, ${(performance.now()-t).toFixed(0)} ms`);
    const meta=JSON.parse(readFileSync('10-fetch-the-ground/data/heights.json','utf8'));
    const raw=gunzipSync(readFileSync('10-fetch-the-ground/data/heights.i16.gz'));
    const grid=new GroundGrid(meta,decodeInt16(new Int16Array(raw.buffer,raw.byteOffset,raw.byteLength/2),meta.int16.scale,meta.int16.offset,meta.int16.noData));
    const ends=([-490.3,-740.77] as XY);
    const from=grid.local.toLatLon(...ends),to=grid.local.toLatLon(-24.2,-15.8);
    const terrain:HeightField={...meta,heights:grid.heights};
    const realDomain=domainOnGrid(grid,localDomain);
    const start=performance.now();
    const actual=shortestSurfacePath(terrain,grid.cellOf(from.lat,from.lon),grid.cellOf(to.lat,to.lon),realDomain);
    const duration=performance.now()-start;
    const dense=densify(terrain,actual.cells,.25);
    expect(dense.every(([x,y])=>domainAllows(realDomain,x,y))).toBe(true);
    expect(duration).toBeLessThan(5000);
    console.info(`actual DEM ramp: ${actual.lengthM.toFixed(2)} m, ${duration.toFixed(0)} ms, max offset ${Math.max(...dense.map(([x,y])=>lineDistance(x,y,realDomain.corridor!.points))).toFixed(3)} m`);

  });
});


it("does not mistake a ground connector endpoint under a bridge for the deck", () => {
  const map: SurfaceMap = { board: [[[-100,-100],[100,-100],[100,100],[-100,100]]], forbidden: [], features: [{ id: "bridge", raised: true, points: [[0,0],[20,0]], widthM: 8 }] };
  expect(inferDomain(map, [5,0], [30,30], 2).corridor).toBeUndefined();
});

it('keeps the same mapped ramp support and board constraints in the compact browser data', () => {
  const read = (name: string) => JSON.parse(readFileSync(`10-fetch-the-ground/data/${name}.json`, 'utf8'));
  const region = read('region');
  const before = surfaceMapFromData(region.neighbourhood.outlines, read('site'), read('streets'));
  const after = surfaceMapFromData(region.neighbourhood.outlines, read('site-view'), read('streets-view'));
  const from: XY = [-490.3, -740.77], to: XY = [-24.2, -15.8];
  const a = inferDomain(before, from, to, 1.5), b = inferDomain(after, from, to, 1.5);
  expect(b.corridor).toEqual(a.corridor);
  expect(b.corridor).toBeDefined();
  for (let i = 0; i <= 80; i++) {
    const x = from[0] + (to[0] - from[0]) * i / 80;
    const y = from[1] + (to[1] - from[1]) * i / 80;
    expect(domainAllows(b, x, y)).toBe(domainAllows(a, x, y));
  }
});
