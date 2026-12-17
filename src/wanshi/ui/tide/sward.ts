import {dice} from './land'
// All plants have an immutable 3D root, a signed elasticity and one
// spikelet. A gesture moves the pupil, never the ground. Fine and lite
// draw nested subsets of the same field with no per-frame buffer writes.
export const meadow=198,nearest=16,joints=7
export function sow(){
 const b=new Float32Array((meadow+nearest)*8),random=dice(42312)
 for(let k=0;k<meadow+nearest;k++){
  const near=k>=meadow
  const x=near?((k%2?1:-1)*(.401+.208*random())):((k*.61803398875)%1-.5)*1.43
  const u=random(),c=Math.sin(11*x+1.1),mass=.5+.5*Math.sin(34*x+1.26*c)
  const z=near?.52+.27*u:1.062+.61*u+.58*u*u
  const floor=near?.946+.087*random():.832-.143*u+.032*c+.036*random()
  const plume=near?random()>.55:random()<.069+.153*mass
  const height=near?.166+.201*random():.064+(.042+.079*(1-u)+.043*mass)*random()+(plume?.031+.061*random():0)
  const slant=near?-Math.sign(x)*(.03+.46*random()):.635*(random()-.464)+.114*c+.083*(mass-.4)
  b.set([x,z,floor,height,slant,.33+random()*.65,random(),plume?.25+random()*.75:0],k*8)
 }
 // Persistent groups have an actual base. Paired leaves bow out from
 // the same root; their stiffness and depth keep the silhouettes apart.
 for(const [i,x,z,y,h,bend,strength] of [
  [0,-.452,1.19,.812,.269,.226,.88],[3,-.427,1.28,.808,.211,.098,.61],
  [6,-.474,1.14,.82,.238,-.199,.83],[9,.352,1.32,.784,.245,-.348,.58],
  [12,.399,1.23,.81,.251,.053,.83],
 ]){
   b.set([x,z,y,h,bend,.836,.27+.026*i,strength],i*8)
   b.set([x+.004,z-.018,y+.015,h*.79,bend-.505,.117,.414,0],(i+1)*8)
   b.set([x-.005,z+.033,y+.026,h*.84,bend+.337,.265,.938,0],(i+2)*8)
 }
 return new Uint32Array(b.buffer)
}
