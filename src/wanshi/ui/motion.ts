import {Perception,bindEnvironment,type PerceptionBinding,type PerceptionLease} from '../core/experiment/perception'
import {ref} from 'vue'
import type {ProtectedChannel} from '../genui/art-policy/perceptionBridge'

// One R10 scheduler for all live controls. The clickable box never moves.
const held=new Map<number,{el:HTMLElement,b:PerceptionBinding,lease:PerceptionLease}>()
export const gestureRevision=ref(0)
export function protectedChannels():ProtectedChannel[]{
 return [...held.values()].filter(h=>h.el.closest('.pb-overview')).map(h=>({binding:h.b,channel:'press'}))
}
export function mountMotion(){
 const core=new Perception()
 const detach=bindEnvironment(core)
 const live=new Map<HTMLElement,{b:PerceptionBinding,center:{value:number},restore:()=>void}>()
 let disposed=false
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 let id=0
 const abort=new AbortController(),opts={capture:true,signal:abort.signal}
 function release(pointer:number){
  const h=held.get(pointer)
  if(!h)return
  held.delete(pointer)
  h.b.release('press',h.lease,{value:0})
  gestureRevision.value++
 }
 function clear(){for(const key of held.keys())release(key)}
 document.addEventListener('pointerdown',e=>{
  if(e.button!==0||!(e.target instanceof Element))return
  const el=e.target.closest<HTMLElement>('button,summary,[role=button]')
  if(!el||el.closest('[inert],:disabled,[aria-disabled=true]'))return
  if(el.matches('.shelf-item,.save-nav button,.chat-top button,.sd-row,.settings-row,.save-views button,.chat-menu button,.ed-jump,.chat-plus,.chat-send,.u-btn,.ed-setting,.pref-choice,.pref-skin,.pref-primary,.ed-api-main,.zz-widget-pill,.zz-widget-mini'))return
  release(e.pointerId)
  let entry=live.get(el)
  let b=entry?.b
  if(!b){
   const icon=el.querySelector<SVGElement>('svg')
   const target=icon??el
   const old=target.style.getPropertyValue('scale'),oldPriority=target.style.getPropertyPriority('scale')
   const origin=target.style.getPropertyValue('transform-origin'),originPriority=target.style.getPropertyPriority('transform-origin')
   const pressure=el.style.getPropertyValue('--pressure'),contact=el.style.getPropertyValue('--contact')
   const pressurePriority=el.style.getPropertyPriority('--pressure'),contactPriority=el.style.getPropertyPriority('--contact')
   const restore=()=>{
    if(pressure)el.style.setProperty('--pressure',pressure,pressurePriority);else el.style.removeProperty('--pressure')
    if(contact)el.style.setProperty('--contact',contact,contactPriority);else el.style.removeProperty('--contact')
    if(old)target.style.setProperty('scale',old,oldPriority);else target.style.removeProperty('scale')
    if(origin)target.style.setProperty('transform-origin',origin,originPriority);else target.style.removeProperty('transform-origin')
   }
   const box=el.getBoundingClientRect()
   const center={value:Math.max(0,Math.min(100,100*(e.clientX-box.left)/Math.max(1,box.width)))}
   const surface=el.matches('.book-tab,.pb-category,.mp-row,.pr-plus')
   const identity=el.closest<HTMLElement>('[data-group-id]')?.dataset.groupId??'shell'
   b=core.bind(identity+'.'+(++id),{press:{initial:0,min:0,max:1,paint:v=>{
    if(!v){
     restore()
     queueMicrotask(()=>{if(!disposed&&live.get(el)?.b===b&&!b!.read('press').held&&b!.read('press').target===0&&b!.read("press").value===0){b!.dispose();live.delete(el)}})
    }else if(!reduced.matches){
     target.style.transformOrigin=icon?'center':center.value+'% 50%'
     if(surface){
      el.style.setProperty('--pressure',String(v))
      el.style.setProperty('--contact',center.value+'%')
     }
     const strain=v*(icon ? .12 : .025)
     target.style.scale=(1-strain)+' '+(1-strain*.7)
    }
   }}})
   live.set(el,{b,center,restore})
  } else if(entry) {
   // 复用未释放完的 binding 时接触点必须按本次按压重算，不能沿用上次位置。
   const box=el.getBoundingClientRect()
   entry.center.value=Math.max(0,Math.min(100,100*(e.clientX-box.left)/Math.max(1,box.width)))
  }
  const lease=b.acquire('press',e.pointerId)
  if(!lease)return
  held.set(e.pointerId,{el,b,lease})
  b.preview('press',lease,1)
  gestureRevision.value++
 },opts)
 for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)
  document.addEventListener(type,e=>release(e.pointerId),opts)
 // 手指滑出按钮就释放按压态，与原生 :active 一致；否则按住拖走图标一直缩着。
 document.addEventListener('pointermove',e=>{
  const h=held.get(e.pointerId);if(!h)return
  const r=h.el.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)release(e.pointerId)
 },opts)
 // A preference change during a held gesture must remove its visual transform now.
 reduced.addEventListener('change',()=>{if(reduced.matches){clear();for(const entry of live.values())entry.restore()}},opts)
 window.addEventListener('blur',clear,opts)
 document.addEventListener('visibilitychange',clear,opts)
 const observer=new MutationObserver(()=>{
  for(const [key,h] of held)if(!h.el.isConnected||h.el.closest('[inert],:disabled,[aria-disabled=true]'))release(key)
 })
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','inert','aria-disabled']})
 return ()=>{
  if(disposed)return
  disposed=true
  clear();observer.disconnect();abort.abort();detach()
  // R10 dispose cancels frames; it does not repaint the channel to zero.
  for(const entry of live.values())entry.restore()
  core.dispose();live.clear()
 }
}
