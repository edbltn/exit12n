"""Conservatively reduce the protected-land board's raster-edge outline."""
import argparse
import copy
import heapq
import importlib.util
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from measure_in_local_metres import lon_lat_of, point_in_polygons

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('land_candidate_perf',HERE/'41-land-perf.py')
land=importlib.util.module_from_spec(spec);spec.loader.exec_module(land)


def reduce_ring(ring,R,must_keep,must_exclude,immutable,other_rings,max_move=4.0):
    """Remove corners only if their changed triangle has no protected sample.

    Rings trace a filled raster with filled side on the left, including holes;
    a left turn removes filled area, a right turn adds it. Keep changes within
    a fixed band around the original boundary and preserve its components.
    """
    p=np.asarray(ring,dtype=float); n=len(p)
    if n<=4: return ring
    prev=np.arange(n)-1;prev[0]=n-1; nxt=(np.arange(n)+1)%n
    live=np.ones(n,dtype=bool); versions=np.zeros(n,dtype=int); heap=[]
    def priority(i):
        a,b,c=p[prev[i]],p[i],p[nxt[i]]; u=b-a; w=c-a; area=abs(u[0]*w[1]-u[1]*w[0]); length=np.linalg.norm(c-a)
        return area/(length or 1.0)
    def push(i): heapq.heappush(heap,(priority(i),int(i),int(versions[i])))
    for i in range(n):push(i)
    obstacle_segments=[(q[j],q[(j+1)%len(q)]) for q in other_rings for j in range(len(q))]
    obstacle_a=np.asarray([x[0] for x in obstacle_segments],dtype=float).reshape(-1,2)
    obstacle_b=np.asarray([x[1] for x in obstacle_segments],dtype=float).reshape(-1,2)
    def intersects_other_edges(i):
        l,r=prev[i],nxt[i]; indices=np.flatnonzero(live)
        indices=indices[(indices!=l)&(indices!=i)&(indices!=r)&(nxt[indices]!=l)&(nxt[indices]!=r)]
        c=np.concatenate((p[indices],obstacle_a)); d=np.concatenate((p[nxt[indices]],obstacle_b))
        if not len(c):return False
        a,b=p[l],p[r]; delta=b-a
        cross=lambda u,v: u[...,0]*v[...,1]-u[...,1]*v[...,0]
        bb=(np.maximum(np.minimum(a[0],b[0]),np.minimum(c[:,0],d[:,0])) <= np.minimum(np.maximum(a[0],b[0]),np.maximum(c[:,0],d[:,0]))+1e-9)&(np.maximum(np.minimum(a[1],b[1]),np.minimum(c[:,1],d[:,1])) <= np.minimum(np.maximum(a[1],b[1]),np.maximum(c[:,1],d[:,1]))+1e-9)
        if not bb.any():return False
        c,d=c[bb],d[bb];cd=d-c
        return bool(np.any((cross(delta,c-a)*cross(delta,d-a)<=1e-9)&(cross(cd,a-c)*cross(cd,b-c)<=1e-9)))
    count=n
    while heap and count>4:
        distance,i,v=heapq.heappop(heap)
        if not live[i] or v!=versions[i]:continue
        if distance>max_move: break
        a,b,c=p[prev[i]],p[i],p[nxt[i]]
        cross=lambda x,y: x[...,0]*y[...,1]-x[...,1]*y[...,0]
        turn=float(cross(b-a,c-b))
        if abs(turn)<1e-12: valid=True
        else:
            low=np.minimum(np.minimum(a,b),c);high=np.maximum(np.maximum(a,b),c)
            xlo=max(0,int(np.floor((low[0]-R.x0)/R.cell-.5)));xhi=min(R.width,int(np.ceil((high[0]-R.x0)/R.cell-.5))+1)
            ylo=max(0,int(np.floor((low[1]-R.y0)/R.cell-.5)));yhi=min(R.height,int(np.ceil((high[1]-R.y0)/R.cell-.5))+1)
            # Points on the triangle edge are guarded too: the viewer uses an
            # asymmetric even-odd test for boundary points.
            ys,xs=np.mgrid[ylo:yhi,xlo:xhi]; pts=np.stack((R.x0+(xs+.5)*R.cell,R.y0+(ys+.5)*R.cell),axis=-1)
            ab=cross(b-a,pts-a);bc=cross(c-b,pts-b);ca=cross(a-c,pts-c)
            inside=((ab>=-1e-9)&(bc>=-1e-9)&(ca>=-1e-9))|((ab<=1e-9)&(bc<=1e-9)&(ca<=1e-9))
            critical=immutable[ylo:yhi,xlo:xhi] | (must_keep if turn>0 else must_exclude)[ylo:yhi,xlo:xhi]
            valid=not bool(np.any(inside & critical))
        if not valid or intersects_other_edges(i):continue
        l,r=prev[i],nxt[i];live[i]=False;nxt[l]=r;prev[r]=l;count-=1
        for j in (l,r):versions[j]+=1;push(j)
    return p[live].tolist()

def build(inputs=None):
    base=land.build(inputs);R=base['raster'];original=base['board'];must_keep=base['protected']|base['campus'];must_exclude=base['forbidden'] & ~base['protected']
    boundary=original ^ ndimage.binary_erosion(original,structure=np.ones((3,3)))
    immutable=ndimage.distance_transform_edt(~boundary)>3.0  # >6 m from original board boundary
    rings=copy.deepcopy(base['region']['neighbourhood']['outlines'])
    for i in range(len(rings)):
        rings[i]=reduce_ring(rings[i],R,must_keep,must_exclude,immutable,rings[:i]+rings[i+1:])
    board=land.strict.rasterize_rings(R,rings)
    # Fail closed if a shortcut changes topology or invalidates either vector polygon.
    if np.any(must_keep & ~board) or np.any(must_exclude & board): raise ValueError('simplification violated raster constraints')
    if np.any(immutable & (board ^ original)): raise ValueError('simplification moved beyond the 6 m boundary band')
    if not land.exact_land_contained(base['editable_rings'],rings) or not land.exact_land_contained(base['returned_rings'],rings): raise ValueError('simplification cut protected land')
    region=copy.deepcopy(base['region']);hood=region['neighbourhood'];hood['outlines']=rings
    coords=np.array([p for ring in rings for p in ring]);lo=coords.min(0);hi=coords.max(0);origin=land.strict.base.ORIGIN
    hood['bounds']=[*map(float,lo),*map(float,hi)];hood['bboxLonLat']=[*lon_lat_of(*lo,origin),*lon_lat_of(*hi,origin)]
    hood['outlinesLonLat']=[[list(lon_lat_of(x,y,origin)) for x,y in ring] for ring in rings]
    hood['areaKm2']=round(float(board.sum()*R.cell**2/1e6),6)
    hood['pieces']=[{'name':'Simplified Exit 12N protected land','source':'constrained simplification of protected-land candidate','cells':int(board.sum()),'touchesOthers':False}]
    for lm in region['landmarks']:
        pt=(lm['x'],lm['y']);lm['tier']=0 if point_in_polygons(pt,region['easement']['outlines']) else 1 if point_in_polygons(pt,rings) else 2
    return {'base':base,'region':region,'board':board,'immutable':immutable}

def main():
    p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    r=build();b=r['base'];R=b['raster'];(a.out/'simplified-candidate-region.json').write_text(json.dumps(r['region'],indent=2)+'\n')
    pixels=np.full((R.height,R.width,3),255,dtype=np.uint8);pixels[b['park']]=[235,235,235];pixels[r['board']]=[185,185,185];pixels[b['campus']]=[120,120,120];pixels[b['editable']|b['returned']]=[20,20,20]
    # Dashed visual comparison: dark grey marks the old outline, black the new.
    scale=2;im=Image.new('RGB',(R.width*scale,R.height*scale+95),'white');im.paste(Image.fromarray(np.flipud(pixels)).resize((R.width*scale,R.height*scale),Image.Resampling.NEAREST),(0,95));d=ImageDraw.Draw(im)
    d.text((10,8),'EXIT 12N: LOWER-EDGE CANDIDATE, NORTH UP',fill='black')
    d.text((10,28),'Light: mapped park   Grey: board   Dark grey: retained campus   Black: protected land',fill='black')
    d.text((10,48),'Black line: simplified outline   White: outside board   See handoff for 2 m raster limits',fill='black')
    d.text((10,68),'Source wedge and street cut approximations follow the earlier candidate.',fill='black')
    for ring in r['region']['neighbourhood']['outlines']:
        pts=[((x-R.x0)/R.cell*scale,95+(R.height-(y-R.y0)/R.cell)*scale) for x,y in ring]; d.line(pts+[pts[0]],fill='black',width=1)
    im.save(a.out/'simplified-extent-candidate.png')
if __name__=='__main__':main()
