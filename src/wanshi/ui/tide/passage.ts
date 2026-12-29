import {Glide,Eye} from './glide'
import {crossing} from './arrival'
import {makeBloom,SEATS} from './floret'
import {Weather} from './weather'
import {wind} from './wind'
import {OrbitCamera} from './mesh/math'
import {notice,shoreGL,type Renderer,type View} from './render'

type Dock=ReturnType<typeof harbour>
let waiting:Dock|undefined,timer=0

// The lean launch shell and complete App can hand the *live same* ground
// to one another without another geometry rebuild or game-state authority.
export function embark(host:HTMLElement,labels:string[],position:number,quiet:boolean,light:boolean){
 clearTimeout(timer)
 const water=waiting??harbour(labels,position,quiet,light)
 waiting=undefined
 water.attach(host)
 water.quality(light)
 water.mute(quiet)
 water.orbit(position)
 let launched=false
 return {look:water.look,approach:water.approach,looking:water.looking,ready:water.drawable,orbit:water.orbit,where:water.where,pick:water.pick,touch:water.touch,choose:water.choose,quality:water.quality,mute:water.mute,depart(){
    if(!launched){launched=true;water.depart()}
 },close(){
   if(launched)return
   water.suspend()
   if(document.querySelector('.book-frame'))return water.dispose()
   waiting=water
   timer=window.setTimeout(()=>{if(waiting===water){water.dispose();waiting=undefined}},310)
 }}
}
function harbour(labels:string[],position:number,quiet:boolean,light:boolean){
 const land=makeBloom(labels.length),compose=wind(land,labels)
 let node=document.createElement('canvas'),scene:Renderer|undefined
 let host:HTMLElement|undefined,closed=false,away=true,play=4.3
 let budget=1,overload=0,seen=0
 const rail=new Glide(position,labels.length),eye=new Eye()
 let frameId=0,lastTime=0,hot=0,width=0,height=0,scaled=1,flight=0,departed=false
 const pixels=new Float32Array(4),feet=new Float32Array([.65,.22,2,0])
 const v:View={weather:new Weather(),cam:new OrbitCamera(),s:pixels,sky:new Float32Array(4),tint:new Float32Array(4),
   body:new Float32Array(4),sites:new Float32Array(labels.length*4),touch:feet,action:new Float32Array(4),
   poses:new Float32Array(SEATS*20),dust:200,error:.54}
 v.poses.set(land.glints,SEATS*16)
 let pulse=-1e4,reading=0,chosen=0,pressure=0
 function resize(){
  if(!host)return
  const h=host.clientHeight||1,w=host.clientWidth||1
  if(width===w&&height===h&&scaled>0)return
  width=w;height=h
  const ratio=Math.min(devicePixelRatio||1,light?1:1.8,Math.sqrt((light?242000:896000*budget)/(w*h)))
  node.width=Math.max(1,Math.round(w*ratio));node.height=Math.max(1,Math.round(h*ratio));scaled=ratio
  pixels[0]=node.width;pixels[1]=node.height
  v.error=light?15:budget<.5?1.06:.52
  v.dust=light?74:budget<.5?126:214
  node.dataset.quality=light?'lite':'fine'
  redraw()
 }
 function visible(){return !closed&&!away&&!document.hidden}
 function redraw(){
   if(!frameId&&scene&&visible()&&!departed)frameId=requestAnimationFrame(paint)
 }
 function paint(now:number){
  frameId=0
  if(!visible()||!scene)return
  const mobile=width/height
  const moving=rail.active||eye.active
  const elapsed=now-lastTime
  if(!departed&&!moving&&!quiet&&elapsed<(light?66:39)&&now>hot){redraw();return}
  // Measure actual late frames instead of guessing from a user agent. Normal
  // cadence and reduced motion are not mistaken for overload. Always leave
  // the typographic layer at native device resolution.
  if(!quiet&&!departed&&!light&&++seen>3){
   if(elapsed>=(moving||now<hot?38:65)&&elapsed<550)overload++
   else if(elapsed<50)overload=Math.max(0,overload-1)
   if(overload>=3&&budget>.336){
    budget=Math.max(.335,budget*Math.min(.645,32/elapsed))
    scaled=0;overload=0;resize()
   }
  }
  const dt=Math.max(.001,Math.min(.12,elapsed*.001))
  if(!quiet)play+=dt
  lastTime=now
  feet[2]=quiet?2:Math.max(0,(now-pulse)/740)
  reading=departed?reading:quiet?chosen:reading+(chosen-reading)*(1-Math.exp(-dt*8.3))
  const aim=Math.max(0,1-1.1*feet[2])**2*feet[3]
  pressure=quiet?0:pressure+(aim-pressure)*(1-Math.exp(-dt*20))
  const stamp=Math.max(now,performance.now())
  rail.advance(stamp)
  eye.advance(stamp,quiet)
  compose(v,rail.reel.x,play,mobile,dt,flight,reading,pressure,quiet,rail,eye.x.x,eye.y.x,eye.z.x)
  const detail=v.weather.label
  try{scene.paint(v)}catch(e){
    host?.removeAttribute('data-painted')
    console.warn('渲染中断，保留开局控件',e)
    if(scene.path.startsWith('WebGPU'))fallback()
    else{scene.close();scene=undefined;node.remove()}
    return
  }
  if(node.dataset.current!==detail)node.dataset.current=detail
  if(host&&!host.hasAttribute('data-painted'))host.setAttribute('data-painted','')
  if(!quiet&&!departed)redraw()
 }
 function cancel(){cancelAnimationFrame(frameId);frameId=0}
 const resizeWatch=new ResizeObserver(resize)
 function visibility(){if(document.hidden)cancel();else{lastTime=0;redraw()}}
 function attach(n:HTMLElement){
   host=n;away=false
   host.replaceChildren(node)
   resizeWatch.observe(host)
   document.addEventListener('visibilitychange',visibility)
   resize()
   if(scene){cancel();hot=performance.now()+180;paint(performance.now())}
 }
 function ready(next:Renderer){
  if(closed){next.close();return}
  scene=next;node.dataset.path=next.path
  if(host){scaled=0;resize();redraw()}
 }
 function fallback(){
  if(closed||departed||scene?.path==='WebGL2')return
  cancel()
  scene?.close();scene=undefined
  host?.removeAttribute('data-painted')
  const fresh=document.createElement('canvas')
  node.replaceWith(fresh);node=fresh
  try{
   const alternate=shoreGL(node,land)
   if(!alternate){node.remove();return}
   node.addEventListener('webglcontextlost',e=>{if(!closed){e.preventDefault();cancel();host?.removeAttribute('data-painted');delete node.dataset.current}},{once:true})
   node.addEventListener('webglcontextrestored',()=>{if(!closed){scene=undefined;fallback()}},{once:true})
   ready(alternate)
  }catch(e){node.remove();console.warn('此设备无法使用立体场景',e)}
 }
 async function start(){
   if('gpu' in navigator){
    try{
      const {globe}=await import('./gpu')
      if(closed)return
      const request=node
      const gpu=await globe(request,land,()=>{if(node===request)fallback()})
      if(node!==request){gpu?.close();return}
      if(gpu){ready(gpu);return}
    }catch(e){console.warn('此设备将使用兼容渲染',e)}
   }
   fallback()
 }
 void start()
 return {attach,drawable(){return !!scene&&!departed},looking(){return eye.offset},
  look(dx:number,dy:number){
   if(!host||!scene||departed)return false
   const now=performance.now()
   const changed=eye.move(dx/Math.max(123,Math.min(width*.55,393)),dy/Math.max(95,Math.min(height*.307,336)),now,quiet)
   hot=now+120;redraw()
   return changed
  },approach(delta:number){
    if(!host||!scene||departed)return false
    const now=performance.now()
    const changed=eye.approach(delta,now,quiet)
    hot=now+120;redraw()
    return changed
  },pick(x:number,y:number){
    if(!host||!scene||departed)return -1
    const {left,top,width:w,height:h}=host.getBoundingClientRect()
    const px=x-left,py=y-top
    const detail=v.weather.pick(px/w,py/h,w,h)
    if(detail>=0)return detail
    const [a,b,d]=v.body
    const inBloom=Math.hypot(px-w*.5-h*(a-.5),py-h*b)<h*d*.994
    const maxSize=(d*h*.14)**2
    let best=-1,cost=Infinity
    for(let j=0;j<v.sites.length;j+=4){
      const [u,vp,lift,front]=v.sites.subarray(j,j+4)
      if(lift<0)continue
      const dx=px-u*w,dy=py-vp*h
      if(lift>.66&&Math.hypot(dx,dy*.76)<Math.max(34,d*h*.32))return j/4
      if(!inBloom||lift>.46||front<-.21)continue
      const q=dx*dx+dy*dy+maxSize*(1-front)
      if(q<cost){cost=q;best=j/4}
    }
    return best
  },touch(x:number,y:number,strength=1){
    if(quiet||!host||departed)return
    const r=host.getBoundingClientRect()
    feet[0]=(x-r.left)/r.width;feet[1]=(y-r.top)/r.height;feet[3]=strength
    pulse=performance.now();hot=pulse+475;redraw()
  },choose(on:boolean){
    chosen=on?1:0
    hot=performance.now()+470;redraw()
  },where(){return rail.reel.x},orbit(q:number,grip=false,snap=false){
   const now=performance.now()
   rail.set(q,now,grip,snap||quiet)
   hot=now+90;redraw()
  },quality(q:boolean){if(light!==q){light=q;scaled=0;resize()}},
  mute(q:boolean){if(quiet!==q){quiet=q;cancel();redraw()}},
  depart(){
    const dock=host
    this.suspend()
    if(quiet||!dock||!scene||document.hidden){this.dispose();return}
    departed=true;away=false
    try{crossing(dock,t=>{flight=t;paint(performance.now())},()=>this.dispose())}catch{this.dispose()}
  },
  suspend(){
   away=true;cancel();resizeWatch.disconnect()
   document.removeEventListener('visibilitychange',visibility);host=undefined
  },dispose(){closed=true;cancel();scene?.close();scene=undefined;node.remove()}}
}
export {notice}
