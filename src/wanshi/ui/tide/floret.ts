// Each fruit is one movable body. The silk isn't a sprite: every fibre has a
// position, tangent, width, depth and individual optical weight. Fine/coarse
// pages share the same botanical anchors; switching quality never moves a seed.
import {Land, point, dice, cos, sin, tau, mix, type P} from './land'
export const SEATS=192, COUNT=166, FLOAT=4, FIRST=2
const R=point
const stem=(t:number):P=>[-.016-1.01*t-.92*t*t+.43*t*t*t,-4*t,.04+.62*t*t]
export function makeBloom(destinations:number){
 const skin=new Land(), strands=new Land(385000), glints=new Float32Array(SEATS*4)
 const seeds:{ay:number;r:number;az:number;spin:number;s:number;curl:number;length:number;life:number}[]=[]
 const rand=dice(382)
 // Rounded profile with a raised edge where the veins catch the light.
 function shell(id:number,loops:number,sides:number,ring:(i:number,a:number)=>[P,number]){
   let prev:[P,number][]=[]
   for(let i=0;i<=loops;i++){
    const row=Array.from({length:sides},(_,j)=>ring(i,j*tau/sides))
    if(i)for(let j=0;j<sides;j++){
     const k=(j+1)%sides
     const [a,ac]=prev[j], [b,bc]=prev[k], [c,cc]=row[j], [d,dc]=row[k]
     skin.tri(a,b,c,ac,bc,cc,id)
     skin.tri(c,b,d,cc,bc,dc,id)
    }
    prev=row
   }
 }
 shell(1,17,16,(j,a)=>{
  const t=j/17,[x,y,z]=stem(t),r=.023+.025*t+.007*Math.exp(-40*t)
  const v=Math.max(0,-.89*cos(a)+.45*sin(a))
  const silk=(.8+.2*cos(a*7+.9*t))*v
  return [R(x+r*cos(a),y-r*.14*cos(a),z+r*sin(a)),
    mix(mix(0x0b2835,0x40746c,silk),0xd8e3b6,silk**6*(.62-.52*t))]
 })
 shell(1,10,18,(j,a)=>{
   const y=cos(j*Math.PI/10),r=.077*sin(j*Math.PI/10)
   const warm=Math.max(0,.7*y-.7*cos(a)*r/.136)
   return [R(r*cos(a),y*.083,r*sin(a)),mix(0x324353,0xceb88e,warm)]
 })
 for(let j=0;j<18;j++){
   const a=j*tau/18,dx=cos(a),dz=sin(a)
   let L=R(.035*dx,-.074,.035*dz),M=L,U=L
   const length=.124+rand()*.111
   for(let k=1;k<=7;k++){
     const t=k/7,r=.032+.097*Math.sin(t*1.7)+t*t*.019, h=.067+t*length
     const b=.028*Math.sin(Math.PI*t)**.61
     const l=R(r*dx-b*dz,-h,r*dz+b*dx)
     const m=R((r+.01)*dx,-h,(r+.01)*dz)
     const u=R(r*dx+b*dz,-h,r*dz-b*dx)
     const c=mix(0x183a48,0x8aa188,Math.max(0,-dx)*.54+.12*t)
     const edge=mix(0x183342,0x515e4d,t*.45)
     skin.tri(L,M,l,edge,c,edge,1)
     skin.tri(l,M,m,edge,c,c,1)
     skin.tri(M,U,m,c,edge,c,1)
     skin.tri(m,U,u,c,edge,edge,1)
     L=l;M=m;U=u
   }
 }
 function fibre(id:number,a:P,b:P,kind:number,alpha:number,endAlpha=alpha){
   const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2]
   const m=126/Math.max(.000001,Math.hypot(dx,dy,dz))
   const ray=((127.5+dx*m)|0)<<16|((127.5+dy*m)|0)<<8|((127.5+dz*m)|0)
   const code=(n:number)=>((kind*64+Math.max(1,Math.min(63,Math.round(n*63))))<<24)|ray
   const l=code(alpha),h=code(endAlpha)
   strands.fibre(a,b,l,h,id)
 }
 for(let i=0;i<COUNT+FLOAT;i++){
   const free=i>=COUNT
   const ay=1-(i+.32+rand()*.28)/COUNT*1.952
   const seed={ay,r:Math.sqrt(Math.max(0,1-ay*ay)),az:i*2.39996323+rand()*.12,
     spin:tau*rand(),s:.933+rand()*.119,curl:rand()*.06-.03,length:free?.66:.624+.095*rand(),life:-1}
   seeds.push(seed)
 }
 // Give every destination an actual, permanent place on the plant. Use the
 // nearest discernible spiral address in the top windward quarter of its
 // view. The rest of the crown is independent of catalogue size and order.
 for(let n=0;n<Math.min(COUNT,destinations);n++){
   const heading=n*tau/destinations
   const targetY=.66+.21*sin(2.42*n)
   let best=-1,loss=Infinity
   for(let k=0;k<COUNT;k++){
     const s=seeds[k]
     if(s.life>=0)continue
     const a=s.az+heading-.34
     const l=(targetY-s.ay)**2+.83*(1-cos(a))
     if(l<loss){best=k;loss=l}
   }
   seeds[best].life=n
 }
 for(let i=0;i<seeds.length;i++){
   const id=i+FIRST,free=i>=COUNT,seed=seeds[i],leader=seed.life!==-1
   const c=seed.curl,h=seed.length
   // Tapered fluted achenes. Finite geometry: depth-test fibres against
   // the opaque centre, not against each other (order independent).
   const sides=leader?8:free?5:4
   const n=leader?5:3
   shell(id,n,sides,(j,a)=>{
    const u=j/n,rad=(leader?.0115:.009)*(.11+Math.sin(Math.PI*u)**.82)*(1.08+.18*cos(a*5))
    const light=.47-.38*cos(a)+.12*sin(a*3)
    return [R(rad*cos(a),u*(free?.092:.044),rad*sin(a)),mix(mix(0x202633,0x90724f,light),0xffdfa2,light**3*(.14+.26*u))]
   })
   const apex=R(c,h,.008),heel=R(0,free?.09:.043,0)
   // The first apparent line is the beak. Coarse samples keep all fruit.
   strands.layer(fine=>{
     const d=dice(9001+i)
     if(free||fine){
      const mid=R(.79*c,.5*(h+.157),.002)
      fibre(id,heel,mid,1,.99,.66);fibre(id,mid,apex,1,.66,.87)
     }else fibre(id,heel,apex,1,.92,.79)
     // Airy porous dish of unequal-length hairs. Each droops a little, each
     // has its own highlight. Common subsequence prevents LOD shape popping.
     const hairs=leader?(fine?61:36):free?34:fine?36:18
     for(let j=0;j<hairs;j++){
       const a=j*2.39996323+d()*.041
       const length=(.179+.095*d())*(free?1.2:.952)
       const sweep=(leader?.247:.219)+d()*(free?.34:.303)+.17*cos(a+seed.spin)+.099*sin(seed.spin)
       const x=cos(a)*length,z=sin(a)*length,y=sweep*length
       const tip=R(c+x,h+y,.008+z)
       if(j===11)glints.set([tip[0],tip[1],tip[2],leader?1:0],id*4)
       const k=(.42+.56*d())*(fine||free?1:1.61)*(leader?.8:1)
       const inner=R(c+x*.058,h+y*.053,.008+z*.058)
       if(leader||free||fine&&j%3!==0){
        const m=.49+.07*sin(33*a)
        const bend=.163*sin(1.15+seed.spin)+.072*cos(j*2)
        const mid=R(c+x*m-z*bend,h+m*y-.019-.014*sin(a+seed.spin),.008+z*m+x*bend)
        fibre(id,inner,mid,0,.22,k*.61)
        fibre(id,mid,tip,0,k*.61,k*.22)
        if(j%5===0&&!free)fibre(id,inner,tip,2,.31,.043)
        if(leader&&j%5===0){
         const split=R(tip[0]-.042*z,tip[1]-.003,.008+z*.95)
         fibre(id,mid,split,0,k*.34,.064)
        }
       }else fibre(id,inner,tip,0,.067,k*.63)
     }
   },free?0:.016,1.95)
 }
 return {land:strands,solid:skin,seeds,glints}
}
export type Bloom=ReturnType<typeof makeBloom>

