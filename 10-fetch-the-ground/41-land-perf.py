"""Offline strict park extent with complete editable and returned land protected."""
import argparse
import importlib.util
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from measure_in_local_metres import lon_lat_of, point_in_polygons

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('strict_candidate_perf',HERE/'41-strict-perf.py')
strict=importlib.util.module_from_spec(spec); spec.loader.exec_module(strict)

def protect_polygon(R,rings,padding=1):
    """Cover filled cell centres and every boundary, with one cell of square padding.

    The padding makes the cell-union conservative even where a segment grazes a
    cell corner or the centre-sampled polygon has no cell on one side of an edge.
    """
    interior=strict.rasterize_rings(R,rings)
    im=Image.new('1',(R.width,R.height),0); draw=ImageDraw.Draw(im)
    for ring in rings:
        points=[((x-R.x0)/R.cell,(y-R.y0)/R.cell) for x,y in ring]
        draw.line(points+[points[0]],fill=1,width=1)
    mask=interior | np.asarray(im,dtype=bool)
    return ndimage.binary_dilation(mask,structure=np.ones((3,3)),iterations=padding) if padding else mask

def edge_samples_outside(source,board,spacing):
    """Check boundary samples using the same even-odd predicate as the viewer."""
    samples=[]
    for ring in source:
        for a,b in zip(ring,ring[1:]+ring[:1]):
            n=max(1,int(np.ceil(np.hypot(b[0]-a[0],b[1]-a[1])/spacing)))
            t=np.arange(n)/n
            samples.extend(zip(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t))
    pts=np.asarray(samples); x,y=pts[:,0],pts[:,1]; inside=np.zeros(len(x),dtype=bool)
    for ring in board:
        for a,b in zip(ring,ring[1:]+ring[:1]):
            if a[1]!=b[1]:
                crossing=((a[1]>y)!=(b[1]>y)) & (x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]))
                inside ^= crossing
    return int((~inside).sum())

def build(inputs=None):
    r=strict.build(inputs); R=r['raster']; data=r['source']['data']; region=r['region']
    editable=region['easement']['outlines']
    returned=[strict.local_ring(ring) for ring in next(f for f in data['ease']['features'] if f['properties']['kind']=='returned')['geometry']['coordinates']]
    protected=protect_polygon(R,editable) | protect_polygon(R,returned)
    board=r['board'] | protected
    rings=strict.exact_rings(R,board); hood=region['neighbourhood']; hood['outlines']=rings
    coords=np.array([p for ring in rings for p in ring]); lo=coords.min(0); hi=coords.max(0); origin=strict.base.ORIGIN
    hood['bounds']=[*map(float,lo),*map(float,hi)]; hood['bboxLonLat']=[*lon_lat_of(*lo,origin),*lon_lat_of(*hi,origin)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,origin)) for x,y in ring] for ring in rings]
    hood['areaKm2']=round(float(board.sum()*R.cell**2/1e6),6)
    hood['pieces']=[{'name':'Exit 12N strict park with protected land','source':'M071 cutoff with editable and returned land protected','cells':int(board.sum()),'touchesOthers':False}]
    for lm in region['landmarks']:
        p=(lm['x'],lm['y']); lm['tier']=0 if point_in_polygons(p,editable) else 1 if point_in_polygons(p,rings) else 2
    return {**r,'region':region,'board':board,'protected':protected,'editable_rings':editable,'returned_rings':returned}

def main():
    p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);args=p.parse_args();args.out.mkdir(parents=True,exist_ok=True)
    r=build();R=r['raster'];(args.out/'land-candidate-region.json').write_text(json.dumps(r['region'],indent=2)+'\n')
    pixels=np.full((R.height,R.width,3),255,dtype=np.uint8)
    pixels[r['park']]=[235,235,235];pixels[r['board']]=[185,185,185];pixels[r['campus']]=[120,120,120];pixels[r['protected']]=[75,75,75];pixels[r['editable'] | r['returned']]=[20,20,20]
    scale=2;im=Image.new('RGB',(R.width*scale,R.height*scale+95),'white');im.paste(Image.fromarray(np.flipud(pixels)).resize((R.width*scale,R.height*scale),Image.Resampling.NEAREST),(0,95));d=ImageDraw.Draw(im)
    d.text((10,8),'EXIT 12N CANDIDATE: STRICT PARK, PROTECTED SITE LAND - NORTH UP',fill='black')
    d.text((10,28),'Light: M071 park   Grey: board   Dark grey: Columbia selection',fill='black')
    d.text((10,48),'Black: editable or returned source land   Mid-grey: protective raster margin',fill='black')
    d.text((10,68),'Black outline: original wedge. Land outside it is retained; see handoff.',fill='black')
    feature=next(f for f in r['source']['data']['ease']['features'] if f['properties']['kind']=='wedge')
    pts=[strict.local_ring(feature['geometry']['coordinates'][0])][0]
    d.line([((x-R.x0)/R.cell*scale,95+(R.height-(y-R.y0)/R.cell)*scale) for x,y in pts],fill='black',width=2)
    im.save(args.out/'land-extent-candidate.png')
if __name__=='__main__':main()

def exact_land_contained(source, board):
    """Strict polygon containment: no boundary contacts, source vertices inside,
    and no board boundary vertices in filled source (which would expose a hole).

    Uses even-odd polygon semantics and exhaustive segment intersection; input
    rings must be valid non-self-intersecting planar boundaries.
    """
    if any(not point_in_polygons(tuple(p),board) for ring in source for p in ring):
        return False
    if any(point_in_polygons(tuple(p),source) for ring in board for p in ring):
        return False
    segments=[(a,b) for ring in board for a,b in zip(ring,ring[1:]+ring[:1])]
    c=np.asarray([s[0] for s in segments]); d=np.asarray([s[1] for s in segments])
    def cross(u,v): return u[...,0]*v[...,1]-u[...,1]*v[...,0]
    for ring in source:
        for a,b in zip(ring,ring[1:]+ring[:1]):
            a=np.asarray(a);b=np.asarray(b); ab=b-a; cd=d-c
            o1=cross(ab,c-a);o2=cross(ab,d-a);o3=cross(cd,a-c);o4=cross(cd,b-c)
            boxes=(np.maximum(np.minimum(a[0],b[0]),np.minimum(c[:,0],d[:,0])) <= np.minimum(np.maximum(a[0],b[0]),np.maximum(c[:,0],d[:,0]))+1e-9) & (np.maximum(np.minimum(a[1],b[1]),np.minimum(c[:,1],d[:,1])) <= np.minimum(np.maximum(a[1],b[1]),np.maximum(c[:,1],d[:,1]))+1e-9)
            if np.any(boxes & (o1*o2 <= 1e-9) & (o3*o4 <= 1e-9)): return False
    return True
