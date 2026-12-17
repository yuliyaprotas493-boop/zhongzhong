// The source is a field of triangles, not a set of pre-rendered images.
// 20 bytes/vertex. Wind and material live on the geometry so switching the
// renderer or the screen-space precision never switches the player's world.
import { DagResidencyState } from './mesh/dag-residency'
import { OrbitCamera, type Vec3 } from './mesh/math'
export type P=Vec3
export const tau=Math.PI*2, sin=Math.sin,cos=Math.cos
export const point=(x:number,y:number,z:number):P=>[x,y,z]
export function mix(a:number,b:number,k:number){
 k=Math.max(0,Math.min(1,k))
 return ((a>>16)+( (b>>16)-(a>>16) )*k)<<16 | ((a>>8&255)+((b>>8&255)-(a>>8&255))*k)<<8 | ((a&255)+((b&255)-(a&255))*k)
}
export function dice(seed:number){
 let a=(seed*8962469+412619)>>>0
 return ()=>{a=Math.imul(1664525,a)+1013904223>>>0;return a/4294967296}
}
const MAX=112
// Strands use four distinct vertices for two triangles, always in that
// exact optical order. The two shared corners must match on both GPUs.
export function stitches(out:Uint32Array,count:number,start=0){
 for(let i=0,j=start;i<count;i+=6,j+=4){
   out[start+i]=j;out[start+i+1]=j+1;out[start+i+2]=j+2
   out[start+i+3]=j+2;out[start+i+4]=j+1;out[start+i+5]=j+3
 }
}
type Cluster={first:number;n:number;s:number[];page:number}
type Page={parentGroups:number[];childGroups:number[];pageId:number;lodLevel:number;s:number[];err:number;first:number;last:number}
export class Land {
 verts:Float32Array
 u:Uint32Array
 constructor(words=140000){this.verts=new Float32Array(words);this.u=new Uint32Array(this.verts.buffer)}
 cursor=0
 clusters:Cluster[]=[]
 pages:Page[]=[]
 sphere(first:number,end:number,spread:number) {
  const a=this.verts
  let l=1e6,r=-1e6,t=1e6,b=-1e6,n=1e6,f=-1e6
  for(let i=first;i<end;i+=5){
    l=Math.min(l,a[i]);r=Math.max(r,a[i]);t=Math.min(t,a[i+1]);b=Math.max(b,a[i+1]);n=Math.min(n,a[i+2]);f=Math.max(f,a[i+2])
  }
  return [(l+r)/2,(t+b)/2,(n+f)/2,Math.hypot(r-l,b-t,f-n)*.5+spread]
 }
 // Only the strands submit virtual pages (two triangles per 20 words).
 layer(draw:(fine:boolean)=>void,err=0,spread=.015) {
  const root=this.pages.length
  for(let level=0;level<=(err>0?1:0);level++){
   const first=this.cursor, pageId=root+level
   draw(!err||level===1)
   const page:Page={pageId,parentGroups:level?[root]:[],childGroups:!level&&err?[root+1]:[],lodLevel:!level&&err?1:0,s:this.sphere(first,this.cursor,spread),err:!level&&err?err:0,first:this.clusters.length,last:0}
   if(first===this.cursor)throw Error('Empty geometry cluster')
   for(let i=first;i<this.cursor;i+=MAX*10){
    const end=Math.min(this.cursor,i+MAX*10)
    this.clusters.push({first:i/5,n:(end-i)/10,s:this.sphere(i,end,spread),page:pageId})
   }
   page.last=this.clusters.length;this.pages.push(page)
  }
 }
 put(p:P,col:number,motion:number){
   const a=this.verts,o=this.cursor
   a[o]=p[0];a[o+1]=p[1];a[o+2]=p[2];this.u[o+3]=col;a[o+4]=motion;this.cursor+=5
 }
 private reserve(){
   if(this.cursor+20>this.verts.length){
    const u=new Uint32Array(this.verts.length*2);u.set(this.u);this.u=u;this.verts=new Float32Array(u.buffer)
   }
 }
 fibre(a:P,b:P,l:number,h:number,id:number){
   this.reserve()
   this.put(a,l,-id);this.put(a,l,id);this.put(b,h,-id);this.put(b,h,id)
 }
 tri(a:P,b:P,c:P,col:number,bc=col,cc=col,aw=0,bw=aw,cw=aw){
   this.reserve()
   this.put(a,col,aw);this.put(b,bc,bw);this.put(c,cc,cw)
 }
 // Each page carries one complete pappus at one detail level.
 pack(){
   const {pages,clusters}=this, n=clusters.length,p=pages.length
   const meta={header:{totalGroups:p,totalPages:p},groups:pages,pages:pages.map(g=>({groups:[g.pageId]})),groupCanBypass:new Uint8Array(p)}
   const dag=new DagResidencyState(meta)
   const roots=pages.filter(g=>!g.parentGroups.length).map(g=>g.pageId)
   const refined=pages.filter(g=>g.parentGroups.length).map(g=>g.pageId)
   dag.reset(roots,i=>!pages[i].parentGroups.length)
   dag.onPagesInstalled(refined,()=>true)
   if(dag.groupReady.includes(0))throw Error('Mesh did not become resident')
   const table=new Uint32Array(p+dag.groupBitWords.length)
   table.set(dag.groupBitWords,p)
   const pool=new Uint32Array(n*3), raw=new Uint32Array(n*20), a=new Float32Array(raw.buffer)
   const caps=[0,0,0,0]
   for(let i=0;i<n;i++){
     const q=clusters[i],g=pages[q.page],parent=pages[g.parentGroups[0]]
     const h=i*6,c=6*n+i*14
     a.set(parent?.s??g.s,h);a[h+4]=parent?parent.err:1e25;raw[h+5]=(g.pageId<<8)|g.lodLevel
     a.set(q.s,c);a.set(g.s,c+4);a[c+8]=g.err;raw[c+9]=0x7f000000;raw[c+10]=g.pageId
     raw[c+11]=g.childGroups[0]??0xffffffff;raw[c+12]=i*3;raw[c+13]=q.n<<16
     pool[i*3]=q.first;caps[q.n<=48?0:q.n<=84?1:q.n<=112?2:3]++
   }
   return {table,pool,raw,caps,roots:roots.length,refined:refined.length}
 }
 // Used on hardware without WebGPU. Equal cut, frustum planes and projection.
 visible(cam:OrbitCamera,H:number,px:number,emit:(start:number,count:number)=>void) {
   const planes=cam.frustumPlanes,eye=cam.eyePos,projection=cam.getProjScale(H)
   let first=-1, count=0,tri=0
   const close=()=>{if(count)emit(first,count);count=0;first=-1}
   for(const g of this.pages){
    const {s,err}=g.parentGroups.length?this.pages[g.parentGroups[0]]:g
    if(err){
     const refine=err*projection>Math.max(Math.hypot(eye[0]-s[0],eye[1]-s[1],eye[2]-s[2])-s[3],.02)*px
     if(refine!==!!g.parentGroups.length)continue
    }
    cluster: for(let k=g.first;k<g.last;k++){
     const c=this.clusters[k],v=c.s
     for(let j=0;j<24;j+=4)if(planes[j]*v[0]+planes[j+1]*v[1]+planes[j+2]*v[2]+planes[j+3]<-v[3])continue cluster
     if(first+count!==c.first*1.5){close();first=c.first*1.5}
     count+=c.n*3;tri+=c.n
    }
   }
   close();return tri
 }
}
