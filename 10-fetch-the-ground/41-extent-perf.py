"""Offline Exit 12N extent candidate; see extent-work/handoff.md before integration."""
import argparse
import copy
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from draw_the_study_areas import Raster, even_odd, outlines
from measure_in_local_metres import ORIGIN, local_xy, lon_lat_of, point_in_polygons

HERE = Path(__file__).resolve().parent
# Keep the physical carriageway on both sides of a crop line.  Sixteen metres
# covers the mapped roadbed plus a little antialiasing/digitising tolerance on
# the 2 m board raster, without turning either boundary into a broad corridor.
BOUNDARY_ROAD_MARGIN_M = 16.0

def load_inputs():
    read = lambda p: json.loads(p.read_text())
    return {'pieces': read(HERE/'study-area-pieces.json'), 'streets': read(HERE/'data/streets.json'),
            'ease': read(HERE/'easement.geojson'), 'region': read(HERE/'data/region.json')}

def fit(streets, ids):
    points = np.array([p for w in streets['ways'] if w['id'] in ids for p in w['pts']])
    if len(points) < 2: raise ValueError(f'missing street ids {ids}')
    center = points.mean(axis=0)
    _, _, v = np.linalg.svd(points - center, full_matrices=False)
    return center, v[0]

def named_ways(streets, name):
    """The mapped carriageway centre lines, excluding pedestrian-only traces."""
    return [w for w in streets['ways'] if w.get('name') == name and w.get('kind') not in ('footway', 'steps')]


def road_mask(R, ways, margin_m=BOUNDARY_ROAD_MARGIN_M):
    """A conservative whole-road strip from the source centre lines."""
    image = Image.new('1', (R.width, R.height), 0)
    draw = ImageDraw.Draw(image)
    width = max(1, math.ceil(2 * margin_m / R.cell) + 1)
    for way in ways:
        points = [((x - R.x0) / R.cell, (y - R.y0) / R.cell) for x, y in way['pts']]
        if len(points) > 1:
            draw.line(points, fill=1, width=width)
    return np.asarray(image, dtype=bool)


def street_cuts(streets):
    # W 114th and Broadway are source-street-derived axes, rather than a
    # latitude/longitude box.  Broadway's fit is deliberately diagonal: it is
    # not a meridian here.  W 125th remains the campus's north edge.
    w114 = named_ways(streets, 'West 114th Street')
    if not w114:
        raise ValueError('missing West 114th Street source ways')
    w114_points = np.array([p for way in w114 for p in way['pts']])
    centre = w114_points.mean(axis=0)
    _, _, vectors = np.linalg.svd(w114_points - centre, full_matrices=False)
    return ((centre, vectors[0]),
            fit(streets, {497250990, 497250991, 1320550162}),
            fit(streets, {196116983, 196116984, 402097156, 524569306}),
            w114, named_ways(streets, 'Broadway'))

def side(X, Y, line, toward):
    p, d = line
    n = np.array([-d[1], d[0]])
    sign = 1 if (toward-p) @ n >= 0 else -1
    return sign*((X-p[0])*n[0]+(Y-p[1])*n[1]) >= 0

def build(inputs=None):
    d = inputs if inputs is not None else load_inputs(); old = d['region']; origin = (old['origin']['lat'], old['origin']['lon'])
    def local_ring(r): return [local_xy(lat, lon, origin) for lon, lat in r]
    wedge_feature = next(f for f in d['ease']['features'] if f['properties']['kind']=='wedge')
    wedge_ring = local_ring(wedge_feature['geometry']['coordinates'][0])
    campuses = [local_ring(lm['ring']) for lm in d['pieces']['landmarks'] if 'Columbia University' in lm['name']]
    pts = np.array(wedge_ring + [p for r in campuses for p in r]); lo = np.floor((pts.min(0)-100)/2)*2; hi = pts.max(0)+100
    R = Raster(*lo, 2., *np.ceil((hi-lo)/2).astype(int)); X,Y=R.centres()
    south,north,broadway,w114_ways,broadway_ways=street_cuts(d['streets'])
    band=side(X,Y,south,north[0]) & side(X,Y,north,south[0])
    west=side(X,Y,broadway,np.array([-1000.,0.]))
    campus=R.fill([[r] for r in campuses]) & band & west
    wedge=R.fill([[wedge_ring]])
    editable=even_odd(R,old['easement']['outlines'])
    # Buffer the source editable polygon to cover rasterization and simplification error.
    protected=ndimage.binary_dilation(editable,iterations=3)
    # Keep mapped roadway as a legible connection: 15 m each side of centerline.
    image=Image.new('1',(R.width,R.height),0); draw=ImageDraw.Draw(image)
    for w in d['streets']['ways']:
        if w['name'] in ('Broadway','West 125th Street','Riverside Drive') and w['kind'] in ('primary','secondary','tertiary'):
            draw.line([((p[0]-R.x0)/R.cell,(p[1]-R.y0)/R.cell) for p in w['pts']],fill=1,width=15)
    roads=np.array(image,dtype=bool) & band & west
    # Keep roads within 100 m of both areas: this retains their mapped connection
    # while cutting distant spurs. The component test guards the chosen bound.
    to_campus=ndimage.distance_transform_edt(~campus)*R.cell
    to_land=ndimage.distance_transform_edt(~(wedge | editable))*R.cell
    roads &= (to_campus <= 100) & (to_land <= 100)
    park_all=R.fill([[[local_xy(lat,lon,origin) for lon,lat in ring] for ring in poly] for p in d['pieces']['parks'] if p['id']=='M071' for poly in p['polygons']])
    w114_road = road_mask(R, w114_ways)
    broadway_road = road_mask(R, broadway_ways)
    boundary_roads = w114_road | broadway_road
    # The strict cut removes the former board east of Broadway and south of
    # W 114th at the source.  Only the two boundary carriageways receive the
    # stated small margin, and only where they meet the retained board.
    allowed = west & side(X,Y,south,north[0])
    retained = campus | wedge | protected | roads
    near_retained = ndimage.binary_dilation(retained, iterations=math.ceil(BOUNDARY_ROAD_MARGIN_M / R.cell) + 1)
    extent = (retained & allowed) | (boundary_roads & near_retained)
    # Seal corner contacts for robust four-connected terrain and drawing, then
    # reapply the geographic clip so a closing operation cannot leak across it.
    extent=ndimage.binary_closing(extent,structure=np.ones((3,3))) & (allowed | boundary_roads)
    rings=outlines(R,extent,0,tol=1.0)
    region=copy.deepcopy(old); hood=region['neighbourhood']; hood['outlines']=rings
    coords=np.array([p for ring in rings for p in ring]); low=coords.min(0); high=coords.max(0)
    hood['bounds']=[*map(float,low),*map(float,high)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,origin)) for x,y in ring] for ring in rings]
    sw=lon_lat_of(*low,origin); ne=lon_lat_of(*high,origin)
    hood['bboxLonLat']=[*sw,*ne]; hood['areaKm2']=round(float(extent.sum()*R.cell**2/1e6),4)
    hood['pieces']=[{'name':'Offline Exit 12N extent candidate','source':'wedge, Columbia landmarks and named streets; see handoff','cells':int(extent.sum()),'touchesOthers':True}]
    for key, name, cut in [('southEdge','W 114th Street (source roadway margin)',south),('northEdge','W 125th Street extended (campus only)',north)]:
        hood[key]={'name':name,'through':cut[0].tolist(),'direction':cut[1].tolist()}
    for lm in region['landmarks']:
        lm['tier']=0 if point_in_polygons((lm['x'],lm['y']),region['easement']['outlines']) else 1 if point_in_polygons((lm['x'],lm['y']),rings) else 2
    park=park_all & wedge
    return {'region':region,'raster':R,'masks':{'extent':extent,'wedge':wedge,'editable':editable,'campus':campus,'band':band,'west_broadway':west,'north_w114':side(X,Y,south,north[0]),'w114_road':w114_road,'broadway_road':broadway_road,'boundary_roads':boundary_roads,'park':park,'old':even_odd(R,old['neighbourhood']['outlines'])},'data':d,'roads':roads}

def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--out',type=Path,required=True); args=parser.parse_args(); args.out.mkdir(parents=True,exist_ok=True)
    r=build(); (args.out/'candidate-region.json').write_text(json.dumps(r['region'],indent=2)+'\n')
    R=r['raster']; m=r['masks']; scale=2; im=Image.new('RGB',(R.width*scale,R.height*scale+75),'white')
    pixels=np.full((R.height,R.width,3),255,dtype=np.uint8); pixels[even_odd(R,r['region']['neighbourhood']['outlines'])]=[220,220,220]; pixels[m['campus']]=[160,160,160]; pixels[m['wedge']]=[105,105,105]; pixels[m['editable']]=[25,25,25]
    layer=Image.fromarray(np.flipud(pixels)).resize((R.width*scale,R.height*scale),Image.Resampling.NEAREST); im.paste(layer,(0,75)); draw=ImageDraw.Draw(im)
    draw.text((10,8),'EXIT 12N CANDIDATE EXTENT (2 m raster; north up)',fill='black'); draw.text((10,27),'Light: extent / roads   Mid: retained campus   Dark: source wedge   Black: editable',fill='black'); draw.text((10,46),'Campus: street-derived W 114th / W 125th / Broadway cuts; see handoff for uncertainty',fill='black')
    def screen(p): return ((p[0]-R.x0)/R.cell*scale,75+(R.height-(p[1]-R.y0)/R.cell)*scale)
    for lm in r['data']['pieces']['landmarks']:
        if 'Columbia University' in lm['name']:
            pts=[screen(local_xy(lat,lon,ORIGIN)) for lon,lat in lm['ring']]
            draw.line(pts,fill=(65,65,65),width=2)
    draw.text((10,63),'Thin dark outline: full source Columbia campus footprints (outside retained extent too)',fill='black')
    im.save(args.out/'extent-candidate.png')
if __name__=='__main__': main()
