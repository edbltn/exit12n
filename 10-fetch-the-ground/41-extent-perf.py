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

def load_inputs():
    read = lambda p: json.loads(p.read_text())
    region = read(HERE/'data/region.json')
    region['neighbourhood'] = read(HERE/'42-board-before.json')['neighbourhood']
    return {'pieces': read(HERE/'study-area-pieces.json'), 'streets': read(HERE/'data/streets.json'),
            'ease': read(HERE/'easement.geojson'), 'region': region}

def fit(streets, ids):
    points = np.array([p for w in streets['ways'] if w['id'] in ids for p in w['pts']])
    if len(points) < 2: raise ValueError(f'missing street ids {ids}')
    center = points.mean(axis=0)
    _, _, v = np.linalg.svd(points - center, full_matrices=False)
    return center, v[0]

def named_street_axis(streets, name):
    points = np.array([p for w in streets['ways'] if w.get('name') == name and w.get('kind') not in ('footway', 'steps') for p in w['pts']])
    if len(points) < 2: raise ValueError(f'missing {name} source ways')
    centre = points.mean(axis=0)
    _, _, vectors = np.linalg.svd(points - centre, full_matrices=False)
    return centre, vectors[0]

def clip_ring(ring, line, toward):
    """Clip a local-metre ring to a named-street half-plane without rasterizing it."""
    point, direction = line; normal = np.array([-direction[1], direction[0]])
    sign = 1 if (toward - point) @ normal >= 0 else -1
    def value(p): return sign * ((np.asarray(p) - point) @ normal)
    out = []
    for previous, current in zip(ring[-1:] + ring[:-1], ring):
        pv, cv = value(previous), value(current)
        if (pv >= 0) != (cv >= 0): out.append((np.asarray(previous) + pv / (pv - cv) * (np.asarray(current) - previous)).tolist())
        if cv >= 0: out.append(current)
    return out

def street_cuts(streets):
    # 116th west of Broadway; 125th east of Broadway before its westward bend;
    # Broadway segments between the intersections. The lines are extended.
    return (fit(streets, {402097158, 733393249, 733393250}),
            fit(streets, {497250990, 497250991, 1320550162}),
            fit(streets, {196116983, 196116984, 402097156, 524569306}))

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
    south,north,broadway=street_cuts(d['streets'])
    w114 = named_street_axis(d['streets'], 'West 114th Street')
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
    extent=campus | wedge | protected | roads
    # Seal corner contacts for robust four-connected terrain and drawing.
    extent=ndimage.binary_closing(extent,structure=np.ones((3,3))) | wedge | protected | campus
    old_mask = even_odd(R,old['neighbourhood']['outlines'])
    old_y, old_x = np.where(old_mask)
    old_centre = np.array([X[old_y, old_x].mean(), Y[old_y, old_x].mean()])
    north_w114 = side(X, Y, w114, old_centre)
    # The shipped release-14 vector is authoritative; clipping it directly
    # prevents the crop from adding terrain at either boundary.
    rings = [r for ring in old['neighbourhood']['outlines'] if len(r := clip_ring(clip_ring(ring, broadway, np.array([-1000., 0.])), w114, old_centre)) >= 3]
    extent = old_mask & west & north_w114
    region=copy.deepcopy(old); hood=region['neighbourhood']; hood['outlines']=rings
    coords=np.array([p for ring in rings for p in ring]); low=coords.min(0); high=coords.max(0)
    hood['bounds']=[*map(float,low),*map(float,high)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,origin)) for x,y in ring] for ring in rings]
    sw=lon_lat_of(*low,origin); ne=lon_lat_of(*high,origin)
    hood['bboxLonLat']=[*sw,*ne]; hood['areaKm2']=round(old['neighbourhood']['areaKm2'] - float((old_mask & ~extent).sum()*R.cell**2/1e6), 6)
    hood['pieces']=[{'name':'Offline Exit 12N extent candidate','source':'wedge, Columbia landmarks and named streets; see handoff','cells':int(extent.sum()),'touchesOthers':True}]
    for key, name, cut in [('southEdge','W 114th Street (release 14 limit)',w114),('northEdge','W 125th Street extended (campus only)',north)]:
        hood[key]={'name':name,'through':cut[0].tolist(),'direction':cut[1].tolist()}
    for lm in region['landmarks']:
        lm['tier']=0 if point_in_polygons((lm['x'],lm['y']),region['easement']['outlines']) else 1 if point_in_polygons((lm['x'],lm['y']),rings) else 2
    park=park_all & wedge
    return {'region':region,'raster':R,'masks':{'extent':extent,'wedge':wedge,'editable':editable,'campus':campus,'band':band,'west_broadway':west,'north_w114':north_w114,'park':park,'old':old_mask},'data':d,'roads':roads}

def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--out',type=Path,required=True); args=parser.parse_args(); args.out.mkdir(parents=True,exist_ok=True)
    r=build(); (args.out/'candidate-region.json').write_text(json.dumps(r['region'],indent=2)+'\n')
    R=r['raster']; m=r['masks']; scale=2; im=Image.new('RGB',(R.width*scale,R.height*scale+75),'white')
    pixels=np.full((R.height,R.width,3),255,dtype=np.uint8); pixels[even_odd(R,r['region']['neighbourhood']['outlines'])]=[220,220,220]; pixels[m['campus']]=[160,160,160]; pixels[m['wedge']]=[105,105,105]; pixels[m['editable']]=[25,25,25]
    layer=Image.fromarray(np.flipud(pixels)).resize((R.width*scale,R.height*scale),Image.Resampling.NEAREST); im.paste(layer,(0,75)); draw=ImageDraw.Draw(im)
    draw.text((10,8),'EXIT 12N CANDIDATE EXTENT (2 m raster; north up)',fill='black'); draw.text((10,27),'Light: extent / roads   Mid: retained campus   Dark: source wedge   Black: editable',fill='black'); draw.text((10,46),'Campus: street-derived 116th / 125th / Broadway cuts; see handoff for uncertainty',fill='black')
    def screen(p): return ((p[0]-R.x0)/R.cell*scale,75+(R.height-(p[1]-R.y0)/R.cell)*scale)
    for lm in r['data']['pieces']['landmarks']:
        if 'Columbia University' in lm['name']:
            pts=[screen(local_xy(lat,lon,ORIGIN)) for lon,lat in lm['ring']]
            draw.line(pts,fill=(65,65,65),width=2)
    draw.text((10,63),'Thin dark outline: full source Columbia campus footprints (outside retained extent too)',fill='black')
    im.save(args.out/'extent-candidate.png')
if __name__=='__main__': main()
