// Worker-safe geometry in grid metres. A corridor is an explicit centreline-width
// fallback, not the much larger editable easement. Width includes round end caps.
export type XY = [number, number];
export interface RouteDomain {
  corridor?: { points: XY[]; widthM: number };
  widthM: number;
  board?: XY[][];
  forbidden?: XY[][][];
}
export function lineDistance(x: number, y: number, points: XY[]): number {
  let d = Infinity;
  for (let i=1;i<points.length;i++) {
    const a=points[i-1]!, b=points[i]!, dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy || 1)));
    d=Math.min(d,Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy));
  }
  return d;
}
function inside(x:number,y:number,rings:XY[][]):boolean {
  let yes=false;
  for(const ring of rings) for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const a=ring[i]!,b=ring[j]!;
    if((a[1]>y)!==(b[1]>y) && x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])) yes=!yes;
  }
  return yes;
}
function edgeDistance(x:number,y:number,rings:XY[][]):number {
  return Math.min(...rings.map(r=>lineDistance(x,y,[...r,r[0]!])));
}
export function domainAllows(d:RouteDomain,x:number,y:number,margin=0):boolean {
  const radius=d.widthM/2+margin;
  if(d.corridor && lineDistance(x,y,d.corridor.points)+radius>d.corridor.widthM/2+1e-8) return false;
  if(d.board && (!inside(x,y,d.board) || edgeDistance(x,y,d.board)<radius)) return false;
  for(const rings of nearbyForbidden(d,x,y,radius)) {
    if(inside(x,y,rings)||edgeDistance(x,y,rings)<=radius) return false;
  }
  return true;
}
/** The clearance margin bounds what could happen between samples, even for thin barriers. */
export function segmentAllowed(d:RouteDomain,a:XY,b:XY):boolean {
  const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
  const n=Math.max(1,Math.ceil(length/.5));
  for(let i=0;i<=n;i++) if(!domainAllows(d,a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n,length/n/2)) return false;
  return true;
}

// Spatial buckets avoid scanning thousands of distant building rings for every
// search edge. The map is immutable for the lifetime of a routing request.
const indexes=new WeakMap<RouteDomain,Map<string,XY[][][]>>();
function nearbyForbidden(d:RouteDomain,x:number,y:number,radius:number):XY[][][] {
  let index=indexes.get(d);
  if(!index) {
    index=new Map();
    for(const rings of d.forbidden??[]) {
      let w=Infinity,e=-Infinity,s=Infinity,n=-Infinity;
      for(const r of rings) for(const p of r){w=Math.min(w,p[0]);e=Math.max(e,p[0]);s=Math.min(s,p[1]);n=Math.max(n,p[1]);}
      for(let c=Math.floor(w/32);c<=Math.floor(e/32);c++) for(let r=Math.floor(s/32);r<=Math.floor(n/32);r++) {
        const key=`${c},${r}`,bucket=index.get(key)??[];bucket.push(rings);index.set(key,bucket);
      }
    }
    indexes.set(d,index);
  }
  const found=new Set<XY[][]>();
  for(let c=Math.floor((x-radius)/32);c<=Math.floor((x+radius)/32);c++) for(let r=Math.floor((y-radius)/32);r<=Math.floor((y+radius)/32);r++) for(const rings of index.get(`${c},${r}`)??[]) found.add(rings);
  return [...found];
}
