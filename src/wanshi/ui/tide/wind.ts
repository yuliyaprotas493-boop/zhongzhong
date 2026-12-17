import type {Glide} from './glide'
import {cos,sin,tau} from './land'
import {COUNT,FIRST,type Bloom} from './floret'
import type {View} from './render'
const {min,max,sqrt,hypot,abs}=Math
const limit=(a:number)=>max(0,min(1,a))
const ease=(a:number)=>{const t=limit(a);return t*t*(3-2*t)}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
// Pose columns contain a local frame, pivot, plus optical controls.
// One upload for the whole flower; a branch never allocates scene objects.
function frame(out:Float32Array,id:number,
  x:number,y:number,z:number,dx:number,dy:number,dz:number,
  spin:number,size:number,light:number,blur:number,flame:number,fold:number){
 const l=1/(hypot(dx,dy,dz)||1)
 dx*=l;dy*=l;dz*=l
 const inv=1/(hypot(dy,dx)||1)
 const tx=dy*inv,ty=-dx*inv
 const bx=ty*dz,by=-tx*dz,bz=tx*dy-ty*dx
 const c=cos(spin)*size,s=sin(spin)*size
 let j=id*16
 out[j++]=tx*c+bx*s;out[j++]=ty*c+by*s;out[j++]=bz*s;out[j++]=x
 out[j++]=dx*size;out[j++]=dy*size;out[j++]=dz*size;out[j++]=y
 out[j++]=bx*c-tx*s;out[j++]=by*c-ty*s;out[j++]=bz*c;out[j++]=z
 out[j++]=light;out[j++]=blur;out[j++]=flame;out[j]=fold
}
// 24 profiles share one coherent light & weather field. Entries are
// keyed to catalogue labels, not business IDs or assumptions about a save.
// RGB of light, thermal front, fog, elevation, yaw, wind, current, rainfall.
function weather(label:string,i:number){
 const slant=.065*cos(i*.92), drift=.09*sin(i*1.33)
 if(/种种/.test(label))return [1,.89,.67, .12,.2,.0,.0,1,.02,0]
 if(/仙侠|修仙/.test(label))return [.67,1,.93, .72,.28,-.12,.49,1.51,.7,.06]
 if(/武侠|朝堂|历史|古代/.test(label))return [1,.704,.38,.89,.45,.041+slant,.89+drift,.67,.48,.22]
 if(/都市|现实|现代|商|职场/.test(label))return [1,.72,.76,.58,.75,.14+slant,-.58+drift,1.21,.31,.07]
 if(/恋|情|青|校园/.test(label))return [1,.68,.61,.79,.52,-.11+slant,-.79+drift,.8,.21,.04]
 if(/末世|怪谈|法医|悬|恐|灵异/.test(label))return [.61,.75,1,.2,.76,.17+slant,1.26+drift,1.92,-.66,.98]
 if(/未来|星|机|游|赛/.test(label))return [.61,.82,1,.52,.61,-.18+slant,-.32+drift,1.28,.98,.04]
 return [1,.74,.46,.86,.55,-.13+slant,.34+drift,1.67,.38,.13]
}
export function wind(bloom:Bloom,labels:string[]){
 const climates=labels.map(weather)
 const get=(i:number)=>climates[(i%labels.length+labels.length)%labels.length]
 const air=new Float32Array(climates[0].length)
 let previous=NaN,sweep=0
 return function pose(v:View,q:number,t:number,ratio:number,dt:number,flight:number,gaze:number,pressure:number,quiet:boolean,rail?:Glide,lateral=0,vertical=0,approach=0){
   const az=q*tau/labels.length
   const k=Math.floor(q),fraction=q-k,part=ease(fraction)
   const a=get(k),b=get(k+1)
   // When a search skips many entries, do not flash their intermediate
   // rain and lighting at the reader, or strobe the centre of the flower.
   const stable=quiet||!Number.isFinite(previous)
   const delta=previous-q
   const speed=stable?0:abs(delta-labels.length*Math.round(delta/labels.length))/Math.max(.004,dt)
   sweep=stable?0:max(sweep*Math.exp(-dt*12),ease((speed-6.6)/6.9))
   previous=q
   const rate=stable?1:1-Math.exp(-dt*19)
   for(let i=0;i<air.length;i++)air[i]+=rate*(mix(a[i],b[i],part)-air[i])
   const param=(i:number)=>air[i]
   const track=rail?.side.x??0,rush=rail?.rise.x??0,pull=rail?.lens.x??0
   const flip=quiet?0:mix(sin(Math.PI*fraction)**2*(1-sweep),rush,.69)
   const wind=param(7)
   const breeze=(.46*sin(.85*t)+.29*sin(1.341*t+.16)+.25*sin(2.64*t+1.9))*wind
   const bend=.047*breeze+.032*pressure+.033*flip+.18*flight
   const {s,sky,tint,action,body,cam}=v
   const landscape=ease((ratio-.67)/.64)
   const reach=6.52
   const R=min(.523*ratio,.236+.078*landscape)
   const cy=.413-.018*landscape+.031*sin(az*3.0)-.014*param(5)
   const cx=.287+.052*landscape+.067*sin(az*2.0)
   const focus=1+.018*sin(az*3.0)+.008*pressure+.29*flight
   const h=1/R
   // The composition moves diagonally as a catalogue choice rises. At no
   // point is the sphere itself screen-scaled or translated as a bitmap.
   const unveil=ease((flight-.04)/.358)
   const release=ease((flight-.748)/.249)
   const x=(cx-.5)*ratio*h+bend-.22*gaze-.61*flight-(.71*ratio*h+1.18)*unveil
   const y=(.5-cy)*h+.021*breeze-.24*gaze-.41*flight-.33*unveil
   const fov=360/Math.PI*Math.atan(h/(2*reach*focus))
   // Truck around the actual stem before pushing through the seed.
   // Side, crane and lens have different travel times; a reversal bends
   // the shot through depth rather than rewinding a screen-space scale.
   const slide=.52*track+.16*sin(az*2)+.049*sin(.41*t+az)
   const lift=.205*rush+.034*sin(.66*t)+.046*sin(az*3)
   const dolly=.594*pull+.081*gaze+.42*flight
   const pin=.084*track-.022*sin(az*2)
   const pitch=.115*rush+.049*pull+.016*sin(az*3)
   // Rotate the actual camera about the head rather than moving a
   // compositor layer. The slight truck follows the finger; the mountains
   // move the other way and nearby sheaves cross in front. The flower and
   // its rim stay within reach. Only a committed crossing takes the helm.
   const stay=1-ease((flight-.016)/.329)
   const close=approach*(1-ease((flight-.043)/.297))
   const rimBound=close*(1-.47*landscape)
   const handX=lateral*stay*(1-.32*rimBound),handY=vertical*stay*(1-.24*rimBound)
   const yaw=-(.223+.089*landscape)*handX,tiltY=(.132-.019*landscape)*handY
   // Move the eye towards the same world-space crown, at unchanged FOV.
   const closer=close*(2.26+.26*landscape)
   const ax=slide-pin,ay=lift-pitch,azEye=reach-dolly-closer-.23
   const py=ay*cos(tiltY)+azEye*sin(tiltY),pz=azEye*cos(tiltY)-ay*sin(tiltY)
   const xx=pin-.076*h*min(ratio,1.12)*handX-.097*ratio*h*close,yy=pitch+.039*h*handY+.067*h*close
   cam.setDirectLookAt([xx+ax*cos(yaw)+pz*sin(yaw),yy+py,.23+pz*cos(yaw)-ax*sin(yaw)],[xx,yy,.23],[.011*track,1,0],fov)
   cam.update(dt,ratio,true)
   s[2]=az;s[3]=t
   sky[0]=param(3);sky[1]=param(4);sky[2]=param(8);sky[3]=param(9)
   tint[0]=param(0);tint[1]=param(1);tint[2]=param(2);tint[3]=wind
   action[0]=flip;action[1]=flight;action[2]=gaze;action[3]=pressure
   const out=v.poses
   const M=cam.viewProjMatrix
   const invW=.5/(M[3]*x+M[7]*y+M[15])
   body[0]=.5+ratio*invW*(M[0]*x+M[4]*y+M[12])
   body[1]=.5-invW*(M[1]*x+M[5]*y+M[13])
   body[2]=cam.projMatrix[5]*invW;body[3]=param(5)
   frame(out,1,x,y,.0,bend*.29,1,.015,0,1,.68,.0,.12*pressure,1)
   const swivel=az+.225*param(6)+.061*sin(.42*t)+.043*pressure
   const tilt=.2+.056*sin(t*.391+1.4)+.12*param(6)
   const C=cos(tilt),S=sin(tilt)
   const sparkT=v.touch[2],sparkX=(v.touch[0]-.5)*h*ratio,sparkY=(.5-v.touch[1])*h
   const lit=sparkT>=0&&sparkT<1
   // Track the lifted seed, not a screen overlay. In reverse, exactly
   // the same achene slides back into the hole it left in the crown.
   const angle=az+param(6)*.78
   const headX=(.299-.057*landscape+.013*sin(angle*2))*ratio*h
   const headY=(.325-.035*landscape)*h-.058*cos(angle*3)
   // On confirmation rack focus onto this same seed. The camera first
   // trails its ascent, then catches it with the rest of the dome behind.
   const catchUp=sin(flight*Math.PI)
   // The airborne seed slides back in the moving air as its plume
   // meets the far edge of a portrait frame. This happens in world
   // coordinates, before its body, touch target and light are projected.
   const lee=(1-.71*landscape)*ratio*h*(handX>0?handX*(.129+.028*handX):.027*handX)
   const targetX=headX-lee-.025*ratio*h*close+.056*sin(.69*t)+.029*breeze-.492*gaze+ratio*h*(.072*catchUp-.139*flight)
   const targetY=headY+h*min(handY,0)*(.036+.033*landscape)+.065*sin(.91*t)+.043*sin(t*.63)+.014*breeze+.166*gaze+h*(.013*catchUp-.212*flight)
   const arm=.153+.105*sin(angle*2)+.104*sin(t*1.54)+.12*pressure+.09*flight
   const rise=.207+.149*cos(angle+.54*t)
   const activeZ=.84+.44*gaze+1.46*flight
   const activeScale=(reach-activeZ-dolly-closer)/reach/focus
   const count=labels.length
   // Lights and hair at the crown follow the same weather as the lifted
   // seed; the stem stays planted, and the rim ceases moving in still mode.
   const plume=1-ease(1-abs(q-count*Math.round(q/count)))
   const catchLight=plume*(1-sweep)*(1-flight)
   const ridge=.45+.107*sin(az*3+t*.76)+.1*breeze
   const bristle=catchLight*(.85+.28*pressure+.21*wind)
   // A very fast confirm can reach us before the camera has finished
   // crossing the other genres. Only the committed seed may touch ground.
   const lock=flight>0?ease((flight-.009)/.235):0
   const chosen=(rail?.choice??Math.round(q))%count
   const sites=v.sites
   sites.fill(-1)
   for(let i=0;i<COUNT;i++){
    const seed=bloom.seeds[i]
    const {ay,r,s:scale,spin}=seed
    const u=swivel+seed.az
    let dx=r*cos(u),dy=ay*C-r*sin(u)*S,dz=ay*S+r*sin(u)*C
    const j=FIRST+i
    const d0=dx*dx+dy*dy
    const depth=limit(dz*.65+.57)
    const near=abs(dz-.64-.17*pull-.24*close+(.11*track+yaw)*dx+tiltY*dy)
    const rim=limit(.65*dy+.68*dx+.11)
    // An impulse is attached to the nearest filaments in image space. It
    // travels along the crown rather than blindly animating a screen ripple.
    let hit=100
    if(lit){
     const ax=x+.76*dx,ay=y+.76*dy,az=.76*dz
     const w=.5*h/(M[3]*ax+M[7]*ay+M[11]*az+M[15])
     hit=hypot((M[0]*ax+M[4]*ay+M[8]*az+M[12])*w*ratio-sparkX,(M[1]*ax+M[5]*ay+M[9]*az+M[13])*w-sparkY)
    }
    const wave=lit?max(0,1-abs(1.88*sparkT-hit)*3.38)*(1-sparkT):0
    const edge=dy>.19&&dx>-.6?max(0,dy-.16)*(1-min(1,abs(dx-ridge)*1.32)):0
    const reachUp=bristle*edge
    const lean=reachUp*.044+.026*sin(1.69*t+.61*dz+2*dy)+.031*breeze*(.7+.3*sin(spin))
       +.048*pressure+.16*wave+.035*flip+.012*wind*sin(3.2*t+spin)
    const flow=ease((flight-.02*max(0,1-dx)-.034*(sin(spin)+1))/.469)
    // Pull from one side first, then entrain, with a distribution of
    // ballistic ranges. The seed and all its fibres always travel together.
    const vx=flow*(.98+2.68*(.5+.5*sin(1.36*spin))+1.04*dx)
    const vy=flow*(1.27+1.92*dy+.77*cos(spin*3))
    const vz=flow*(.08+1.17*dz)
    const ax=x+dx*.064+vx,ay0=y+dy*.062+vy+unveil*(1.24+1.33*sin(5.72*spin)),az0=dz*.062+vz
    const windup=lean*(1-d0*.77)
    dx=mix(dx+windup,.24+.57*cos(spin*3)+flow*.23,flow)
    dy=mix(dy+lean*.31,.93+.21*dy,flow);dz=mix(dz+.01*lean,.21+dz*.23,flow)
    const defocus=(.03+.77*near*near+.12*(1-depth))*(1-.83*flow)
    const hot=(.57+.45*depth+.11*rim)*(.82+.23*sin(1.6*spin)**2)
    const gleam=.18*reachUp+.13*rim+.64*wave+.24*flip+.84*flow
    const light=hot+gleam
    let px=ax,py=ay0,pz=az0,radius=scale*(1+.059*reachUp-flow*(.57-.20*dz))*(1-.784*unveil),fluff=1+.115*reachUp-.14*wave-.12*flip-.059*flow
    let brightness=light*(1-.63*unveil),haze=defocus+.137*unveil,fire=gleam*(1-.78*unveil),twist=spin+.18*breeze+.71*flow
    if(seed.life>=0){
      const d=seed.life-q
      const offset=d-count*Math.round(d/count)
      const u=mix(ease(1-abs(offset))*(1-sweep),seed.life===(chosen+count)%count?1:0,lock)
      if(u>0){
       const pol=Math.sign(offset),bendIn=pol*u*(1-u)*4
       radius=mix(radius,.735+.088*gaze+.55*flight,u)
       // First follow the head of the stem, then cup, then unfold.
       const tilt0=arm+.64*bendIn+.21*flip-.14*gaze+.31*catchUp
       const outer=sin(tilt0),up=cos(tilt0)
       const dist=radius*seed.length
       px=mix(ax,targetX*activeScale-outer*dist-.097*ratio*h*close,u)+.22*bendIn
       py=mix(ay0,targetY*activeScale-up*dist+.067*h*close,u)-.191*bendIn+.156*flip*u
       pz=mix(az0,activeZ,u)+.38*bendIn
       dx=mix(dx,outer,u);dy=mix(dy,up,u);dz=mix(dz,rise,u)
       fluff=mix(fluff,1.258+.119*gaze,u)-.26*abs(bendIn)
       twist+=u*(.6*sin(.49*t)+.31*sin(angle)+1.64*flight)
       brightness=mix(light,1.96+.28*pressure+.16*gaze+.32*flight,u)
       fire=mix(gleam,.78,u)
       haze=mix(defocus,.0,u)
       if(flight>0){
        // Solve the homogeneous projection for the tip, then move the
        // whole live body in world space. Its crown stays free to turn.
        const soft=ease((flight-.026)/.328)*u
        const toe=ease((flight-.333)/.105),settle=ease((flight-.452)/.211)
        const tilt=-.109+.42*release-.152*toe+.243*settle+.058*sin(az*2.31+t*.98)
        const globe=min(.388*ratio,.286),radiusNow=globe*(1+2.31*release)
        // Land tangentially on the changing crest. Same height and lateral
        // drift as the penumbra in sunrise(), same beat as foothold().
        const height=1-ease((flight-.204)/.198)
        const d=-.145+.097*height
        const meridian=.012*globe+radiusNow*d
        const sx=2*meridian/ratio
        const land=.545+.147*release+radiusNow*(1-sqrt(1-d*d))
        const crest=land+.00138*sin(103*meridian+.5)-.00139*sin(46*meridian)-.0039*sin(13*d+.94)
        const sy=1-2*(crest-.056*height+.0034*toe-.0015*settle)
        const A=M[0]-sx*M[3],B=M[4]-sx*M[7],C=M[1]-sy*M[3],D=M[5]-sy*M[7]
        const a=(sx*M[11]-M[8])*pz+sx*M[15]-M[12]
        const b=(sy*M[11]-M[9])*pz+sy*M[15]-M[13]
        const inverse=1/(A*D-C*B)
        px=mix(px,(D*a-B*b)*inverse,soft)
        py=mix(py,(A*b-C*a)*inverse,soft)
        const relative=2*(M[3]*px+M[7]*py+M[11]*pz+M[15])/cam.projMatrix[5]
        radius=mix(radius,min(.487*ratio,.259)*relative*(1+.68*release)/seed.length,soft)
        dx=mix(dx,sin(tilt),soft);dy=mix(dy,cos(tilt),soft);dz=mix(dz,.112,soft)
        fluff=mix(fluff,1.132+.153*release,soft)
        fire+=.287*soft
       }
      }
      // Project the *actual* seed head for touch picking. No location-
      // specific hotspot, and no commit (or model call) from this path.
      const n=radius*seed.length/(hypot(dx,dy,dz)||1)
      const px1=px+dx*n+seed.curl*radius,py1=py+dy*n,pz1=pz+dz*n
      const iw=.5/(M[3]*px1+M[7]*py1+M[11]*pz1+M[15])
      const slot=4*seed.life
      sites[slot]=.5+(M[0]*px1+M[4]*py1+M[8]*pz1+M[12])*iw
      sites[slot+1]=.5-(M[1]*px1+M[5]*py1+M[9]*pz1+M[13])*iw
      sites[slot+2]=u
      sites[slot+3]=dz
    }
    frame(out,j,px,py,pz,dx,dy,dz,twist,radius,brightness,haze,fire,fluff)
   }
   // The same wind, pressure and reversible turn move the small seasonal
   // details. No independent clock or animation lifecycle.
   v.weather.paint(labels,q,sweep,v,breeze,quiet)
   v.weather.veil(v,bloom.glints,FIRST,COUNT)
   // Soft-focus seeds already caught on a distant current.
   for(let i=0;i<bloom.seeds.length-COUNT;i++){
    const id=COUNT+FIRST+i
    const lift=.069*sin(1.13*t+i)+.032*sin(t*.7+.36*i)+.02*breeze
    const drift=.043*sin(.6*t+2*i)+.035*breeze
    const headX=([.116,.59,.876,.93][i]-.5)*ratio*h
    const headY=[.32,.381,.113,-.012][i]*h
    const size=[.26,.14,.266,.174][i]
    const z=-1.1-i*.11
    const lean=.13+.22*sin(angle+i)+.093*sin(t*1.62+i)+.11*pressure+.21*flip+.12*flight
    const dx=sin(lean),dy=cos(lean),dz=.28*sin(i*5)
    const dist=(reach-z)/reach
    const x1=headX*dist+drift+.43*sin(t*.21+i)+flight*1.2
    const y1=headY*dist+lift+.11*cos(.38*t+i)+flight*.5
    frame(out,id,x1-dx*size*.69,y1-dy*size*.69,z,dx,dy,dz,bloom.seeds[COUNT+i].spin+.44*t+.28*angle,size,.55,.28,-.1,1-.17*flip)
   }
 }
}
