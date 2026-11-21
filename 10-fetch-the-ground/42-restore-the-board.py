"""Restore the requested Exit 12N surroundings from the pinned Parks and OSM geometry."""
from __future__ import annotations
import copy
import json
from pathlib import Path
import numpy as np
from shapely.geometry import Polygon, LineString, Point, box
from shapely.ops import unary_union
from measure_in_local_metres import local_xy, lon_lat_of, point_in_polygons

HERE = Path(__file__).resolve().parent
# The complete local road corridors from held commit fa3b1b2 (source OSM ways).
LOCAL_STREET_IDS = {46111629, 850894489, 850922169, 1388377963, 223889616, 733332973, 828292965, 828292967}
ROAD_HALF_WIDTH_M = 12.0

def rings_of(shape):
    polygons = [shape] if shape.geom_type == 'Polygon' else list(shape.geoms)
    return [list(map(list, ring.coords[:-1])) for p in polygons for ring in [p.exterior, *p.interiors]]

def shape_of(rings):
    shape = Polygon()
    for ring in rings:
        shape = shape.symmetric_difference(Polygon(ring))
    return shape

def axis(ways, name, near=None):
    pts = np.array([p for w in ways if w.get('name') == name for p in w['pts'] if near is None or abs(p[0]-near)<600])
    center = pts.mean(axis=0)
    _, _, v = np.linalg.svd(pts-center, full_matrices=False)
    return center, v[0]

def halfplane(line, toward):
    p,d = line; n = np.array([-d[1],d[0]])
    if (np.array(toward)-p)@n < 0: n = -n
    return Polygon([p-d*10000,p+d*10000,p+d*10000+n*20000,p-d*10000+n*20000])

def build(region=None, pieces=None, streets=None, *, close_wall=True):
    region = copy.deepcopy(region or json.loads((HERE/'data/region.json').read_text()))
    pieces = pieces or json.loads((HERE/'study-area-pieces.json').read_text())
    streets = streets or json.loads((HERE/'data/streets.json').read_text())
    origin = (region['origin']['lat'],region['origin']['lon'])
    local = lambda ring: [local_xy(lat,lon,origin) for lon,lat in ring]
    landmarks = {p['osmWay']: Polygon(local(p['ring'])) for p in pieces['landmarks']}
    parks = {p['id']: unary_union([Polygon(local(poly[0]),[local(r) for r in poly[1:]]) for poly in p['polygons']]) for p in pieces['parks']}
    before = shape_of(json.loads((HERE/'42-board-before.json').read_text())['neighbourhood']['outlines'])
    ways = streets['ways']
    low = axis(ways,'Low Library Steps')
    broadway = axis([{**w,'pts':[p for p in w['pts'] if -1400<p[1]<-700 and -600<p[0]<0]} for w in ways],'Broadway')
    south = axis(ways,'West 114th Street',-150)
    north = axis(ways,'West 120th Street',-150)
    limits = halfplane(low,(-500,-1000)).intersection(halfplane(broadway,(200,-1000))).intersection(halfplane(south,(-100,-900))).intersection(halfplane(north,(-100,-1200)))
    campus = landmarks[732228095].intersection(limits)
    sakura = parks['M087'].union(landmarks[118528233])
    tomb = landmarks[271922197]
    pier_data = json.loads((HERE.parent/'15-scan-the-structures/data/piers.json').read_text())
    piers = unary_union([Polygon(p['ring']) for p in pier_data['piers'] if p['kind']=='pier' and Polygon(p['ring']).distance(parks['M376'])<25]).union(parks['M376'])
    # The two mapped Manhattan bulkhead segments meet at (-605.7, -885.88).
    shore = [p['pts'] for p in pier_data['lines'] if p['kind']=='bulkhead' and [-605.7,-885.88] in p['pts']]
    south_y = min(before.bounds[1],campus.bounds[1]); north_y = max(before.bounds[3],piers.bounds[3])+10
    band = box(-5000,south_y,5000,north_y)
    parkway = unary_union([LineString(w['pts']) for w in ways if w.get('name')=='Henry Hudson Parkway']).intersection(band)
    cherry = unary_union([LineString(w['pts']) for w in ways if w.get('name')=='Cherry Walk']).intersection(band)
    # A 100 m river strip measured west of the source bulkhead, widened only by whole pier footprints.
    strips = [Polygon([(a[0]-100,a[1]),(b[0]-100,b[1]),(b[0]+55,b[1]),(a[0]+55,a[1])]) for pts in shore for a,b in zip(pts,pts[1:]) if min(a[1],b[1])<north_y and max(a[1],b[1])>south_y]
    waterfront = unary_union(strips).intersection(band).union(parkway.buffer(18,cap_style=2)).union(cherry.buffer(5)).union(piers.buffer(5))
    # Ground between the park's own eastern edge and the retained board, with no land east of that edge.
    parks_band = box(-5000,min(sakura.bounds[1],tomb.bounds[1])-8,5000,max(sakura.bounds[3],tomb.bounds[3])+8)
    park_ground = unary_union([before.intersection(parks_band),sakura,tomb]).convex_hull
    # The source Broadway roadway joins the west campus edge to the existing board.
    broadway_road = unary_union([LineString(w['pts']) for w in ways if w.get('name')=='Broadway']).buffer(15).intersection(halfplane(south,(-100,-900))).intersection(halfplane(north,(-100,-1200)))
    parts = {'before':before,'sakura_and_tomb_ground':park_ground,'campus':campus,'campus_connection':broadway_road,'waterfront':waterfront}
    shape = unary_union(list(parts.values()))
    exact = shape
    # A conservative 20 cm margin permits 10 cm simplification without cutting source land.
    shape = shape.buffer(.2).simplify(.1).intersection(halfplane(low,(-500,-1000)))
    if exact.difference(shape).area > 1e-6:
        raise ValueError('board simplification removed source land')
    # Add the held street corridors after simplifying the accepted board, preserving it whole.
    selected = [w for w in ways if w['id'] in LOCAL_STREET_IDS]
    if {w['id'] for w in selected} != LOCAL_STREET_IDS:
        raise ValueError('missing local 125th or Saint Clair street linework')
    roads = unary_union([LineString(w['pts']).buffer(ROAD_HALF_WIDTH_M) for w in selected])
    parts['local_streets'] = roads
    shape = shape.union(roads)
    if close_wall:
        # The source park and Riverside Drive ground behind Saint Clair Stairs,
        # between the restored park connection and the northern local road corridor.
        park = shape_of(json.loads((HERE/'42-wall-ground.json').read_text())['outlines'])
        drive = unary_union([LineString(w['pts']) for w in ways if w.get('name')=='Riverside Drive']).buffer(15)
        wall_ground = park.union(drive).intersection(box(-5000,park_ground.bounds[3],5000,roads.bounds[3]))
        parts['saint_clair_ground'] = wall_ground
        shape = shape.union(wall_ground)
        exact = exact.union(wall_ground)
    parts['boundary_margin'] = shape.difference(exact.union(roads))
    outlines = rings_of(shape)
    hood = region['neighbourhood']; hood['outlines']=outlines; hood['bounds']=list(shape.bounds)
    hood['bboxLonLat']=[*lon_lat_of(*shape.bounds[:2],origin),*lon_lat_of(*shape.bounds[2:],origin)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,origin)) for x,y in r] for r in outlines]
    hood['areaKm2']=round(shape.area/1e6,6)
    hood['southEdge']={'name':'southernmost retained campus / release-14 ground','through':[0,shape.bounds[1]],'direction':[1,0]}
    hood['northEdge']={'name':'West Harlem Piers, with 10 m of ground beyond','through':[0,shape.bounds[3]],'direction':[1,0]}
    hood['pieces']=[{'name':name,'source':'release 14 plus NYC Parks, OSM and mapped bulkhead geometry','cells':round(piece.area/4),'touchesOthers':True} for name,piece in parts.items()]
    centre_line={'name':'Low Library Steps axis','through':low[0].tolist(),'direction':low[1].tolist()}
    for lm in region['landmarks']:
        lm['tier']=0 if point_in_polygons((lm['x'],lm['y']),region['easement']['outlines']) else 1 if shape.covers(Point(lm['x'],lm['y'])) else 2
    return {'centre_line':centre_line,'region':region,'shape':shape,'pieces':parts,'campus_limits':limits,'sources':{'sakura':sakura,'tomb':tomb,'piers':piers,'campus':landmarks[732228095],'parkway':parkway,'cherry':cherry}}

if __name__ == '__main__':
    result=build()
    (HERE/'data/region.json').write_text(json.dumps(result['region'],separators=(',',':'))+'\n')
    print(json.dumps({'areaM2':result['shape'].area,'piecesM2':{k:v.area for k,v in result['pieces'].items()},'bounds':result['shape'].bounds}))
