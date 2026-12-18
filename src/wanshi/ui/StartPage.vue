<script lang="ts">
declare const __HOME_GENRES__: readonly import('../text/catalog/entry').GenreHeading[]
let activeStage:typeof import('./tide/passage')|undefined
let sessionLight:boolean|undefined,retainedId:string|undefined,retainedQuery:string|undefined
</script>
<script setup lang="ts">
import {ref,computed,onMounted,onBeforeUnmount,watch} from 'vue'
import {Archive,ArrowUp,ArrowRight,ChevronDown,Settings2,Shuffle,PanelLeft,Bookmark,X,CirclePlus,Sparkles} from './icons'
import {groupGenreEntries} from '../text/catalog/entry'
import {holding,part,switchSound} from './tide/shoreScore'
import type {embark} from './tide/passage'
const props=withDefaults(defineProps<{sceneAllowed?:boolean;canResume:boolean;resumeCount?:number; resumeName:string; model?:string;initialGenre?:string;initialQuery?:string}>(),{sceneAllowed:true})
const emit = defineEmits<{browse:[query:string,id:string];resume:[];saves:[];settings:[];model:[]}>()
const query=ref(props.initialQuery ?? retainedQuery ?? '')
const choices=__HOME_GENRES__
const middle=Math.floor(choices.length/2)
const genres=[...choices.slice(middle),{id:'',label:'种种',category:''},...choices.slice(0,middle)]
const initial=props.initialGenre??retainedId
const index=ref(Math.max(0,initial?genres.findIndex(g=>g.id===initial):middle))
const reel=ref<HTMLElement>(),field=ref<HTMLElement>(),angled=ref(false)
const selected=computed(()=>genres[index.value])
const host=ref<HTMLElement>(),quiet=matchMedia('(prefers-reduced-motion: reduce)')
const sound=ref(holding()),light=ref(sessionLight??((navigator.hardwareConcurrency||8)<4))
const license=ref('')
let screen:ReturnType<typeof embark>|undefined,open=true
let goal=index.value,handle=0
let press:{id:number;x:number;y:number;from:number;prior:number;target:number;nx:number;ny:number;stamp:number;v:number;pan:boolean;scene:boolean;home:boolean}|undefined
let suppress=false,threshold=0
let touchButton:HTMLButtonElement|undefined
const touchEyes=new Map<number,{x:number;y:number}>()
let pinch:{main:number;other:number;distance:number}|undefined
function isField(target:EventTarget|null){return target===field.value||target===reel.value}
const wrap=(i:number)=>(i%genres.length+genres.length)%genres.length
const nearby=(i:number)=>genres[wrap(index.value+i)]
function position(){
 return screen?screen.where()+middle:goal
}
function to(t:number,animate=true){
 index.value=wrap(t);goal=t
 screen?.orbit(t-middle,false,!animate)
}
function align(i:number){
 const at=Math.round(position())
 to(at+wrap(i-at+middle)-middle)
}
function step(by:number){
 if(press)return
 // Keep each intentional click in the count; the next interpolation always
 // starts where the camera actually is, rather than queueing whole transitions.
 to(goal+by)
}
function look(x:number,y:number){
 angled.value=screen?.look(x,y)??false
}
function approach(delta:number){
  angled.value=screen?.approach(delta)??false
}
function centre(){
 look(0,0)
 if(document.activeElement?.classList.contains('find-eye'))reel.value?.focus({preventScroll:true})
}
function keyboard(e:KeyboardEvent){
 if(e.defaultPrevented||e.isComposing||e.altKey||e.metaKey||e.ctrlKey||press)return
 if((e.target as HTMLElement)?.closest('form,dialog,[contenteditable]'))return
 if(e.key==='Escape'&&angled.value){e.preventDefault();centre();return}
 if(e.target===reel.value&&screen?.ready()&&(e.key==='+'||e.key==='='||e.key==='-'||e.key==='Subtract')){
   e.preventDefault();approach(e.key==='-'||e.key==='Subtract'?-.25:.25);return
 }
 if(e.shiftKey){
  if(e.key.startsWith('Arrow')&&screen?.ready()){
   e.preventDefault()
   look(e.key==='ArrowLeft'?-55:e.key==='ArrowRight'?55:0,e.key==='ArrowUp'?-55:e.key==='ArrowDown'?55:0)
  }
  return
 }
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
  e.preventDefault();step(e.key==='ArrowRight'?1:-1)
 }
 if(e.key==='Home'){e.preventDefault();align(middle)}
}
// Keep the subtitle and actual opening in sync, including quick catalogue
// choices made inside the original genre picker. It can still be dismissed.
let pendingChoice=false
function seedCue(e:Event){
 const {open,id}=(e as CustomEvent<{open:boolean;id:string}>).detail
 if(open&&id){
   const i=genres.findIndex(g=>g.id===id)
   if(i>=0)align(i)
   if(pendingChoice)screen?.touch(innerWidth*.73,innerHeight*.18,.82)
 }
 pendingChoice=!!open
 screen?.choose(open)
}
function contact(e:PointerEvent){
 if(!e.isPrimary||e.button!==0||!reel.value)return
 screen?.touch(e.clientX,e.clientY,.94)
}
function startPress(id:number,x:number,y:number,time:number,scene:boolean,home=false,pan=false){
  return {scene,home,id,x,y,from:position(),prior:goal,target:goal,nx:x,ny:y,stamp:time,v:0,pan}
}
function pointer(e:PointerEvent){
 if(e.button!==0||!reel.value)return
 const onScene=isField(e.target)&&!!screen?.ready()
 if(e.pointerType==='touch'&&onScene){
   // Both fingers must have landed in the picture. A title/control
   // touch never becomes a lens gesture, even if it then crosses in.
   if(pinch)return
   const p=press
   if(p?.scene&&!p.home&&p.id!==e.pointerId&&touchEyes.has(p.id)){
     const left=touchEyes.get(p.id)!
     const distance=Math.hypot(left.x-e.clientX,left.y-e.clientY)
     touchEyes.set(e.pointerId,{x:e.clientX,y:e.clientY})
     pinch={main:p.id,other:e.pointerId,distance}
     clearHold();touchButton=undefined;press=undefined;suppress=true
     reel.value.setPointerCapture(p.id);reel.value.setPointerCapture(e.pointerId)
     return
   }
   if(!e.isPrimary||p)return
   touchEyes.set(e.pointerId,{x:e.clientX,y:e.clientY})
 }
 if(!e.isPrimary||press||pinch)return
 suppress=false;touchButton=undefined
 if(e.pointerType==='mouse'&&onScene)reel.value.setPointerCapture(e.pointerId)
 const home=!!(e.target as Element)?.closest('.find-eye')
 press=startPress(e.pointerId,e.clientX,e.clientY,e.timeStamp,onScene||home,home)
}
function pinchMove(e:PointerEvent){
 const finger=touchEyes.get(e.pointerId)
 if(!finger)return false
 finger.x=e.clientX;finger.y=e.clientY
 const p=pinch
 if(!p)return false
 const a=touchEyes.get(p.main)!,b=touchEyes.get(p.other)!
 const d=Math.hypot(a.x-b.x,a.y-b.y)
 if(Math.abs(d-p.distance)>=1.4){
   approach(1.63*Math.log(Math.max(24,d)/Math.max(24,p.distance)))
   p.distance=d
 }
 return true
}
function drag(e:PointerEvent){
 if(pinchMove(e))return
 const p=press
 if(!p||p.id!==e.pointerId)return
 const dx=e.clientX-p.x,dy=e.clientY-p.y
 if(!p.pan){
  if(Math.max(Math.abs(dx),Math.abs(dy))<6)return
  if(!p.scene&&Math.abs(dy)>Math.abs(dx)*1.1){clearHold();press=undefined;suppress=true;to(goal);return}
  clearHold();p.pan=true;suppress=true;p.from=position()
  if(e.type==='pointermove')reel.value?.setPointerCapture(e.pointerId)
 }
 if(p.scene){
  if(e.clientX!==p.nx||e.clientY!==p.ny)look(e.clientX-p.nx,e.clientY-p.ny)
  p.nx=e.clientX;p.ny=e.clientY
  return
 }
 const now=e.timeStamp,dt=now-p.stamp
 if(dt>0)p.v=.55*p.v+.45*(p.nx-e.clientX)/Math.max(6,dt)
 p.nx=e.clientX;p.stamp=now
 const scale=Math.min(375,Math.max(157,(reel.value?.clientWidth||390)*.53))
 const q=p.from-dx/scale
 index.value=wrap(Math.round(q))
 p.target=q
 screen?.orbit(q-middle,true)
}
function settle(e:PointerEvent,cancel=false){
 const p2=pinch
 if(p2&&(e.pointerId===p2.main||e.pointerId===p2.other)){
   if(!cancel)pinchMove(e)
   const next=e.pointerId===p2.main?p2.other:p2.main
   touchEyes.delete(e.pointerId);pinch=undefined
   const left=touchEyes.get(next)
   if(cancel){touchEyes.clear();suppress=true}
   // Re-anchor to the surviving finger; never replay the full pinch
   // trajectory as a pan or interpret its release as a seed tap.
   else if(left)press=startPress(next,left.x,left.y,e.timeStamp,true,false,true)
   return
 }
 touchEyes.delete(e.pointerId)
 const p=press
 if(!p||p.id!==e.pointerId)return
 // Some touch drivers coalesce the last path into pointerup. A quick
 // flick can have no pointermove at all, and must not be read as a tap.
 if(!cancel&&(p.nx!==e.clientX||p.ny!==e.clientY))drag(e)
 press=undefined
 if(!p.pan){
  // Immediately after a fast camera drag some mobile engines consume
  // the first tap as "stop scrolling" and omit the compatibility click.
  // A deliberate tap to recenter is reversible, never a launch action.
  if(p.home&&!cancel){suppress=true;centre()}
  else if(!cancel&&e.pointerType==='touch'&&!p.scene){
   touchButton=(e.target as Element).closest<HTMLButtonElement>('.compass button')??undefined
  }
  return
 }
 if(reel.value?.hasPointerCapture(e.pointerId))reel.value.releasePointerCapture(e.pointerId)
 if(p.scene)return
 const v=(e.timeStamp-p.stamp<70&&Math.abs(p.v)>.4)?Math.sign(p.v)*Math.min(.46,Math.abs(p.v)*.42):0
 to(cancel?p.prior:Math.round(p.target+v))
}
// A native mobile browser may consume the first compatibility click
// after cancelling a pan. Use the actual release for a stationary tap,
// and consume only its synthetic click. Never listen to the document:
// in particular the subsequent confirmation is a separate gesture.
function releaseTitle(e:TouchEvent){
 const target=touchButton
 touchButton=undefined
 if(!target||suppress||press||e.touches.length||!e.cancelable)return
 e.preventDefault()
 target.click()
}
function interrupt(){
 clearHold();touchButton=undefined
 if(pinch){
   const pair=pinch;pinch=undefined;touchEyes.clear();suppress=true
   for(const id of [pair.main,pair.other])if(reel.value?.hasPointerCapture(id))reel.value.releasePointerCapture(id)
 }
 if(!press)return
 touchEyes.clear()
 const p=press
 press=undefined;suppress=true
 if(reel.value?.hasPointerCapture(p.id))reel.value.releasePointerCapture(p.id)
 if(!p.scene&&p.pan)to(p.prior)
}
function pickSeed(e:MouseEvent){
 if(!isField(e.target)||!screen||!e.detail||suppress)return
 const n=screen.pick(e.clientX,e.clientY)
 if(n<0)return
 const i=wrap(middle+n)
 if(i===index.value){emit('browse','',selected.value.id);return}
 align(i)
}
function guard(e:MouseEvent){
 if(suppress&&e.detail!==0){e.stopImmediatePropagation();e.preventDefault();suppress=false}
}
function wheel(e:WheelEvent){
 const delta=e.deltaX||(e.shiftKey?e.deltaY:0)
 if(!delta||Math.abs(delta)<Math.abs(e.deltaY)&&!e.shiftKey)return
 e.preventDefault()
 if(e.timeStamp>threshold){step(delta>0?1:-1);threshold=e.timeStamp+212}
}
function quality(){
 light.value=!light.value;sessionLight=light.value;screen?.quality(light.value)
}
function music(){
 try{sound.value=switchSound(!sound.value)}catch{sound.value=false}
}
function motion(){screen?.mute(quiet.matches);if(quiet.matches)to(goal,false)}
function depart(e:Event){
 const id=(e as CustomEvent<string>).detail
 const i=genres.findIndex(g=>g.id===id)
 if(i>=0)align(i)
 screen?.depart()
}
function pauseAudio(){if(document.hidden){interrupt();sound.value=switchSound(false)}}
// Mobile browsers can wait until touchend before :active. Light the pressed
// control immediately; this path must never trigger a click or a game action.
let held:HTMLButtonElement|undefined
function clearHold(){
 held?.removeAttribute('data-dew')
 held=undefined
}
function hold(e:PointerEvent){
 if(!e.isPrimary||e.button!==0)return
 clearHold()
 held=(e.target as HTMLElement)?.closest?.<HTMLButtonElement>('.landfall button,.catalog-dialog[open] button')??undefined
 if(held&&!held.disabled)held.setAttribute('data-dew','')
}
function enterStage(stage:typeof import('./tide/passage')){
 if(!open||!host.value)return
 activeStage=stage
 license.value=stage.notice
 screen=stage.embark(host.value,[...genres.slice(middle),...genres.slice(0,middle)].map(g=>g.label),goal-middle,quiet.matches,light.value)
 angled.value=screen.looking()
 screen.choose(pendingChoice||!!document.querySelector('.catalog-dialog[open]'))
}
onMounted(()=>{
 document.addEventListener('pointerdown',hold,true)
 document.addEventListener('pointerup',clearHold,true)
 document.addEventListener('pointercancel',clearHold,true)
 window.addEventListener('blur',interrupt)
 quiet.addEventListener?.('change',motion)
 document.addEventListener('visibilitychange',pauseAudio)
 window.addEventListener('zz:first-breath',depart)
 window.addEventListener('zz:seed-cue',seedCue)
 startStage()
})
let stageRequested=false
function startStage(){
 // A returning reader is waiting for durable storage, not visiting the
 // opening. Keep its lightweight controls; don't boot rendering during
 // that uncertain interval. Explicit launches retain the scene hand-off.
 if(!open||!host.value||props.sceneAllowed===false||stageRequested)return
 stageRequested=true
 // During the small-home → application hand-off, the scene is already
 // playing. Adopt it synchronously, before the next browser paint.
 if(activeStage){
  try{enterStage(activeStage)}catch(e){console.warn('开局场景不可用，仍可选择题材',e)}
 }else handle=requestAnimationFrame(()=>{handle=requestAnimationFrame(()=>{
  void import('./tide/passage').then(enterStage).catch(e=>console.warn('开局场景不可用，仍可选择题材',e))
 })})
}
watch(()=>props.sceneAllowed,allowed=>{if(allowed)startStage()},{flush:'post'})
onBeforeUnmount(()=>{
 clearHold()
 document.removeEventListener('pointerdown',hold,true)
 document.removeEventListener('pointerup',clearHold,true)
 document.removeEventListener('pointercancel',clearHold,true)
 window.removeEventListener('blur',interrupt)
 open=false
 cancelAnimationFrame(handle)
 quiet.removeEventListener?.('change',motion)
 window.removeEventListener('zz:first-breath',depart)
 window.removeEventListener('zz:seed-cue',seedCue)
 document.removeEventListener('visibilitychange',pauseAudio)
 retainedId=selected.value?.id;retainedQuery=query.value
 screen?.close();part()
})
const menu=ref<HTMLDialogElement>()
function submit() {
  const results=groupGenreEntries(choices,query.value).flatMap(g=>g.genres)
  const exact=results.find(g=>g.label===query.value.trim())
  if (!query.value.trim()) return emit('browse','',selected.value?.id??'')
  emit('browse',query.value,exact?.id ?? (results.length===1?results[0].id:''))
}
function surprise() {
  const options=genres.map((_,i)=>i).filter(i=>i!==index.value&&i!==middle)
  align(options[Math.floor(Math.random()*options.length)])
}
function go(action:'settings'|'saves'|'model'|'resume') {
  menu.value?.close()
  if(action==='settings')emit('settings')
  if(action==='saves')emit('saves')
  if(action==='resume')emit('resume')
  if(action==='model')emit('model')
}
</script>
<template>
 <section class="landfall" @keydown="keyboard" @pointerdown.capture="contact">
  <div ref="host" class="shore" aria-hidden="true"></div>
  <div class="veil" aria-hidden="true"></div>
  <header class="skyline">
   <div>
    <button aria-label="打开菜单" @click="menu?.showModal()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 8h16M4 15h10"/></svg></button>
    <button :aria-label="light?'画质：轻量，切换至精细':'画质：精细，切换至轻量'" class="quality" @click="quality" :aria-pressed="!light">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m2 9 10-5 10 5-10 5zM2 13l10 5 10-5"/><path v-if="!light" d="m2 17 10 5 10-5"/></svg>
    </button>
   </div>
   <button v-if="selected.id" class="word" @click="align(middle)" aria-label="回到种种">种种</button>
   <h1 v-else>想过怎样的人生？</h1>
   <div>
    <button class="sound" @click="music" :aria-label="sound?'关闭音乐':'开启音乐'" :aria-pressed="sound">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M9 17V6l11-2v11M9 9l11-2"/><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15.5" rx="3" ry="2.5"/><path v-if="!sound" d="M4 3l17 18" stroke="#163454" stroke-width="4"/><path v-if="!sound" d="M4 3l17 18"/></svg>
    </button>
    <button aria-label="存档管理" @click="emit('saves')"><Archive/></button>
   </div>
  </header>
  <div class="rail" ref="reel" tabindex="0" aria-label="拖动画面转动视角；双指张合、或用加减键拉近和退远。左右滑动题名切换题材。Shift 加方向键转动视角，Esc 回正" role="group" @wheel="wheel" @pointerdown="pointer" @pointermove="drag" @pointerup="settle" @pointercancel="settle($event,true)" @lostpointercapture.self="settle($event,true)" @click.capture="guard" @click="pickSeed">
   <div class="look-field" ref="field" aria-hidden="true"></div>
   <button v-if="angled" class="find-eye" @click.stop="centre" aria-label="视角回正" title="视角回正">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="7.5"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>
   </button>
   <div class="compass" @touchend="releaseTitle">
    <button class="neighbor" aria-label="上一个题材" @click="step(-1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m15 5-7 7 7 7"/></svg><span>{{nearby(-1).label}}</span></button>
    <button class="enter" :data-index="index" aria-live="polite" aria-pressed="true" @click="emit('browse','',selected.id)">
     <strong :style="{'--letters':selected.label.length}"><b>{{selected.label}}</b></strong>
     <span v-if="selected.id" class="entry-cue">选取题材<ArrowRight/></span>
     <span v-else class="entry-cue">浏览 {{choices.length}} 种题材<ArrowRight/></span>
    </button>
    <button class="neighbor" aria-label="下一个题材" @click="step(1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m9 5 7 7-7 7"/></svg><span>{{nearby(1).label}}</span></button>
   </div>
  </div>
  <div class="landing">
   <div v-if="canResume" class="rejoin">
    <button class="resume" @click="emit('resume')"><Bookmark/><span>{{resumeName}}</span>继续阅读<ArrowRight/></button>
    <button v-if="resumeCount&&resumeCount>1" class="other-stories" @click="emit('saves')">全部 {{resumeCount}} 段人生</button>
   </div>
   <form role="search" @submit.prevent="submit">
    <div class="quick">
     <button type="button" aria-label="全部题材" title="全部题材" @click="emit('browse','','')"><PanelLeft/></button>
     <button type="button" aria-label="随机换一个" title="随机换一个" @click="surprise"><Shuffle/></button>
    </div>
    <input v-model="query" aria-label="搜索题材" placeholder="搜索题材" type="search" enterkeyhint="search" autocomplete="off">
    <button type="button" class="model" aria-label="选择模型" @click="emit('model')"><span>{{ model==='配置模型接口' ? '连接模型' : '模型' }}</span><ChevronDown/></button>
    <button class="send" :aria-label="query.trim()?'搜索':'选择题材'"><ArrowUp/></button>
   </form>
  </div>
  <span hidden>{{license}}</span>
  <dialog ref="menu" aria-label="菜单" @click.self="menu?.close()">
    <nav>
      <div class="menu-head"><strong>种种</strong><button aria-label="关闭菜单" class="circle" @click="menu?.close()"><X/></button></div>
      <button @click="menu?.close();emit('browse','','')"><CirclePlus/>开始新的人生</button>
      <button v-if="canResume" @click="go('resume')"><Bookmark/>继续阅读</button>
      <button @click="go('saves')"><Archive/>存档管理</button>
      <button @click="go('model')"><Sparkles/>模型</button>
      <button class="preferences" @click="go('settings')"><Settings2/>设置</button>
    </nav>
  </dialog>
 </section>
</template>
<style scoped>
.landfall{position:relative;isolation:isolate;display:flex;flex-direction:column;width:100%;height:100%;min-height:340px;overflow:hidden;color:#f7fdff;background:#051329;--white:#f7fdff;--pale:#c3dfef;--wharf:clamp(12px,4vw,28px);font-family:var(--sans);--serif:"Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif}
.shore,.veil{position:absolute;z-index:-1;inset:0;overflow:hidden;pointer-events:none}
.shore{background:radial-gradient(ellipse at 12% 30%,#528cb6 0%,#254f78 29%,#0c2344 50%,#06152c 78%)}
.shore :deep(canvas){display:block;width:100%;height:100%}
.veil{background:linear-gradient(180deg,#041a3138,transparent 15%,transparent 56%,#02132b1a 64%,#0311287d 81%,#031126df)}
.landfall button,.skyline,.skyline>div,.compass,.quick,.rejoin,.landing form,.menu-head{display:flex;align-items:center}
.landfall button{border:0;min-height:44px;min-width:44px;justify-content:center;padding:0;gap:7px;cursor:pointer;font:500 14px/1.4 var(--sans);color:inherit;border-radius:18px;background:transparent;transition:opacity .12s,transform .145s,background-color .12s;touch-action:manipulation}
.landfall button:is(:active,[data-dew]){opacity:1;transform:scale(.943);transition-duration:0s;background-color:#cdf4ff1b}
.landfall button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.landfall svg{flex:none;width:20px;height:20px;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.skyline,.menu-head{justify-content:space-between}
.skyline{flex:none;padding:max(8px,env(safe-area-inset-top)) max(6px,env(safe-area-inset-right),2.7vw) 0 max(6px,env(safe-area-inset-left),2.7vw)}
.skyline h1{color:var(--white);font:500 clamp(14px,4vw,18px)/1.5 var(--serif);letter-spacing:.07em;padding-left:.45em;text-align:center;margin:0;white-space:nowrap}
.skyline .quality svg{width:17px;height:17px}
.skyline .word{font:600 20px/1.3 var(--serif);letter-spacing:.15em;padding-inline-start:.15em}
.sound[aria-pressed=true]{color:#ffe2a1}
.rail{position:relative;touch-action:pinch-zoom;user-select:none;-webkit-user-select:none;display:flex;align-items:flex-end;justify-content:center;flex:1;min-height:0;cursor:grab}
.look-field{position:absolute;inset:0;z-index:-1}
.landfall:has(.shore canvas[data-path]) .look-field{touch-action:none}
.rail{isolation:isolate}
.rail:active{cursor:grabbing}
.rail:focus-visible{outline:1px solid #fff8;outline-offset:-4px}
.landfall .find-eye{position:absolute;left:var(--wharf);top:63%;width:44px;height:44px;border-radius:50%;background:#04193261;color:#ecf9ff;touch-action:pinch-zoom}
.landfall .find-eye svg{stroke-width:1.38}
@media (max-height:760px) and (max-aspect-ratio:6/5){.landfall .find-eye{top:51%}}
@media (max-height:480px) and (max-aspect-ratio:6/5){.landfall .find-eye{top:21%}}
.rail button{touch-action:pan-y pinch-zoom}
.compass{width:min(100%,598px);padding:0 var(--wharf);justify-content:space-between;margin-bottom:clamp(24px,7.2dvh,81px)}
.compass .neighbor{flex:1 1 26%;color:#d2def0;font:400 clamp(14px,3.85vw,17px)/1.4 var(--serif);gap:3px;justify-content:flex-start;min-height:66px}
.neighbor span{line-height:1.42;max-width:5em;text-wrap:balance}
.compass .neighbor:last-child{flex-direction:row-reverse}
.neighbor svg{width:17px;height:17px}
.compass .enter{flex:0 0 48%;flex-direction:column;gap:15px;min-height:103px;margin:0 auto;align-self:center}
.enter strong{font:500 min(52px,12.7vw,calc(36vw / var(--letters)),calc(208px / var(--letters)))/1.22 var(--serif);letter-spacing:.13em;padding-left:.13em;white-space:nowrap;color:var(--white)}
.enter span{font-size:clamp(13px,3.5vw,15px);font-weight:460;display:flex;gap:7px;align-items:center;color:#dcf0f9}
.enter span svg{width:15px;height:15px}
.enter i{font-variant-numeric:tabular-nums;font-style:normal;font-size:13px;letter-spacing:.04em}
.landing{flex:none;width:min(100% - var(--wharf)*2,540px);align-self:center;padding-bottom:max(20px,env(safe-area-inset-bottom))}
.rejoin,.quick{justify-content:center;gap:clamp(14px,7vw,50px)}
.rejoin{gap:12px}
.quick{margin:0;gap:0;display:flex}
.quick button svg{height:18px;width:18px}
.landing .quick button{color:#daebfa;font-weight:430}
.landing .resume{gap:6px;white-space:nowrap;color:#fff2ce}
.rejoin button.other-stories{font-size:13px;min-width:6em;color:var(--pale)}
.resume span{max-width:28vw;overflow:hidden;text-overflow:ellipsis}
.rejoin svg,.quick svg,.model svg{width:16px;height:16px}
.landfall .landing form{width:100%;min-height:53px;padding:3px 5px 3px 2px;gap:0;border-radius:28px;background:rgba(195,227,254,.09);border:1px solid rgba(189,223,255,.22);box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
.landfall .landing form:focus-within{border-color:#a8def5}
.landing input{display:block;background:none;border:0;outline:0;color:#fff;font:400 16px/1.5 var(--sans);padding:5px 0 5px 1px;flex:1;min-width:0;height:42px;color-scheme:dark}
.landfall .landing input::placeholder{color:#c1d6e6;font-size:15px}
.landing .model{gap:2px;padding-inline:5px;margin-inline-end:4px;color:#d9ebf7;font-size:13px}
.landing .model svg{width:14px}
.landing .send{color:#06152d;background:#eefbff;border-radius:50%;width:40px;height:40px;min-width:40px;min-height:40px}
.landing .send svg{stroke-width:2}
dialog{border:0;padding:0;margin:0;width:min(86vw,340px);height:100dvh;max-height:none;max-width:none;color:var(--ink);background:var(--paper);border-radius:0 24px 24px 0}
dialog::backdrop{background:#15182042}
nav{min-height:100%;display:flex;flex-direction:column;gap:4px;padding:calc(12px + env(safe-area-inset-top)) 14px max(16px,env(safe-area-inset-bottom))}
.menu-head{padding-left:14px;margin-bottom:14px}
nav>button{justify-content:flex-start;padding:0 14px;font-size:16px;min-height:50px;gap:14px;border-radius:14px}
.preferences{margin-top:auto}

.landfall .menu-head button{background:transparent;color:inherit;backdrop-filter:none}
.landfall dialog nav>button{justify-content:flex-start;padding:0 14px;font-size:16px;min-height:50px;gap:14px;border-radius:14px}
@media(hover:hover){.landfall button:hover{opacity:.81}.landfall dialog nav>button:hover{background:var(--soft)}}
@media(max-width:350px){.skyline{padding-inline:1px}.skyline h1{font-size:13px;letter-spacing:.025em}.landing input::placeholder{font-size:14px}.landing .model{font-size:12px;padding-inline:1px}.landing .send{min-width:38px;min-height:38px;width:38px;height:38px}}
@media(max-height:750px){.landing{padding-bottom:max(10px,env(safe-area-inset-bottom))}.compass{margin-bottom:5px}.quick{margin-bottom:3px}.compass .enter{gap:4px;min-height:68px}.enter strong{font-size:min(31px,calc(37vw / var(--letters)))}}
@media(max-height:690px){.landfall:has(.rejoin) .quick{display:none}.veil{background:linear-gradient(180deg,#03112575,transparent 14%,transparent 52%,#03142c48 56%,#021128f5 71%,#031023)}}
@media(max-height:555px){.quick{display:none}.skyline{padding-top:1px}}
@media(min-aspect-ratio:5/4) and (max-height:600px){
 .landfall{align-items:flex-end;min-height:290px}
 .shore{right:38%}
 .veil{background:linear-gradient(90deg,transparent 29%,#06152e55 44%,#06152e 61%)}
 .skyline{width:100%;padding-top:max(4px,env(safe-area-inset-top))}
 .skyline>div:first-child{margin-left:auto}.skyline h1,.skyline .word{order:-1}
 .rail{width:100%;padding-left:50%;align-items:center}
 .landing{width:49%;align-self:flex-end;padding-inline:10px}
 .compass{margin-bottom:0;padding:0 14px}
 .enter strong{font-size:min(29px,calc(19vw / var(--letters)))}
 .neighbor span{font-size:13px}.quick{display:flex}
 .landing .resume span{max-width:12vw}
}
@media(max-height:359px){.quick{display:none}}
@media(prefers-reduced-motion:reduce){.landfall button{transition:none}}

/* The picker shares the opening's ink, only when launched from home. */
:global(.app:has(.landfall) .catalog-dialog) {background:#0b1f37;color:#ecf7ff;border:1px solid #b6d5ec26}
:global(.app:has(.landfall) .catalog-dialog::backdrop){background:#03122469}
:global(.app:has(.landfall) .catalog-dialog :is(.genre-group h3,h3,small,p)){color:#bad0e3}
:global(.app:has(.landfall) .catalog-dialog :is(label,.genre-group .row)){background:#d3e9ff12;color:#e8f6ff}
:global(.app:has(.landfall) .catalog-dialog .results .row[aria-pressed=true]){background:#cef0ff1e}
:global(.app:has(.landfall) .catalog-dialog input){color:#f7fbff}
:global(.app:has(.landfall) .catalog-dialog .row i){border-color:#aac4d8}
:global(.app:has(.landfall) .catalog-dialog footer){border-color:#d6e9ff21}
:global(.app:has(.landfall) .catalog-dialog footer button){color:#071b33;background:#e8f5ff}
@media(max-width:540px){:global(.app:has(.landfall) .catalog-dialog){height:min(66dvh,620px)}}
.landfall .quick{display:flex;margin:0;gap:0}
.landing form{padding-inline:6px}
.landing input{padding-left:10px}
.landing .quick button{border-radius:50%}
.landfall .rail .enter:is(:active,[data-dew]){background:none}
.landfall .rail .neighbor:is(:active,[data-dew]){background:none;color:white;transform:translateX(-3px)}
.landfall .rail .neighbor:last-child:is(:active,[data-dew]){transform:translateX(3px)}
@media(min-aspect-ratio:6/5) and (min-height:601px){
 .veil{background:radial-gradient(45% 42% at 78% 59%,#03132bd9 3%,#0619366e 49%,transparent 89%),linear-gradient(0deg,#02142a8c,transparent 27%)}
}
@media(prefers-reduced-motion:reduce){
 .landfall button{transition:none}
 .landfall .rail .neighbor:is(:active,[data-dew]){transform:none}
}
.landfall .enter:is(:active,[data-dew]) .entry-cue{color:#ffdead}
.landfall .enter:is(:active,[data-dew]) strong{text-shadow:0 0 22px #d9edffb3}
.landfall .skyline button{border-radius:50%}
@media(max-height:750px){.compass{margin-bottom:clamp(15px,4.2dvh,42px)}}
@media(max-height:520px){.compass{margin-bottom:8px}.landfall .quick button:first-child{display:none}}
@media(min-aspect-ratio:6/5) and (min-height:601px){
 .landfall .rail{padding-left:49%;align-items:center;padding-top:12dvh}
 .landfall .compass{margin-bottom:0;padding:0 var(--wharf)}
 .landfall .landing{position:absolute;bottom:12%;right:5%;width:41%}
 .landfall .enter strong{font-size:min(55px,calc(16vw / var(--letters)),calc(216px / var(--letters)))}
}
:global(.app:has(.landfall) .catalog-dialog){background:linear-gradient(159deg,#193b5afd,#07182eff 58%);box-shadow:none;border:0}
:global(.app:has(.landfall) .catalog-dialog header){padding-block:10px}
:global(.app:has(.landfall) .catalog-dialog header h2){font-family:"Songti SC","Noto Serif CJK SC",serif;font-size:23px;letter-spacing:.09em}
:global(.app:has(.landfall) .catalog-dialog .row:not([aria-pressed=true],.genre-group .row)){background:transparent}
@media(hover:hover){:global(.app:has(.landfall) .catalog-dialog :is(header button,.row:not([aria-pressed=true])):hover){background:#b5d9ef14}}
:global(.app:has(.landfall) .catalog-dialog button:is(:active,[data-dew])){background:#a6e5ff2e;color:white}
:global(.app:has(.landfall) .catalog-dialog .genre-context){float:right;line-height:1.5}
:global(.app:has(.landfall) .catalog-dialog .results h3){margin-top:6px;margin-bottom:11px}
:global(.app:has(.landfall) .catalog-dialog .row i){width:15px;height:15px;margin:4px 6px 0 1px}
:global(.app:has(.landfall) .catalog-dialog .row[aria-pressed=true] i){border:3px solid #2c4965;background:#e6f8ff;outline:1px solid #daeeff}
:global(.app:has(.landfall) .catalog-dialog .row span){font-size:16px}
:global(.app:has(.landfall) .catalog-dialog footer){margin-top:auto}
:global(.app:has(.landfall) .catalog-dialog footer button){color:#0a253a;background:#edf7ff;min-height:50px}
:global(.app:has(.landfall) .catalog-dialog footer button:is(:active,[data-dew])){color:#0a253a;background:#ffe1ad;transform:scale(.976)}
@media (prefers-reduced-motion:no-preference){
 .landfall .enter strong{transition:text-shadow .15s}
 :global(.app:has(.landfall) .catalog-dialog[open]){animation:seed-rise .31s cubic-bezier(.12,.76,.23,1) both}
 :global(.app:has(.landfall) .catalog-dialog .row[aria-pressed=true] i){animation:seed-settle .32s ease-out both}
}
.landfall .enter strong b{display:inline-block;font:inherit;letter-spacing:inherit}
@keyframes seed-rise{from{opacity:0;transform:translateY(27px)}to{opacity:1;transform:none}}
@keyframes seed-settle{0%{box-shadow:0 0 0 0 #a3eeff99}to{box-shadow:0 0 0 13px transparent}}
</style>
