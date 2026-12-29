<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { lakePainter } from './waterLight'

const props=withDefaults(defineProps<{active?:boolean;night?:boolean;tint?:string}>(),{active:true})
const surface=ref<HTMLCanvasElement>()
const reduce=window.matchMedia('(prefers-reduced-motion: reduce)')
let pool:ReturnType<typeof lakePainter>
let observer:ResizeObserver|undefined
let visibility:IntersectionObserver|undefined
let inView=true,started=0,stillAt=0,frame=0,lastStep=0,dropped=false,drawn=false
let finger:{x:number;y:number;pointer:number}|undefined

function stop() {
  cancelAnimationFrame(frame)
  frame=0
  finger=undefined
}
function animate(now:number) {
  frame=0
  if (!props.active || !inView || !pool || document.hidden) return
  // Advancing at fixed steps keeps a slow frame from making the water
  // unstable. A sleeping tab never has to catch up on missed frames.
  const steps=Math.min(5,Math.floor((now-lastStep)/10))
  if(steps>0){
    lastStep=now-(now-lastStep)%10
    for(let n=0;n<steps;n++)pool.step()
  }
  const elapsed=now-started
  if(!dropped && elapsed>=660){pool.drop();dropped=true}
  if(now<stillAt){
    pool.render(elapsed,dropped||!!finger)
    frame=requestAnimationFrame(animate)
  }else pool.render(2600,false)
}
function wake(first=false) {
  if(!pool||!inView||!props.active||document.hidden)return
  if(reduce.matches){stop();pool.render(2600,false);return}
  const now=performance.now()
  if(first){
    started=now
    dropped=false
    drawn=true
  }
  stillAt=now+(first?2650:1950)
  if(!frame){lastStep=now;frame=requestAnimationFrame(animate)}
}
function repaint(){
  const el=surface.value
  stop()
  if(!props.active || !el || !el.clientWidth || !el.clientHeight){pool=undefined;return}
  const style=getComputedStyle(el)
  const night=props.night || document.documentElement.dataset.skin==='night'
  const paper=props.tint ? '#fcfbf7' : style.backgroundColor
  pool=lakePainter(el,{paper,night,tint:props.tint || (night?'#415d78':'#8ab2c1')})
  if(!pool)return
  if(drawn||reduce.matches)pool.render(2600,false)
  else wake(true)
}
function resume(){
  if(!props.active||document.hidden||!inView){stop();return}
  if(!pool)repaint()
  else if(!drawn)wake(true)
  else pool.render(2600,false)
}
function touch(e:PointerEvent) {
  if(!pool||!surface.value||reduce.matches||e.isPrimary===false)return
  const rect=surface.value.getBoundingClientRect()
  const x=e.clientX-rect.left, y=e.clientY-rect.top
  const initial=e.type==='pointerdown'
  if(!initial && (!finger||finger.pointer!==e.pointerId||Math.hypot(finger.x-x,finger.y-y)<4)) return
  finger={x,y,pointer:e.pointerId}
  pool.ripple(x/rect.width,y/rect.height,initial?1.8:.47)
  wake()
}
function release(){finger=undefined}
function pulse(u=.79) {
  if(!pool||reduce.matches||!props.active)return
  pool.ripple(u,.74,1.4)
  wake()
}
defineExpose({pulse})
onMounted(()=>{
  if(!surface.value)return
  observer=new ResizeObserver(repaint)
  observer.observe(surface.value)
  if('IntersectionObserver' in window){
    visibility=new IntersectionObserver(entries=>{
      const current=!!entries[0]?.isIntersecting
      if(current!==inView){ inView=current;resume() }
    })
    visibility.observe(surface.value)
  }
  document.addEventListener('visibilitychange',resume)
  reduce.addEventListener?.('change',repaint)
})
watch(()=>[props.night,props.tint,props.active],repaint,{flush:'post'})
onBeforeUnmount(()=>{
  stop()
  observer?.disconnect()
  visibility?.disconnect()
  document.removeEventListener('visibilitychange',resume)
  reduce.removeEventListener?.('change',repaint)
  pool=undefined
})
</script>

<template>
  <canvas ref="surface" aria-hidden="true" class="waterline" @pointerdown="touch" @pointermove="touch"
    @pointerup="release" @pointercancel="release" @pointerleave="release" />
</template>

<style scoped>
.waterline{display:block;position:absolute;inset:0;width:100%;height:100%;touch-action:pan-y pinch-zoom;user-select:none;
  background-color:var(--canvas,var(--paper));mask-image:linear-gradient(to bottom,transparent,#000 14%,#000 77%,transparent)}
</style>
