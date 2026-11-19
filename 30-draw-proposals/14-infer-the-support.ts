import { z } from 'zod';
import { GROUND_DATA_URL, fetchJson, siteSchema } from '@show-the-ground/15-read-the-data-files';
import type { Region } from '@show-the-ground/25-mark-the-region';
import { lineDistance, type XY, type RouteDomain } from './12-constrain-the-route';
export interface SupportFeature { id: string; points: XY[]; widthM: number; raised?: boolean }
export interface SurfaceMap { features: SupportFeature[]; board: XY[][]; forbidden: XY[][][] }
const xy=z.tuple([z.number().finite(),z.number().finite()]);
const streetsSchema=z.object({ways:z.array(z.object({id:z.number(),kind:z.string(),lanes:z.number().nullable(),bridge:z.boolean(),tunnel:z.boolean(),pts:z.array(xy)}))});
/** No surveyed roadbed polygons are present in the source file. Explicit fallback:
 * 3.5 m per mapped lane, 2 lanes for unspecified streets, 1 for links/service;
 * paths 3 m. These are routing policy widths, not surveyed engineering clearance. */
export async function loadSurfaceMap(region:Region):Promise<SurfaceMap> {
  const [site,streets]=await Promise.all([fetchJson(GROUND_DATA_URL+'site.json',siteSchema),fetchJson(GROUND_DATA_URL+'streets.json',streetsSchema)]);
  return surfaceMapFromData(region.outlines,site,streets);
}
export function surfaceMapFromData(board:XY[][],site:z.infer<typeof siteSchema>,streets:z.infer<typeof streetsSchema>):SurfaceMap {
  return {
    board,
    features:streets.ways.filter(w=>w.pts.length>1).map(w=>({id:`way:${w.id}`,points:w.pts,widthM:['path','footway','cycleway','steps'].includes(w.kind)?3:3.5*(w.lanes??(/link|service/.test(w.kind)?1:2)),raised:w.bridge||w.tunnel})),
    forbidden:[...site.buildings.map(b=>b.rings),...site.features.filter(f=>f.kind==='water' && f.ring).map(f=>[f.ring!])],
  };
}
/** Both ends must identify the same support. Do not switch decks at a plan crossing.
 * Independent legs (including reloaded drawings) re-infer this from their geometry. */
export function inferDomain(map:SurfaceMap,from:XY,to:XY,widthM:number):RouteDomain {
  if(!Number.isFinite(widthM)||widthM<0) throw new Error('Invalid path width');
  const candidates=map.features.filter(f=>lineDistance(...from,f.points)<=f.widthM/2 && lineDistance(...to,f.points)<=f.widthM/2);
  candidates.sort((a,b)=>(lineDistance(...from,a.points)+lineDistance(...to,a.points))-(lineDistance(...from,b.points)+lineDistance(...to,b.points)));
  const support=candidates[0];
  if(support?.raised) throw new Error('This road level has no routable height surface');
  if(support && candidates[1] && candidates[1].raised && Math.abs(lineDistance(...from,support.points)-lineDistance(...from,candidates[1].points))<.5) throw new Error('The road level is ambiguous here');
  // A bridge/tunnel projection is not a ground obstacle: an established
  // ground support can pass underneath. We never use its deck as a connector;
  // the projection alone cannot identify an endpoint's level. Only a shared
  // explicitly raised support is refused above; other legs stay on ground.
  const forbidden=map.forbidden;
  return {widthM,board:map.board,forbidden,...(support?{corridor:{points:support.points,widthM:support.widthM}}:{})};
}
