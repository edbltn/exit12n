"""Strict, offline Exit 12N board candidate with conservative park exclusion."""
import argparse
import copy
import importlib.util
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from draw_the_study_areas import trace_outlines
from measure_in_local_metres import local_xy, lon_lat_of, point_in_polygons

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('extent_candidate_perf', HERE/'41-extent-perf.py')
base=importlib.util.module_from_spec(spec); spec.loader.exec_module(base)

def rasterize_rings(R, rings):
    """Even-odd fill at cell centres, matching the viewer's insideRings predicate."""
    result=np.zeros((R.height,R.width),dtype=bool)
    xs=R.x0+(np.arange(R.width)+.5)*R.cell
    for row in range(R.height):
        y=R.y0+(row+.5)*R.cell; crossings=[]
        for ring in rings:
            for a,b in zip(ring,ring[1:]+ring[:1]):
                if (a[1]>y)!=(b[1]>y): crossings.append(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]))
        crossings.sort()
        result[row]=np.searchsorted(crossings,xs,side='right')%2==1
    return result

def local_ring(r): return [list(local_xy(lat,lon,base.ORIGIN)) for lon,lat in r]

def exact_rings(R, mask):
    result=[]
    for a in trace_outlines(mask):
        # Keep every corner, remove only collinear raster edge vertices; no simplification can cross a forbidden cell.
        prev=np.roll(a,1,axis=0); nxt=np.roll(a,-1,axis=0)
        u=a-prev; v=nxt-a
        a=a[(u[:,0]*v[:,1]-u[:,1]*v[:,0])!=0]
        result.append([[float(R.x0+x*R.cell),float(R.y0+y*R.cell)] for x,y in a])
    return result

def build(inputs=None):
    b=base.build(inputs); R=b['raster']; d=b['data']; src=b['masks']; region=copy.deepcopy(b['region'])
    wedge=local_ring(next(f for f in d['ease']['features'] if f['properties']['kind']=='wedge')['geometry']['coordinates'][0])
    returned_rings=[local_ring(r) for r in next(f for f in d['ease']['features'] if f['properties']['kind']=='returned')['geometry']['coordinates']]
    returned=rasterize_rings(R,returned_rings); editable=rasterize_rings(R,region['easement']['outlines']); w=rasterize_rings(R,[wedge])
    park=np.zeros_like(w)
    for p in d['pieces']['parks']:
        if p['id']=='M071':
            for poly in p['polygons']: park |= rasterize_rings(R,[local_ring(r) for r in poly])
    # At least one full raster cell of margin on both sides protects against ambiguous edge cells.
    forbidden=ndimage.binary_dilation(park,structure=np.ones((3,3))) & ~ndimage.binary_erosion(w,structure=np.ones((3,3)))
    board=(src['extent'] | returned | editable | src['campus']) & ~forbidden
    rings=exact_rings(R,board); hood=region['neighbourhood']; hood['outlines']=rings
    coords=np.array([p for ring in rings for p in ring]); lo=coords.min(0); hi=coords.max(0)
    hood['bounds']=[*map(float,lo),*map(float,hi)]; hood['bboxLonLat']=[*lon_lat_of(*lo,base.ORIGIN),*lon_lat_of(*hi,base.ORIGIN)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,base.ORIGIN)) for x,y in ring] for ring in rings]
    hood['areaKm2']=round(float(board.sum()*R.cell**2/1e6),6)
    hood['pieces']=[{'name':'Strict Exit 12N extent candidate','source':'wedge, Columbia campus and named streets; conservative M071 cutoff','cells':int(board.sum()),'touchesOthers':False}]
    for lm in region['landmarks']:
        pt=(lm['x'],lm['y']); lm['tier']=0 if point_in_polygons(pt,region['easement']['outlines']) else 1 if point_in_polygons(pt,rings) else 2
    return dict(region=region,raster=R,board=board,park=park,wedge=w,forbidden=forbidden,editable=editable,returned=returned,campus=src['campus'],source=b)

def main():
    p=argparse.ArgumentParser(); p.add_argument('--out',type=Path,required=True); a=p.parse_args(); a.out.mkdir(parents=True,exist_ok=True)
    r=build(); R=r['raster']; (a.out/'strict-candidate-region.json').write_text(json.dumps(r['region'],indent=2)+'\n')
    scale=2; pixels=np.full((R.height,R.width,3),255,dtype=np.uint8)
    pixels[r['park']]=[235,235,235]; pixels[r['board']]=[180,180,180]; pixels[r['campus'] & r['board']]=[125,125,125]; pixels[r['editable']]=[20,20,20]
    pixels[(r['editable'] | r['returned']) & r['forbidden']]=[80,80,80]
    im=Image.new('RGB',(R.width*scale,R.height*scale+95),'white'); im.paste(Image.fromarray(np.flipud(pixels)).resize((R.width*scale,R.height*scale),Image.Resampling.NEAREST),(0,95)); draw=ImageDraw.Draw(im)
    draw.text((10,8),'STRICT EXIT 12N CANDIDATE - DISCONNECTED BOARD, NORTH UP',fill='black')
    draw.text((10,28),'Light: M071 source park   Grey: exported board   Dark grey: retained campus',fill='black')
    draw.text((10,48),'Black: editable land   Mid-grey within black: source land excluded from board by park cutoff',fill='black')
    draw.text((10,68),'Wedge boundary: black line. See strict handoff for source conflict and raster margin.',fill='black')
    feature=next(f for f in r['source']['data']['ease']['features'] if f['properties']['kind']=='wedge')
    pts=[local_xy(lat,lon,base.ORIGIN) for lon,lat in feature['geometry']['coordinates'][0]]
    draw.line([((x-R.x0)/R.cell*scale,95+(R.height-(y-R.y0)/R.cell)*scale) for x,y in pts],fill='black',width=2)
    im.save(a.out/'strict-extent-candidate.png')
if __name__=='__main__': main()
