import type {View} from './render'
const {sin,cos,abs,max,min,sqrt,PI}=Math
const tau=PI*2, ice=0xebfaff, warm=0xffe4b2, night=0x10203b
const curve=(x:number)=>{x=min(1,max(0,x));return x*x*(3-2*x)}
const hue=(a:number,b:number,x:number)=>((a>>16)*(1-x)+(b>>16)*x)<<16|
 ((a>>8&255)*(1-x)+(b>>8&255)*x)<<8|(((a&255)*(1-x)+(b&255)*x)|0)
// Lateral position in flower radii, local foot height, wind-borne lift.
const perches:Record<string,readonly[number,number,number]>={
 '历史正剧':[.28,23,0],'社会派悬疑':[.28,23,0],'武侠':[.37,26,0],
 '商战创业':[.47,16,0],'末世重建':[.18,19,0],
 '刑侦':[.327,22,0],'都市异能':[.398,28,36],'朝堂权谋':[.223,20,0],
 '娱乐圈':[.32,20,4],'婚恋家庭':[.321,18,0],'校园成长':[.249,18,0],
 '谍战':[.303,15,1.75],'心理悬疑':[.256,27,0],'网游':[.41,22,0],
 '探险寻宝':[.28,20,0]
}
export const STREAM_BYTES=112*1024

// A strand may thicken into a petal, a wing or a translucent fold. There
// are no glyph sprites: all points, including the veil between achene and
// calyx, are moved by the current pose. The low-cost path uses fewer
// samples for long arcs, not a different set of shapes.
export class Weather {
 pool=new Float32Array(STREAM_BYTES/4)
 n=0
 label=''
 private occlusion=0
 private active=-1;private extent=0;private pulse=0
 // The wind-borne form and its seed have exactly the same action:
 // inspect this choice, never launch a story without confirmation.
 pick(x:number,y:number,width:number,height:number){
  const dx=(x-.5-this.hx*.5)*width,dy=(y-.5+this.hy*.5)*height
  return this.active>=0&&Math.hypot(dx,dy)<=max(22,this.extent*height)?this.active:-1
 }
 private x=0;private y=0;private w=1;private h=1
 private a=1;private s=0;private c=1;private t=0;private breeze=0;private lite=false
 private px=1;private roll=0;private hx=0;private hy=0;private tilt=0
 private pt(x:number,y:number,col:number,a:number){
  const i=this.n,v=this.pool
  v[i]=this.x+this.w*(this.c*x-this.s*y)
  v[i+1]=this.y-this.h*(this.c*y+this.s*x)
  v[i+2]=col;v[i+3]=min(1,max(0,a*this.a))
  this.n+=4
 }
 private pose(dx=0,dy=0,angle=0,k=1){
  this.x=this.hx+this.w*dx
  this.y=this.hy-this.h*dy
  this.c=k*cos(angle+this.tilt);this.s=k*sin(angle+this.tilt)
  this.px=this.roll/k
 }
 private face(x:number,y:number,u:number,v:number,s:number,t:number,c:number,b=c,d=c,a=1,e=a,f=a){
  this.pt(x,y,c,a);this.pt(u,v,b,e);this.pt(s,t,d,f)
 }
 private quad(x:number,y:number,u:number,v:number,s:number,t:number,m:number,n:number,c:number,b=c,d=c,h=b,a=1){
  this.face(x,y,u,v,s,t,c,b,d,a);this.face(s,t,m,n,x,y,d,h,c,a)
 }
 private disc(x:number,y:number,rx:number,ry:number,c:number,d=c,a=1,b=a,k=14){
  let u=x+rx,v=y
  for(let j=1;j<=k;j++){
   const s=x+rx*cos(tau*j/k),t=y+ry*sin(tau*j/k)
   this.face(x,y,u,v,s,t,c,d,d,a,b,b)
   if(b>.03&&rx>3&&ry>3){
    const dx=(u-x)/rx*this.px,dy=(v-y)/ry*this.px
    const Dx=(s-x)/rx*this.px,Dy=(t-y)/ry*this.px
    this.face(u,v,u+dx,v+dy,s+Dx,t+Dy,d,d,d,b*.88,0,0)
    this.face(u,v,s+Dx,t+Dy,s,t,d,d,d,b*.88,0,b*.88)
   }
   u=s;v=t
  }
 }
 private glow(x:number,y:number,r:number,col:number,a:number,h=1){
  this.disc(x,y,r,r*h,col,col,a,0,this.lite?10:14)
 }
 // Quadratic ribbon with analytic normal, variable radius, subpixel
 // energy conservation, and feathered sides instead of aliased hairlines.
 private arc(x:number,y:number,u:number,v:number,s:number,t:number,start:number,end:number,c:number,a=1,d=c,b=a,pieces=9){
  const steps=this.lite&&pieces>5?Math.ceil(.67*pieces):pieces
  let ex=0,ey=0,ox=0,oy=0,r=0,m=0
  for(let j=0;j<=steps;j++){
   const f=j/steps,g=1-f,dx=g*(u-x)+f*(s-u),dy=g*(v-y)+f*(t-v)
   const bx=(x*g+u*f)*g+(u*g+s*f)*f,by=(y*g+v*f)*g+(v*g+t*f)*f
   const width=g*start+f*end
   const amount=max(.85*this.px,width+.28*this.px)
   const k=amount/max(.001,sqrt(dx*dx+dy*dy))
   const nx=-dy*k,ny=dx*k,z=hue(c,d,f),l=(g*a+f*b)*min(1,width/amount*1.45)
   if(j){
    for(let i=-1;i<=1;i+=2){
     this.face(ex,ey,ex+ox*i,ey+oy*i,bx+nx*i,by+ny*i,r,r,z,m,0,0)
     this.face(ex,ey,bx+nx*i,by+ny*i,bx,by,r,z,z,m,0,l)
    }
   }
   ex=bx;ey=by;ox=nx;oy=ny;r=z;m=l
  }
 }
 private line(x:number,y:number,s:number,t:number,w:number,c:number,a=1,b=a,d=c){
  this.arc(x,y,(x+s)/2,(y+t)/2,s,t,w,w,c,a,d,b,1)
 }
 // One curved plane. The two boundaries may meet at the same tip, cross
 // to describe a folded sheet or form a section of a ribbed lampshade.
 private fold(x:number,y:number,u:number,v:number,s:number,t:number,X:number,Y:number,U:number,V:number,S:number,T:number,c:number,d:number,h:number=c,b=d,a=1,z=a,steps=8){
  const n=this.lite&&steps>5?Math.ceil(.68*steps):steps
  let p=x,q=y,P=X,Q=Y,m=c,l=d,j=a
  for(let i=1;i<=n;i++){
   const f=i/n,g=1-f
   const xx=(x*g+u*f)*g+(u*g+s*f)*f,yy=(y*g+v*f)*g+(v*g+t*f)*f
   const XX=(X*g+U*f)*g+(U*g+S*f)*f,YY=(Y*g+V*f)*g+(V*g+T*f)*f
   const r=hue(c,h,f),k=hue(d,b,f),o=g*a+f*z
   this.face(p,q,P,Q,XX,YY,m,l,k,j,j,o);this.face(XX,YY,xx,yy,p,q,k,r,m,o,o,j)
   p=xx;q=yy;P=XX;Q=YY;m=r;l=k;j=o
  }
 }
 private soften(x:number,y:number,q:number,r:number,col:number,a:number){
  if(a<.33)return
  const v=this.px*.55
  this.line(x,y,q,r,v,col,a*.69,a*.69)
 }
 private leaf(x:number,y:number,u:number,v:number,U:number,V:number,s:number,t:number,c:number,d:number,h=c,a=1,b=a,n=8){
  this.fold(x,y,u,v,s,t,x,y,U,V,s,t,c,d,h,h,a,b,n)
 }
 // Small occluders sit between the nearer and farther fibres. The same
 // projected twelfth bristle drives specular response in WebGPU and GL.
 // Shade only those fibres; no mask texture, screen pass or hit target.
 veil(v:View,tips:Float32Array,first:number,count:number){
  if(!this.occlusion)return
  const a=v.poses,M=v.cam.viewProjMatrix
  const dx=1/(this.w*47),dy=1/(this.h*36)
  for(let j=first;j<count+first;j++){
   const p=j*16,k=j*4,f=a[p+15]
   if(f>1.17)continue
   const u=tips[k]*f,h=tips[k+1],w=tips[k+2]*f
   const x=a[p]*u+a[p+4]*h+a[p+8]*w+a[p+3]
   const y=a[p+1]*u+a[p+5]*h+a[p+9]*w+a[p+7]
   const z=a[p+2]*u+a[p+6]*h+a[p+10]*w+a[p+11]
   const s=1/(M[3]*x+M[7]*y+M[11]*z+M[15])
   const i=((M[0]*x+M[4]*y+M[8]*z+M[12])*s-this.hx)*dx
   if(abs(i)>1)continue
   const b=((M[1]*x+M[5]*y+M[9]*z+M[13])*s-this.hy)*dy
   const d=i*i+b*b
   if(d>=1)continue
   const l=this.occlusion*curve(1-d)
   a[p+12]*=1-.33*l
   a[p+13]+=.89*l
  }
 }
 paint(names:string[],q:number,sweep:number,v:View,breeze:number,still:boolean){
  this.n=0;this.active=-1;this.occlusion=0
  const len=names.length,i=Math.round(q),id=(i%len+len)%len,title=names[id]
  this.label=title
  if(title==='种种')return
  const arc=i-q,gaze=v.action[2],flight=v.action[1],press=still?0:v.action[3]
  const turn=curve((.50-abs(arc))/.37)*(1-sweep)
  this.a=turn*(1-curve(flight*2.8))*(1-.46*gaze)
  if(this.a<.02)return
  const W=v.s[0],H=v.s[1],wide=curve((W/H-.69)/.59)
  const t=this.t=v.s[3]
  this.breeze=breeze;this.pulse=press
  this.lite=v.error>3
  const scale=min(.00276*W,.00192*H)*(1-.22*gaze-.31*(1-turn)+.041*press)
  this.roll=1/scale;this.w=2*scale/W;this.h=2*scale/H
  // In the breathing space between the real selected crown and its plant,
  // not an unrelated sky coordinate. The eye follows one continuous arc.
  const slot=id*4
  const sx=v.sites[slot],sy=v.sites[slot+1]
  const headX=.5+(v.body[0]-.5)*H/W
  const crownY=v.body[1]-v.body[2]*.76
  const aimX=(.59+.045*wide)*sx+(.41-.045*wide)*headX
  const aimY=min(sy*.46+crownY*.54-.054+.025*wide,.154+wide*.054)
  // Outliers fall along the arc of the crown, not on a fixed row of icons.
  // Each motif has its own range of motion and distance to the seed.
  const drifting=/仙侠|现代言情|恋爱|灵异|电竞/.test(title)
  const far=/历史|社会|末世求生/.test(title)
  const stillAir=/法医|刑侦|心理|寻宝|网游/.test(title)
  const float=drifting?.047:far?.004:stillAir?.012:.026
  const dx=(float*sin(.49*t+id)+.009*breeze+.077*arc)
  let x=max(.26,min(sx-.224+.067*wide,aimX))+.7*dx
  let y=max(.132+.056*wide,aimY)+.32*float*cos(.98*t+id)+.008*press
  if(far){
   x-=.125*(1-wide)
   y=.47*crownY+.043+wide*.092
  }else if(/规则|重建|古代|朝堂|谍战|校园/.test(title)){
   x-=.124*(1-wide)+.024*wide
   y-=.009
  }else if(/武侠|娱乐|创业/.test(title)){
   x-=.082*(1-wide)
   y+=.028
  }
  // An object may perch on the thistledown, travel in the wind above it
  // or straddle both. Heel and drift are offsets, not screen positions.
  // Every landing follows the same moving crown, even during a reverse.
  const seat=perches[title],r=v.body[2]
  const draft=.073*arc+.079*v.action[0]+.054*press
  let under=0,z=0
  if(seat){
   const [along,heel,lift]=seat
   z=min(.69,along+.255*wide+.023*arc+lift*.0015*sin(t*.8+id))
   x=headX+r*H/W*z+.004*dx
   under=heel+lift*(.86+.17*sin(t*1.1+id)+.19*breeze-.44*press)+draft*34
   y=v.body[1]-r*sqrt(.748*.748-z*z)-under*scale/H
   y=max(.105+.012*wide,min(.35,y))
  }else y=max(.1+.014*wide,min(.26,y))
  if(turn>.98&&gaze<.04&&flight<.01){this.active=id;this.extent=scale*33/H}
  this.a*=far?.86:seat?.978:.91
  if(seat&&under<32)this.occlusion=this.a
  this.hx=x*2-1;this.hy=1-2*y
  this.tilt=(far?.07:1)*(.043*breeze+.033*sin(t*.91+id)+.065*press)+.36*arc+.081*draft
  this.pose(0,0,-this.tilt)
  const cx=(sx-x)*W/scale,cy=(sy-y)*H/scale
  const rx=max(-141,(headX-x)*W/scale),ry=min(115,(crownY-y)*H/scale)
  const c=hue(ice,0xffcd88,v.sky[0]*.51)
  // The high fibres of the dome separate at the tip; more strands lift
  // on a press and the arc recoils into the selected pappus on release.
  const amount=1+.48*press+.16*abs(breeze)
  if(press>.01||abs(arc)>.006||gaze>.012)for(let k=-1;k<=(this.lite?0:1);k++){
   const spread=(11+7*sin(.95*t+k*.77))*k*amount
   const shade=(k?.16:.26)*min(1,.03+press*2+abs(arc)*4+gaze*.5)
   this.arc(rx-4,ry+15,rx*.49,spread-9,-9-k*8,3+k*4,.18,.43,c,.007,ice,shade,12)
   this.arc(8-k,3+k*3,cx*.63,cy-24+spread,cx,cy,.48,.25,ice,shade,c,.025,12)
  }
  this.pose()
  switch(title){
   case '仙侠':this.crane();break
   case '规则怪谈':this.rain();break
   case '现代言情':this.blossom();break
   case '古代言情':this.lantern();break
   case '青春恋爱':this.plane();break
   case '末世求生':this.eclipse();break
   case '刑侦':this.print();break
   case '都市异能':this.prism(cx,cy,under);break
   case '灵异怪谈':this.moth();break
   case '末世重建':this.sapling();break
   case '朝堂权谋':this.fan();break
   case '娱乐圈':this.film();break
   case '婚恋家庭':this.vows();break
   case '商战创业':this.sail();break
   case '历史正剧':this.eaves();break
   case '武侠':this.bamboo();break
   case '校园成长':this.book();break
   case '谍战':this.secret();break
   case '社会派悬疑':this.window();break
   case '心理悬疑':this.glass();break
   case '法医':this.dna(((headX-x)*W+.25*r*H)/scale,(v.body[1]-y-.70*r)*H/scale,cx,cy);break
   case '网游':this.crystal();break
   case '电竞':this.swift();break
   case '探险寻宝':this.compass(Math.atan2(cy,cx));break
  }
  if(seat&&under<32){
   // A few near fibres lap in front of heavy objects. At the foot the
   // flower bends inward, and opens again as the wind pulls away.
   this.pose(0,0,-this.tilt)
   const grade=z/sqrt(.748*.748-z*z)
   const f=this.lite?6:10
   for(let j=-f;j<f;j++){
    const edge=j/f,w=edge*32
    const y=under+grade*w+(.6+.4*sin(7*j))*4
    const sway=2*this.breeze+sin(t*1.3+3*j)*3
    const x=w+9*z+sway
    this.arc(w-10*z,y+13,w+sway,y-7,x+edge*3,y-7-6*sin(4*j),.36,.46,ice,.04,ice,.32,4)
   }
   this.glow(3,under+3,30,ice,.12,.35)
  }
 }
 private crane(){
  const t=this.t
  this.pose(-4,3*sin(2.27*t),-.14+.045*sin(t*1.2),1.17)
  this.glow(0,1,37,0x8eeaff,.16,.56)
  const feather=(far:boolean)=>{
   const lift=sin(t*2.24+(far?.21:0))+.8*this.pulse
   const a=far?7:-8, b=far?-.37:1, y=-13-6*lift+(far?-4:0)
   const u=far?16:-25, v=y*.93-6*sin(t*2.24-.66),l=far?.68:.98
   this.leaf(0,4,-4,4,8,0,a,y,0xbfdef1,ice,0xffffff,l)
   for(let i=0;i<10;i++){
    const s=i/9,px=a*(1-s),py=y*(1-s)
    const xx=u*(1-s)-6*s-6*b,yy=v*(1-s)+6*s+sin(s*PI)*3-4
    const col=hue(0x1e4464,0xe3fdff,curve(s*1.49))
    this.leaf(px,py,px-7*b,py+6,px-7*b,py-7,xx,yy,ice,0x72acc2,col,l,l*.89,5)
    this.arc(px,py,px-8*b,py-3,xx,yy,.52,.08,ice,.78,ice,.8,5)
   }
   this.leaf(2,2,3*b,-18-4*lift,-9*b,-1,a,y,ice,0x748db5,ice,l)
   this.arc(2,2,4*b,-12-4*lift,a,y,.83,.5,ice,.8)
  }
  feather(true)
  this.arc(-9,3,-21,7,-35,9,1,.33,0x203d56,.96,ice,.65)
  this.arc(-9,4,-19,9,-33,12,.92,.22,0x203d56,.9,ice,.77)
  this.leaf(-20,5,-6,0,1,13,11,1,0x263e50,0x6da1b4,ice)
  this.leaf(-14,4,6,-4,5,11,14,1,ice,0xaad4e3,ice)
  this.fold(6,1,13,1,25,-5,7,5,15,4,25,-3,ice,0x96c9d3,ice,0x203c53)
  this.disc(25,-4.3,3.3,1.86,ice,0x91b7c8)
  this.leaf(22,-5,24,-8,25,-5,27,-5,0xf1946a,0xffae84,0xe26749)
  this.face(27,-5,38,-6,27,-3.7,warm,0xde9e64,0xab774c)
  this.glow(26,-4.45,1.13,night,1)
  feather(false)
 }
 private rain(){
  const t=this.t
  this.pose(1,0,-.49+.17*sin(.92*t)+.108*this.breeze-.29*this.pulse,.96)
  for(let i=0;i<9;i++){
   const w=i*1.632,f=(t*.45+i*.223)%1
   const x=47*cos(w)+f*13,y=48-96*f
   this.line(x,y,x-2.8,y+13,.59,ice,.54*sin(f*PI),0)
  }
  this.glow(1,-7,47,0xff464b,.11)
  this.arc(0,-29,0,0,0,24,1.25,1.3,ice,.97,warm)
  this.arc(0,23,0,35,-7,34,1.5,1.6,warm)
  this.arc(-7,34,-13,33,-12,27,1.6,1.22,warm)
  this.disc(-12,27,1.6,1.6,0xffedcd,warm)
  this.leaf(-33,2,0,-11,0,10,33,2,0x5b2736,0xb64940,0x9b333d)
  const p=[-34,-23,-6,13,28,34]
  for(let i=0;i<5;i++){
   const x=p[i],X=p[i+1],a=.75+.25*sin(i*2+t)
   const left=i===0?0x431c37:0x711d3a,right=hue(0xe1263b,0xbd4454,.12+.39*(1-abs(i-1)/4))
   this.fold(0,-24,x*.79,-24,x,3,0,-24,X*.79,-24,X,3,0xd66462,0xec5a55,left,right,.93,.97)
   this.arc(0,-24,x*.79,-24,x,3,.67,.4,0xffefd5,.88,0xffbf93,.59)
   this.leaf(x,3,(x+X)/2,-4,(x+X)/2,3,X,3,0xe05c55,0x601e3c,0xe67c72,.99)
   this.arc(x,3,(x+X)/2,-4,X,3,.42,.56,0xffd3b4,a)
   if(i===0||i===4)this.glow(x,3,3.1,ice,.66)
  }
  this.arc(0,-24,28,-24,34,3,.8,.3,ice,.91,warm,.8)
  this.glow(0,-25,2.7,warm,.89)
  // Water pulls itself off the scalloped rim instead of falling.
  for(let k=0;k<6;k++){
   const f=(.53*t+k*.319)%1,s=1-curve((f-.42)/.58)
   const y=3-81*f*f,x=p[k]+f*(17+5*this.breeze)+f*f*16
   const air=min(1,.49+5*f)*s
   this.arc(x,y,x-4*f,y+9*f,x-9*f,y+19*f,1.03,.12,ice,air,ice,0,5)
   this.disc(x,y,1.32,1.84,ice,0x9cd7ff,.9*air,.27*air,8)
   this.glow(x,y,3.8,ice,air*.7)
  }
 }
 private blossom(){
  const t=this.t
  this.pose(-4,1,-.3+.08*sin(.6*t),1.12)
  this.glow(0,0,43,0xff93a3,.26)
  const petal=(x:number,y:number,A:number,k:number,i:number)=>{
   const o=cos(A)*k*22,l=sin(A)*k*22,b=-l*.63,u=o*.63
   const tip=hue(0xffb8be,0xfff8eb,i/6)
   for(const z of [1,-1]){
    this.fold(x,y,x+.39*o+1.26*b*z,y+.39*l+1.26*u*z,x+o+.068*b*z,y+l+.068*u*z,
     x,y,x+.31*o-.22*b*z,y+.31*l-.22*u*z,x+.85*o,y+.85*l,
     0xf16a8a,0xffa59d,tip,0xffd1d1,.87,.97,10)
    this.arc(x,y,x+.39*o+1.26*b*z,y+.39*l+1.26*u*z,x+o+.068*b*z,y+l+.068*u*z,.16,.6,ice,.27,ice,.83)
   }
   this.arc(x,y,x+.46*o+.19*b,y+.46*l+.19*u,x+.83*o,y+.83*l,.68,.14,0xfff8de,.92,0xf78b9b,.47)
  }
  for(let i=0;i<5;i++){
   const angle=i*tau/5+.17+.044*sin(t+i)
   petal(0,0,angle,1+.11*sin(1.4*t+i*1.61),i)
  }
  this.glow(0,0,7,0xcc4054,.84)
  for(let i=0;i<13;i++){
   const x=(4+i%3)*cos(2.4*i),y=(5+i%3)*sin(2.4*i)
   this.line(0,0,x,y,.33,warm,.45,1);this.disc(x,y,.83,.83,0xfffff9,warm,1,.87,6)
  }
  petal(28-3*sin(t*.78),12+6*sin(t),.86+.57*cos(t),.51,3)
  petal(43-3*sin(t*.6),27+5*cos(t),.24+sin(t),.35,4)
 }
 private lantern(){
  const t=this.t
  const fire=.87+.06*sin(t*3)+.07*sin(t*4.7)
  this.pose(1,2.7*sin(t*.83),.11+.137*cos(t*.89),1.04)
  this.glow(0,-2,55,0xff9551,.28*fire)
  this.glow(1,5,26,0xff9335,.47*fire)
  this.disc(0,-20,17,4.45,0xb46136,0xffb96a)
  for(let k=0;k<8;k++){
   const l=PI*k/8,r=PI*(k+1)/8
   const x=-cos(l),y=-cos(r)
   const a=hue(0xd7753b,0xffe38b,sin(l)**2),b=hue(0xf29d4f,0xffeab1,sin(r)**2)
   this.fold(17*x,-20+4*sin(l),25*x,-15,10*x,19+2*sin(l),
             17*y,-20+4*sin(r),25*y,-15,10*y,19+2*sin(r),a,b,0xf88f3c,0xffc56b,.95,.92,12)
   this.arc(17*x,-20+4*sin(l),25*x,-15,10*x,19+2*sin(l),.32,.61,0xfff6c7,.54,warm,.88)
  }
  this.arc(-17,-20,0,-29,17,-20,.6,.65,0xffefce,.88)
  this.arc(-17,-20,0,-12,17,-20,.5,.6,warm,.8)
  this.arc(17,-20,25,-15,10,19,.58,.72,0xfff5c9,.9)
  this.glow(0,8,17,0xffed90,.8*fire)
  this.disc(0,19,10,2.26,0x7a352a,0xbb602c)
  this.arc(-10,19,0,23.6,10,19,.74,.66,warm,.87)
  this.glow(0,17,12,0xffae43,.74*fire)
  this.leaf(0,20,-6,17,6,16,2*sin(t*3),5+sin(4*t),warm,0xffb34f,0xffffd7,1)
  this.glow(0,17,6.5,0xfffcdf,.96*fire)
  this.arc(-5,21,-2,30,4+sin(t)*3,32,.6,.22,0xffb965,.95,warm,.15)
  this.arc(5,21,9,29,15+sin(t-.43)*3,31,.62,.07,0xe89442,.93,warm,.1)
 }
 private plane(){
  const t=this.t
  this.pose(-2,4*sin(t*1.47),-.22+.12*sin(t*.9),.95)
  const lift=1+.23*sin(1.54*t)+.34*this.pulse
  this.glow(7,0,41,0xbddde8,.21,.52)
  this.face(-33,-6*lift,35,-18,-17,6,ice,0xfefaf0,0x9fc6e3)
  this.face(-17,6,35,-18,-12,23,0x84a6cd,ice,0x365d8a)
  this.face(-12,23,35,-18,-5,7,0x7297ba,ice,0x42679d)
  this.face(-13,8,35,-18,5,19*lift,0xdbebf3,0xffffff,0xfadfc4)
  this.line(5,19*lift,35,-18,.7,warm,.76,.82,ice)
  this.line(-13,8,5,19*lift,.65,0xc8dcef,.57,.77,warm)
  this.line(-33,-6*lift,-17,6,.73,ice,.73,.74)
  this.line(-17,6,35,-18,.91,ice,1,.73)
  this.line(-13,8,35,-18,.48,0xfff9ee,1,.68)
  this.line(-33,-6*lift,35,-18,.67,ice,.7,1)
  this.glow(35,-18,5,ice,.92)
  this.arc(-62,14,-48,16,-15,6,.31,.85,ice,0,ice,.64)
  this.arc(-58,16,-42,17,-15,8,.17,.49,ice,0,ice,.6)
 }
 private ring(x:number,y:number,rx:number,ry:number,from:number,len:number,w:number,c:number,a:number,b=a,rot=0,n=18){
  const A=cos(rot),B=sin(rot)
  let p=0,q=0,z=0,U=0,V=0
  const l=max(w+.15*this.px,this.px*.83)
  for(let i=0;i<=n;i++){
   const f=i/n,xx=cos(from+len*f),yy=sin(from+len*f)
   const dx=rx*xx,dy=ry*yy,nx=ry*xx,ny=rx*yy
   const u=x+dx*A-dy*B,v=y+dx*B+dy*A,k=(a+(b-a)*f)*min(1,1.39*w/l)
   const q0=l/sqrt(nx*nx+ny*ny),p0=q0*(nx*A-ny*B),r0=q0*(nx*B+ny*A)
   if(i)for(let j=-1;j<=1;j+=2){
    this.face(p,q,p+j*U,q+j*V,u+j*p0,v+j*r0,c,c,c,z,0,0)
    this.face(p,q,u+j*p0,v+j*r0,u,v,c,c,c,z,0,k)
   }
   p=u;q=v;z=k;U=p0;V=r0
  }
 }
 private eclipse(){
  const t=this.t
  this.pose(-1,2,-.42)
  this.glow(0,0,58,0xfa773e,.53)
  this.glow(1,-1,34,0xffb861,.86)
  for(let i=0;i<22;i++){
   const a=i*2.4+.03*t,l=19+6*sin(3*i+t*.64)**2
   const x=cos(a),y=sin(a)
   this.arc(x*15,y*15,x*l+y*3,y*l-x*3,x*(l+3)+y*5,y*(l+3)-x*5,5,.12,0xff953d,.81,warm,0,6)
  }
  this.disc(0,0,21.5,21.5,warm,0xff9d4d,1,1,44)
  this.disc(-.8,1,20.57,20.57,0x061738,0x271e31,1,1,44)
  this.ring(-.8,1,20.63,20.63,0,tau,1.25,warm,.84,.78,0,48)
  const s=1.38*sin(.61*t)-.67
  this.ring(-.8,1,20.5,20.5,s-.62,1.24,1.6,0xffdda2,.43,.94,0,11)
  this.glow(21*cos(s),21*sin(s),12,0xffc974,.62)
  this.glow(21*cos(s),21*sin(s),4,0xfffbca,.95)
  for(let i=0;i<6;i++){
   const f=(i*.18+.089*t)%1,x=23+f*32,y=12+15*sin(i*2.3+t*.74)
   this.arc(x,y,x+5,y-2,x+12,y-3+sin(t),1.12,.26,warm,.58*sin(f*PI),0xff9053,0,4)
  }
 }
 private print(){
  // Finger ridges caught in a single rolling lens of dew. Its caustic
  // travels *inside* the drop, rather than scanning the screen.
  const t=this.t,p=.34*sin(.72*t)+this.breeze*.36
  this.pose(0,0,-this.tilt)
  this.disc(0,1,24,24,0x286383,0x0e3a52,.39,.71,30)
  this.glow(6,14,20,0x61d8ff,.58,.51)
  this.ring(0,1,23.8,23.8,.14,3.5,1.7,0x96c5ff,.4,.11,0,22)
  this.ring(0,1,24,24,3.6,2.9,1.45,ice,.75,.33,0,20)
  this.pose(p*3,.4,-.58+p*.22,.83)
  for(let i=0;i<7;i++){
   const r=3.85+i*2.62,h=4+i*2.41,dx=-1+i*.28
   const a=.65+.22*sin(i+3.5*p)
   this.ring(dx,-2.8,r,h,PI,PI,1.04,ice,.80,a,0,16)
   this.arc(dx+r,-2.8,dx+r+.45,8,dx+r-4,13+(6-i)*.79,1,.48,ice,a,ice,.35)
   this.arc(dx-r,-2.8,dx-r,8,dx-r-(i>3?2:7),11+(6-i)*1.31,1,.47,ice,.85,ice,.38)
  }
  this.arc(-1,-3,-1,10,-10,21,1.4,.65,ice,.87)
  this.arc(3,11,2,18,-4,23,.96,.46,ice,.83)
  this.arc(7,14,6,19,1,23,.86,.43,ice,.68)
  this.arc(10,16,9,20,7,22,.83,.44,ice,.67)
  this.pose(0,0,-this.tilt)
  const x=-12+5*p
  this.leaf(x-7,-9,x-2,-22,x+3,-14,x+12,-19,ice,ice,ice,.7,.06)
  this.glow(x,-16,6,ice,.83)
  this.ring(0,1,21.5,21.5,3.46+p*.26,.76,1.91,ice,.17,.9,0,11)
  this.glow(8,20,8,0xa9efff,.7,.54)
  this.glow(13,18,2.13,ice,.91)
  this.disc(-27,10,3.1,3.2,0x9ffaff,0x2f6396,.81,.76)
  this.glow(-28,9,2,ice,1)
 }
 private prism(cx:number,cy:number,bed:number){
  // Refract the light of the actual selected plume. The transmitted
  // colour opens out against the curved fibres below; never a flat logo.
  const t=this.t, f=.47*sin(.77*t)+.19*this.breeze+.38*this.pulse
  this.pose(0,0,-this.tilt)
  const x=-1+8*f,a=7+9*f
  const cols=[0xff8b87,0xffbd70,0xffeb98,0x6ffacc,0x6ebdff,0xbe90ff]
  const hit=-42-36*f
  this.line(cx,cy,14,-1,1.04,ice,0,.87)
  this.face(cx,cy,15,-2,15,2,ice,ice,ice,0,.31,.37)
  for(let i=0;i<6;i++){
   const s=hit+(i-2.5)*8.7,h=bed+.36*s-4
   this.face(-11,7,s-6,h+1,s+6,h+4,cols[i],cols[i],cols[i],.68,.23,.23)
   this.face(s-6,h+1,s+6,h+4,s-15,h+27,cols[i],cols[i],cols[i],.33,.33,0)
   this.glow(s,h,10.8,cols[i],.71,.52)
   this.arc(s+7,h-2,s+1,h,s-7,h+1,.5,.93,cols[i],.13,ice,.72,4)
  }
  this.face(x,-25,-29,18,28,18,0xe7f3fe,0x86bacc,0x9671f5,.8,.24,.54)
  this.face(x,-25,a,23,28,18,0xc5e2fc,0xeabbff,0x5968bd,.76,.46,.62)
  this.face(x,-25,a,23,-29,18,ice,0x1a3f58,0x66d6d9,.42,.66,.26)
  this.face(-29,18,a,23,28,18,0x4ff5ff,0x8dcfee,0xe6dcff,.58)
  this.line(14,-1,-11,7,1.26,ice,.97,.94)
  this.line(x,-25,-29,18,1.06,ice,.98,.71)
  this.line(x,-25,28,18,1.06,ice,.97,.91)
  this.line(x,-25,a,23,.62,ice,.99,.78)
  this.line(-29,18,a,23,.82,ice,.68,.89)
  this.line(28,18,a,23,.84,ice,.51,.8)
  this.glow(14,-1,5.3,ice,.91)
  this.glow(x,-25,7.5,ice,.8)
  this.glow(-11,7,6.8,0xebd4ff,.96)
 }
 private moth(){
  const t=this.t
  this.pose(0,3*cos(t*1.3),.27+.17*cos(t*.84))
  this.glow(0,-3,44,0x69efde,.28)
  for(const s of [-1,1]){
   const f=s*(.79+.19*cos(t*2.73+s*.48)),y=-25+3*sin(t*2.8)
   this.leaf(0,0,9*f,37,42*f,8,26*f,-8,0x7babaa,0xb0ffd9,0x70e7c9,.92)
   this.arc(0,0,9*f,37,26*f,-8,.78,.54,0x85e4d9,.95)
   this.arc(13*f,7,15*f,25,4*f,34+4*sin(t),2.52,.11,0x97fce7,.95,0x4cdac0,.49)
   this.fold(0,0,13*f,-26,42*f,y,0,2,34*f,9,42*f,y+1,0xdff9ed,0x36657d,0xa0faeb,0x8fbada,.97,.93)
   this.arc(0,0,13*f,-26,42*f,y,1.5,.49,ice,1,0x73ffe2,.91)
   this.arc(0,2,34*f,9,42*f,y+1,.91,.37,0x8ee1ed,.88)
   for(let k=0;k<7;k++)this.arc(0,1,(10+k)*f,-2*k,(17+3*k)*f,2-3.5*k,.66,.07,ice,.71,ice,.42,5)
   this.disc(21*f,-9,3.5,3.2,night,0xe6ffdc,.94,.95)
   this.disc(21*f,-9,1.94,1.94,0x08303c,0x254251)
   this.arc(0,-5,2*s,-15,11*s,-17,.77,.37,ice,.88)
  }
  this.leaf(0,-8,-4,-6,5,-6,0,16,ice,0x5f9d8a,0x64d5c0)
  this.glow(0,0,8,ice,.89)
 }
 private sprig(x:number,y:number,u:number,v:number,r:number,c:number){
  const a=x+(u-x)*.57,b=y+(v-y)*.57
  const X=r*(v-y),Y=-r*(u-x)
  this.leaf(x,y,a+X,b+Y,a-X*.57,b-Y*.57,u,v,0x385d55,c,0xd4e99e,.99,.94)
  this.arc(x,y,a+X,b+Y,u,v,.76,.23,0xe6efd1,.64)
  this.arc(x,y,a-X*.57,b-Y*.57,u,v,.76,.27,0xacf3b1,.78)
  this.arc(x,y,a+X*.21,b+Y*.21,u,v,.94,.22,0xeff8b3,.91)
  for(let i=1;i<4;i++){
   const m=i*.19,p=x+(u-x)*m,q=y+(v-y)*m
   this.line(p,q,p+(u-x)*.21-X*.19,q+(v-y)*.21-Y*.19,.42,0xe3f6cf,.63,.2)
  }
 }
 private sapling(){
  const t=this.t
  this.pose(-4,2,-.14+.061*sin(t*1.21)+.18*this.pulse,1.05)
  this.glow(2,0,38,0xacc765,.16)
  this.arc(-9,22,8,9,4,-5,1.62,1.2,0x98b274,.59,0xeffeca,1)
  this.arc(-19,29,-8,22,3,22,1.42,.25,0xffffff,.24,warm,.42)
  const dx=3*this.breeze,dy=3*sin(t*1.18)
  this.sprig(4,-4,32+dx,-22+dy,.83,0x7fbe88)
  this.sprig(4,1,-27+dx,-14+dy,.75,0xabdd72)
  this.disc(-13,-11,2.8,2.8,0xd7ffe7,0x8cbdaf,.86)
  this.glow(-14,-12,1.73,ice,1)
 }
 private fan(){
  const t=this.t
  this.pose(2,15,-.21+.1*sin(t*.79),1.06)
  const f=1.06+.095*sin(.93*t)-.36*this.pulse
  this.glow(0,-14,47,0xffb84d,.25)
  for(let k=0;k<16;k++){
   const a=-f+k*f/8,b=a+f/8,x=sin(a),y=-cos(a),u=sin(b),v=-cos(b)
   const c=k%2?0x952636:0xf0b571,d=k%2?0xf1ad69:0x9e363b
   this.quad(13*x,13*y,38*x,38*y,38*u,38*v,13*u,13*v,c,c,d,d,.96)
   this.line(0,0,38*x,38*y,k?.42:1.2,warm,.94,.75)
   this.line(38*x,38*y,38*u,38*v,1.24,0xffecb2,.85)
   this.line(30*x,30*y,30*u,30*v,.55,warm,.89)
  }
  this.line(0,0,38*sin(f),-38*cos(f),1.24,warm)
  this.disc(0,0,2.76,2.76,ice,0xcc8e44)
  this.arc(0,0,-2,9,7,11,1,.91,warm)
  for(let i=0;i<4;i++)this.arc(7,11,7+i,13,5+i*2+3*sin(t),22,1,.35,0xf89153,.96,0xf56833,.26)
 }
 private film(){
  const t=this.t
  this.pose(-1,0,.27+.047*sin(.73*t))
  const wave=(x:number)=>9*sin(.074*x+.76*t)
  const edge=(x:number)=>max(0,1-(abs(x)/52)**3)
  this.glow(3,-4,47,0xf6c488,.2,.8)
  const dr=(t*7)%20
  for(let i=-15;i<13;i++){
   const x=i*4+dr,X=x+4
   if(x<-56||x>52)continue
   const y=wave(x),Y=wave(X),size=13,h=.91*edge(x+2)
   const c=hue(0x0d2447,0x556b7f,.36+.36*sin(.074*x+t))
   this.quad(x,y-size,X,Y-size,X,Y+size,x,y+size,c,c,night,night,h)
   const p=abs(i%5),f=.5+.5*sin(.1*x-t*1.01)
   if(i%5!==0){
    this.quad(x,y-8,X,Y-8,X,Y+8,x,y+8,0xf5dfb4,0xf6c98e,0x677e95,0x617080,h*.81)
    this.quad(x,y+3*sin(p*1.65),X,Y+3*sin((p+1)*1.65),X,Y+8,x,y+8,0x1b3551,0x283955,night,0x617080,h*.72)
   }
   for(const z of [-1,1]){
    const a=10.1*z
    this.quad(x+.56,y+a,X-.97,Y+a,X-.97,Y+a+z*2.1,x+.56,y+a+z*2.1,warm,ice,warm,ice,h)
    this.line(x,y+z*size,X,Y+z*size,.74,ice,.92*h,.82*h)
   }
   this.glow(x,y,(1+f)*8,0xffdca7,f*f*.127*h)
  }
 }
 private vows(){
  const t=this.t
  this.pose(0,-3,.187+.06*sin(t))
  const gold=0xda9a45,silver=0x8eadc9
  const arc=(x:number,z:number,a:number,len:number,col:number)=>{
   const r=.56*z+.087*sin(.67*t)
   this.ring(x,0,23,15,a,len,4.81,col,.86,.95,r,26)
   this.ring(x,0,23.5,15.35,a,len,2.27,hue(col,ice,.64),1,.85,r,26)
   this.ring(x,0,24.55,16.75,a,len,.61,ice,.98,.76,r,26)
  }
  this.glow(0,0,42,0xfec689,.21)
  arc(-11,-1,0,tau,gold);arc(10,1,0,tau,silver)
  arc(-11,-1,5.57,1.54,gold)
  const x=-27,y=15+2*sin(t*1.4)
  this.glow(x,y,11,warm,.77)
  this.glow(x,y,2.55,ice,1)
  this.glow(12,-16,7,ice,.54)
 }
 private sail(){
  const t=this.t,b=2.9*this.breeze
  this.pose(1,2*cos(1.15*t),.062*sin(.86*t),1.05)
  const x=-4+b+5*this.pulse
  this.glow(-3,1,41,0xffd198,.25)
  this.line(-5,15,x,-32,1.15,warm,.94,1)
  this.leaf(x,-31,x+8,-34,x+10,-27,x+18,-30+3*sin(t*1.8),warm,0xe56949,0xd64c35)
  this.fold(x-2,-28,-24,-9,-26,9,x-2,-28,-3,-12,-7,10,ice,warm,0xf2d09a,0xf49558)
  this.fold(x+2,-25,0,-7,-3,10,x+2,-25,26,-8,23,7,0xffbd73,warm,0xf09e40,0xffebc8)
  this.arc(x+2,-25,26,-8,23,7,.82,.67,ice,.94)
  this.arc(x-2,-28,-24,-9,-26,9,.85,.53,ice,.98)
  this.fold(-32,12,-9,18,34,10,-32,12,-24,33,34,10,0xa65532,0x51232e,0xe79e53,0x743936)
  this.arc(-32,12,-9,18,34,10,1.07,1.09,warm,.97)
  this.arc(x-2,-28,-3,-12,-7,10,.62,.63,warm,.79)
  this.arc(x+2,-25,0,-7,-3,10,.73,.62,warm,.81)
  this.soften(-26,9,-7,10,warm,1)
  this.soften(-3,10,23,7,warm,1)
  for(let i=-1;i<=2;i++){
   const x=-41+5*cos(t*.76+i*2)+i*2,y=20+i*2
   const r=sin(1.57*i+t)
   this.arc(x,y,-27,y-r*3,-13+4*r,y+r,.05,.87,ice,.07,warm,.64)
   this.arc(-13+4*r,y+r,17+4*r,y+r*3,40-4*i,y+2*r,.87,.08,warm,.64,ice,.14)
  }
 }
 private eaves(){
  const t=this.t
  this.pose(0,0,.017*sin(t),1.05)
  for(let z=-1;z<=1;z+=2){
   const h=z>0?6:12
   this.fold(17*z,h+14,34*z,h,44*z,h+6,17*z,h+25,32*z,h+19,44*z,h+6,0x2b4167,0x93b1c7,0x324a64,0x657d8d,.74,0)
   this.arc(20*z,h+13,32*z,h+12,50*z,h+8,1.14,.18,0xd5ae6f,.89,ice,.06)
  }
  this.disc(5,-6,19,19,0xffdfab,0xf1945f,.95,.82,32)
  this.glow(6,-6,37,0xffcb87,.66)
  this.arc(0,-32,0,-23,0,-6,.65,2.5,warm)
  for(let k=0;k<3;k++){
   const r=17+k*8,d=k*11-9
   this.quad(-r*.52,d-2,r*.52,d-2,r*.52,d+13,-r*.52,d+13,0x131e2f,0x172236,0x8e614b,0x374860)
   for(let i=-k-1;i<=k+1;i++){
    const x=i*5.13
    this.line(x,d+4,x,d+9,1.42,warm,.91,.62)
   }
   for(let i=-1;i<=1;i+=2){
    const z=r*i
    this.fold(0,d-12,10*i,d,z,d-3,0,d+2,14*i,d+3,z,d-3,0x071733,0x303b4d,0x071532,0x09142b)
    this.arc(0,d-12,10*i,d,z,d-3,.75,.6,0xffde8f,.96)
    this.arc(0,d+2,14*i,d+3,z,d-3,.74,.69,warm,.98)
    if(k==2)this.arc(z,d-3,z+1,d+3,z-3+sin(t),d+7,.72,.37,warm,.95)
   }
  }
  this.glow(0,28,42,0x8abcec,.50,.31)
  this.arc(-46,28,0,20,48,23,.18,1.63,ice,.26,warm,.04)
 }
 private bamboo(){
  const t=this.t
  this.pose(0,0,-.07+.07*sin(t))
  const s=3.3*sin(1.05*t)
  this.arc(-34,32,-15,-5,23,-21,2.47,.68,0x437e68,.88,0xd3f3cf,.93)
  this.arc(-21,13,-11,4,21,6+s,.76,.32,0x7ce8b8,.89)
  this.arc(-12,1,-18,-8,-14,-22,.91,.54,0x92c4af,.91)
  const leaf=(x:number,y:number,u:number,v:number,w:number)=>{
   const c=.62*x+.38*u,d=.62*y+.38*v
   const r=cos(.86*t+x*.78)*2
   this.leaf(x,y,c+w,d-9,c-w,d+4,u+s,v+r,0x46766e,0x9dc38e,0xc5f1ce,.97,.88)
   this.arc(x,y,c,d-5,u+s,v+r,.51,.11,0xf5eeca,.87)
   this.arc(x,y,c-w,d+4,u+s,v+r,.66,.26,0x96cfb5,.85)
  }
  leaf(18,-19,42,-23,-3);leaf(14,-18,39,-4,5)
  leaf(5,-11,17,-33,-4);leaf(1,-9,25,-2,4);leaf(1,-10,2,9,5)
  leaf(-15,-12,-10,-36,-4);leaf(-15,-12,-35,-24,-5);leaf(-14,-8,-34,-3,5)
  leaf(10,6,35,15,4);leaf(10,6,22,28,6)
  leaf(-5,6,0,27,7);leaf(-11,9,-17,28,5)
 }
 private book(){
  const t=this.t
  this.pose(-1,2,.13+.041*sin(t))
  this.glow(0,0,40,0x93cafd,.19,.76)
  for(const i of [-1,1]){
   this.quad(0,20,36*i,14,34*i,-11,0,-8,0x5c779f,0x95b6e3,0x2d5484,0x345081)
   for(let k=0;k<4;k++){
    const x=i*(34-k*1.4),y=14-k*2
    this.fold(0,-8,-13*-i,-19-k,x,-14-1.2*k,0,18-k,16*i,9-k*3,x,y,0xabc6d9,0xe8dbc7,ice,0xffebc7,.96)
    this.arc(0,18-k,16*i,9-k*3,x,y,.63,.52,0x748fb0,.87)
    this.line(x,y,x,-14-1.2*k,.6,ice,.65)
    if(k===3)this.arc(0,-8,13*i,-19-k,x,-14-1.2*k,.62,.57,ice,.86)
   }
  }
  const u=sin(t*1.38+this.pulse*1.6),x=-21*u
  this.fold(0,-7,-3,-19,x,-27,0,15,1,0,x+7,-4,0x9fb4d0,0xf3f8fc,ice,warm,.94)
  this.arc(0,-7,-3,-19,x,-27,.69,.67,ice)
  this.line(x,-27,x+7,-4,.61,ice,.89)
  this.arc(0,15,1,0,x+7,-4,.71,.51,ice,.89)
  this.quad(2,11,6,9,8,24,5,21,0xc44b43,0xf48762,0xbb4d40,0xd75441)
 }
 private secret(){
  const t=this.t
  this.pose(-1,1.85*sin(t),.29+.114*sin(1.3*t)+.15*this.breeze,.92)
  this.glow(0,2,48,0xe5a657,.11,.6)
  this.leaf(-20,12,-5,32,7,6,29,13,0x391323,0x394149,0x905934,.41,.16)
  this.quad(-30,-16,30,-16,30,17,-30,17,0x91704b,0xd3b78e,warm,0x886942)
  this.face(-30,-16,-30,17,-6,0,0xd2c69f,0xffe9bf,0xbc9874)
  this.face(30,-16,30,17,6,0,0xe9ce95,0xefddae,0xb59973)
  this.face(-30,17,0,-4,30,17,0xf8d49e,0xb28e63,0xffedb4)
  const y=6+.86*sin(t*1.31)
  this.face(-30,-16,0,y+3,30,-16,0x574333,0x553626,0x705131,.62)
  this.face(-30,-16,0,y,30,-16,warm,0xd6ae78,0xffe8ae)
  this.line(-30,-16,0,y,1,0x9d6948,.78)
  this.line(30,-16,0,y,1,0x9d6948,.77)
  this.line(-30,-16,30,-16,1,ice)
  this.face(-30,-16,-21,-15,-29,-9,0xfde4b6,0xc89e78,0x7c4b36,.93)
  this.line(-30,-16,-30,17,.6,warm)
  this.line(30,-16,30,17,.6,warm)
  this.line(-30,17,30,17,.6,warm)
  for(let k=0;k<13;k++)this.disc(cos(2.4*k)*4,5+sin(2.4*k)*4,2.5,2.4,0x98291d,0x631e1b,.88)
  this.disc(0,5,5.4,5.4,0x853536,0xae3324,.99,.96)
  this.ring(0,5,4,4,.41,4.9,.58,0xffac69,.94,.57,0,12)
  this.glow(-2,2,2,warm,.94)
 }
 private window(){
  const t=this.t
  this.pose(0,0,-.022,1.15)
  this.glow(4,0,54,0xffbc78,.50)
  // Distant roofs and stepped parapets vanish into the crown mist.
  for(let i=-1;i<=1;i+=2)for(let k=0;k<3;k++){
   const x=(24+k*8)*i,y=(i===1?-5:-8)+k*5,a=.6-k*.16
   this.fold(x,y,x+7*i,y-1,x+13*i,y-1,x,32,x+9*i,32,x+13*i,32,0x2a476d,0x3b5673,0x1d324e,0x516486,a,.07,3)
   this.line(x+6*i,y+3,x+6*i,y+9,1.29,warm,.38-k*.13,.09)
  }
  for(let k=-1;k<=1;k++){
   const u=k*21,v=k===0?-25:k===-1?-16:-10
   const col=k===0?0x102039:0x243858
   this.fold(u-11,v,u-11,9,u-11,36,u+11,v-2,u+11,8,u+11,36,col,col,0x152b41,0x263b54,k===0?.97:.86,.16,6)
   this.line(u-11,v,u+11,v-2,.71,0x8cb4c9,.32,.68)
   this.line(u+10,v-2,u+10,26,.88,0x0e1728,.78,.08)
   for(let j=0;j<3;j++){
    for(let i=0;i<2;i++){
     const x=u+i*9-7,y=v+5+j*12
     const c=i===1&&j===1&&k===0
     const a=c?.99:(.35+.07*cos(2*i+3*j+k))*(1-.19*j)
     const color=c?warm:0x637697
     this.quad(x,y,x+5,y-.4,x+5,y+7,x,y+7,color,color,color,color,a)
     if(c){this.glow(x+2,y+3.6,11,0xffcc81,.71+.09*sin(t));this.glow(x+2,y+4,5,warm,.71)
      this.line(x+2,y,x+2,y+7,.67,0x522c12,.59)
      this.line(x-1,y+7,x+6,y+7,.83,0xffcc88,.94)
      this.line(x+2,y+7,x+3,44,3.7,0xffcd80,.44,.0)}
    }
   }
  }
  this.glow(0,29,51,0x4487ae,.26,.29)
  this.line(5,-26,5,-35,.79,night,.96)
  this.line(0,-32,12,-33,.84,night,.94)
  for(let i=0;i<7;i++){
   const f=(.55*t+.227*i)%1
   this.line(-29+i*12,74*f-43,-32+i*12,74*f-58,.6,ice,.47*sin(f*PI),0)
  }
 }
 private glass(){
  const t=this.t
  this.pose(0,0,.24+.07*sin(.54*t),1.06)
  this.glow(0,0,44,0xab79d6,.25)
  for(let i=-1;i<=1;i+=2){
   this.fold(0,0,-19,12*i,-17,24*i,0,0,19,12*i,17,24*i,ice,0xb2aeef,0x6e7ab6,0x9eb1d7,.69,.29)
   const h=i===1?13+3*sin(t):13-3*sin(t)
   this.fold(-15,23*i,-7,h*i,-11,h*i,15,23*i,7,h*i,11,h*i,0xb7bcff,warm,0xc78fe7,warm,.91)
   this.leaf(-11,h*i,0,(h+2)*i,0,(h-6)*i,11,h*i,0xe5c0e7,0xffdbd2,warm,.98)
   for(let s=-1;s<=1;s+=2){
    this.arc(0,0,19*s,12*i,17*s,24*i,1.1,.69,ice,.88,ice,.73)
    this.arc(15*s,23*i,7*s,h*i,11*s,h*i,.76,.52,warm,.91)
    this.line(20*s,24*i,20*s,1*i,.68,0xdbc5ff,.79,.05)
   }
   this.line(-21,24*i,21,24*i,2.1,warm,.94,.8)
   this.line(-19,26*i,19,26*i,.61,ice,.93,.52)
  }
  for(let i=0;i<8;i++){
   const f=(t*.62+i*.125)%1
   this.glow(sin(i*.8+t),12-f*24,1.65,warm,.63+.33*sin(f*PI))
  }
  for(let i=0;i<13;i++){
   const z=(t*.78+i*.276)%1,f=z*z
   const x=4+24*z+4*sin(i*.91)
   this.glow(x,24+24*f,1.99,warm,.81*sin(z*PI))
  }
  this.glow(0,0,9,ice,.49)
 }
 private dna(x0:number,y0:number,x1:number,y1:number){
  // Two live fibres drift out of the bloom, twist once in the current,
  // then taper to a single stalk. Their weak bonds form in the lee.
  const t=this.t
  this.pose(0,0,-this.tilt)
  const phase=.83*t+1.7*this.pulse,bend=10*sin(.71*t)+6*this.breeze-22
  const dx=x1-x0,dy=y1-y0
  const norm=1/(Math.hypot(dx,dy)||1),vx=-dy*norm,vy=dx*norm
  const n=this.lite?32:48
  const z=Math.max(1,Math.min(1.3,1/(norm*190)))
  for(let k=-1;k<=1;k+=2){
   let a=x0,b=y0,v=0
   for(let i=1;i<=n;i++){
    const u=i/n,f=sin(PI*u),r=4*u*(1-u)*(bend+43*(u-.47))
    const h=(u*3.91-.31)*PI+phase
    const d=cos(h)*k,m=sin(h)*13*f*f*z
    const X=x0+dx*u,Y=y0+dy*u+r
    const x=X+vx*m*k,y=Y+vy*m*k
    const l=min(1,.15+1.48*f)*(.68+.29*d)
    if(k<0&&i%2===1&&f>.34){
     const j=.58+.33*sin(h*2+phase)
     this.line(x,y,X+vx*m,Y+vy*m,.77,0x83c9e4,j*.76*f,.4*f,0xe3cdfb)
     if(!this.lite&&j>.5)this.glow(x,y,1.69,ice,j*f)
    }
    const col=k===1?0xa3d9ee:0xe4c7c7
    this.line(a,b,x,y,.34+f*(1.21+.47*d),col,v,l,hue(col,ice,.12+.16*f))
    if(i%7===1&&f>.5)this.glow(x,y,2.32,ice,.74*l)
    a=x;b=y;v=l
   }
  }
  this.hx+=this.w*(x0+.5*dx)
  this.hy-=this.h*(y0+.5*dy+bend+1.29)
 }
 private crystal(){
  const t=this.t
  this.pose(0,1.4*sin(1.4*t),.14+.076*sin(.6*t))
  this.glow(0,0,47,0x859ffa,.43)
  this.glow(-6,-4,29,0x65f4ed,.23)
  for(const near of [-1,1]){
   const v=.39*t
   for(let i=0;i<6;i++){
    const a=i*PI/3+v,b=a+PI/3
    if(near*sin(a+PI/6)<0)continue
    const c=hue(0x3471ab,0x8affef,.44+.39*cos(2*a))
    const d=hue(0x996de1,0x98a1ff,.37+.37*sin(2*b))
    const x=19*cos(a),y=6*sin(a)-4,u=19*cos(b),w=6*sin(b)-4
    this.face(0,-32,x,y,u,w,ice,c,d,.97,.8,.81)
    this.face(0,30,x,y,u,w,0x57b5fd,d,c,.92,.78,.93)
    this.line(0,-32,x,y,.8,ice,.97,.46)
    this.line(0,30,x,y,.77,ice,.96,.34)
    this.line(x,y,u,w,.74,ice,.83,.42)
   }
  }
  this.glow(0,-32,7.2,ice,.83)
  for(let k=-1;k<=1;k+=2){
   this.pose(k*16,17,.45*k)
   const h=k===1?28:20
   this.face(-8,-h*.42,0,-h,0,7,0x7365ae,ice,0x7988fd,.85)
   this.face(10,-h*.42,0,-h,0,7,0x6995cc,ice,0x224376,.89)
   this.line(0,-h,0,8,.8,ice,.87,.29)
   this.line(0,-h,10,-h*.42,.71,ice,.96,.69)
   this.line(0,-h,-8,-h*.42,.71,ice,.96,.82)
   this.glow(0,-h,4.9,ice,.68+.28*cos(k+t))
  }
 }
 private swift(){
  const t=this.t,b=sin(t*2)
  this.pose(1,2*b,-.34+.068*sin(.92*t),1.06)
  this.glow(-4,0,44,0x55c5ed,.25,.56)
  for(let i=-1;i<=1;i+=2){
   const y=(i===-1?25:16)+2*b
   this.fold(6,0,-21,14*i,-39,y*i,-4,0,-9,2*i,-13,10*i,ice,0x7ddfff,0x669de8,0x193e75,.93)
   this.face(-13,10*i,-39,y*i,-19,(y*.39+4)*i,0x5178be,0x97fff3,0xa666d9)
   this.arc(6,0,-21,14*i,-39,y*i,.88,.21,ice,.89)
   this.arc(-16,4*i,-35,10*i,-67,12*i,1.3,.31,0xb391ff,.94,0x7067d3,0)
   this.arc(-17,10*i,-63,8*i,-85,9*i,.91,.11,0x88dcff,.95,ice,0)
  }
  this.leaf(-24,3,5,-12,6,9,33,-3,0x5898b1,0x0e2849,ice)
  this.leaf(3,0,22,-16,19,5,30,-2,0x84d7f1,0x364986,ice)
  this.arc(3,0,22,-16,30,-2,.79,.82,ice,.79)
  this.arc(-24,3,6,9,33,-3,.58,.62,0x61aec6,.86)
  this.face(16,-1,29,-4,35,1,0x4d8ed4,ice,warm)
  this.glow(22,-4,2,warm,.97)
 }
 private compass(needle:number){
  const t=this.t
  this.pose(0,0,-.25+.05*sin(.9*t))
  this.glow(0,0,40,0xffcc78,.17)
  this.ring(0,-28,4.2,4.2,0,tau,1.7,warm,.94,.93,0,15)
  this.disc(0,0,24.5,24.5,0x35527b,0x182b48,.89,.98,34)
  this.ring(0,0,24,24,0,tau,2.3,warm,.74,1,0,34)
  this.ring(0,0,21,21,0,tau,.58,0xffeac7,.74,.86,0,34)
  for(let i=0;i<24;i++){
   const a=i*tau/24,x=cos(a),y=sin(a)
   this.line(19*x,19*y,(i%3?17:15)*x,(i%3?17:15)*y,.79,warm,.99,i%3?.59:.95)
  }
  for(let i=0;i<4;i++){
   this.pose(0,0,i*PI/2+needle+PI/2-this.tilt+.067*sin(t*1.3))
   this.face(0,-(i%2?11:18),0,0,-4,0,warm,i===0?0xf36643:0x9f653b,0xffbb91)
   this.face(0,-(i%2?11:18),0,0,4,0,ice,0xd9ae63,i===0?0xf99263:warm)
  }
  this.disc(0,0,3,3,ice,0xe1a447)
  this.pose(0,0,needle-this.tilt)
  this.glow(18,0,7,warm,.81)
  this.line(22,0,53,0,.62,warm,.43,0)
 }
}

