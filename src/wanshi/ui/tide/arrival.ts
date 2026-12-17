// The app is mounted as soon as the original save transaction succeeds.
// Hold one opaque, live scene, not a translucent second game behind the
// input. Only the matching plain paper is dissolved into the first page.
const LAND_IN=396,LAND_OUT=474,EDGE=52
const NATURAL=LAND_OUT-LAND_IN
// Integrate a smooth speed ramp into and out of the landing. Every other
// shot keeps the existing wall-clock pace: see the landing, not a slow intro.
export function landingClock(ms:number,linger:number){
 const h=ms-LAND_IN
 if(h<=0)return ms
 if(h>=linger)return ms-(linger-NATURAL)
 const v=(NATURAL-EDGE)/(linger-EDGE)
 const lead=(x:number)=>{
   if(x>=EDGE)return EDGE*(1+v)*.5+(x-EDGE)*v
   const k=x/EDGE
   return x-EDGE*(1-v)*k*k*k*(1-.5*k)
 }
 return LAND_IN+(h<linger*.5?lead(h):NATURAL-lead(linger-h))
}
export function crossing(host:HTMLElement,advance:(t:number)=>void,release:()=>void){
 const found=host.querySelector('canvas')
 if(!found)return release()
 const live=found
 const box=host.getBoundingClientRect()
 const shell=document.createElement('div')
 shell.dataset.seedFlight='lift'
 Object.assign(shell.style,{position:'fixed',inset:'0',zIndex:'400',pointerEvents:'none',overflow:'hidden',background:'#071629'})
 shell.setAttribute('aria-hidden','true')
 Object.assign(live.style,{position:'absolute',top:box.y+'px',left:box.x+'px',width:box.width+'px',height:box.height+'px'})
 shell.appendChild(live)
 document.body.appendChild(shell)
 const born=performance.now()
 let done=false,id=0
 const motion=matchMedia('(prefers-reduced-motion:reduce)')
 const dispose=()=>{
  if(done)return
  done=true
  cancelAnimationFrame(id);clearTimeout(timer)
  document.removeEventListener('visibilitychange',dispose)
  window.removeEventListener('pointerdown',dispose,true)
  window.removeEventListener('keydown',dispose,true)
  window.removeEventListener('resize',dispose)
  shell.remove();release()
 }
 const linger=420
 const timer=window.setTimeout(dispose,1250+linger-NATURAL)
 document.addEventListener('visibilitychange',dispose)
 window.addEventListener('pointerdown',dispose,true)
 window.addEventListener('keydown',dispose,true)
 window.addEventListener('resize',dispose)
 const ramp=(v:number)=>{const t=Math.min(1,Math.max(0,v));return t*t*(3-2*t)}
 function sweep(now:number){
  if(done||document.hidden||motion.matches)return dispose()
  const elapsed=Math.max(0,now-born)
  const t=landingClock(elapsed,linger)
  if(t>=939)return dispose()
  if(t<772){
   const flight=ramp(t/757)
   if(shell.dataset.seedFlight==='lift'){
    const app=document.querySelector('.app')||document.body
    shell.style.background=getComputedStyle(app).getPropertyValue('--paper').trim()||'#f8f8f6'
    shell.dataset.seedFlight='wind'
   }
   advance(flight)
   live.style.opacity=String(1-ramp((t-531)/229))
  }else{
   live.style.visibility='hidden'
   shell.dataset.seedFlight='page'
   shell.style.opacity=String(1-ramp((t-772)/167))
  }
  id=requestAnimationFrame(sweep)
 }
 id=requestAnimationFrame(sweep)
}
