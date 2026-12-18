<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue';
import {meshPoster,meshView,prepareMesh,prepareMeshTrial,startMeshPainter,type MeshPainter,type MeshPose} from './sceneMeshRender';
import {rangeEvents} from './rangeGesture';
import type {Mesh3D} from '../schema/mesh3d';
const props=defineProps<{mesh:Mesh3D; label?:string; live?:boolean; linkedAmount?:number}>();
const p={get mesh(){return prepared.value!;},get live(){return props.live;},get label(){return props.label;}};
const trial=computed(()=>prepareMeshTrial(props.mesh));
const control=computed(()=>trial.value?props.mesh.deform?.control:undefined);
const amount=ref(control.value?.[1]??0);
const linked=computed(()=>props.mesh.deform?.input!==undefined);
const requestedAmount=computed(()=>linked.value
  ? (props.live?props.linkedAmount:undefined)
  : (props.live?amount.value:control.value?.[1]));
const shaped=computed(()=>requestedAmount.value===undefined?undefined:trial.value?.sample(requestedAmount.value));
const shapeWarning=computed(()=>{
  const spec=control.value, value=requestedAmount.value;
  if(!spec||shaped.value||(!props.live&&linked.value))return '';
  if(linked.value&&value===undefined)return '还没有可用的联动数值，已显示原形。';
  if(linked.value&&value!==undefined&&(value<spec[2]||value>spec[3]))return '联动数值超出形变范围，已显示原形。';
  return '当前参数不能形成完整图形，已显示原形。';
});
const prepared=computed(()=>shaped.value??trial.value?.base??prepareMesh(props.mesh));
const host=ref<HTMLElement>(), viewBox=ref<HTMLElement>(), canvas=ref<HTMLCanvasElement>();
const camera=ref<MeshPose>(p.mesh.view), opened=ref(false), showing=ref(false), failed=ref(false), canvasKey=ref(0);
const interactive=computed(()=>p.live===true&&opened.value);
const poster=computed(()=>meshPoster(p.mesh,camera.value));
let painter:MeshPainter|undefined, frame=0, morphFrame=0, pendingShape=0, disposed=false;
const stopMorph=()=>{if(morphFrame){cancelAnimationFrame(morphFrame);morphFrame=0;}};
const resetShape=()=>{stopMorph();amount.value=control.value?.[1]??0;};
function setAmount(event:Event){
  const input=event.target as HTMLInputElement, next=input.valueAsNumber, spec=control.value;
  if(disposed||!p.live||linked.value||!input.isConnected||input.closest('[inert]')||!spec||!Number.isFinite(next)||next<spec[2]||next>spec[3])return;
  pendingShape=next;
  if(morphFrame)return;
  morphFrame=requestAnimationFrame(()=>{
    morphFrame=0;
    if(!disposed&&p.live&&!linked.value&&control.value===spec)amount.value=pendingShape;
  });
}
const shapeEvents = rangeEvents(setAmount);
let intersect:IntersectionObserver|undefined, resize:ResizeObserver|undefined;
type Gesture={id:number;start:[number,number];pose:MeshPose};
let candidate:Gesture|undefined;
let grab:(Gesture&{initialHorizontalOnly:boolean})|undefined;
let visible=true, mountTurn=0;
const drop=()=>{
  if(frame){cancelAnimationFrame(frame);frame=0;}
  mountTurn++;candidate=grab=undefined;showing.value=false;
  const existing=painter;painter=undefined;
  if(existing){existing.dispose();canvasKey.value++;}
};
function requestDraw(){
  if(frame||!painter||!showing.value||document.hidden||!visible)return;
  frame=requestAnimationFrame(()=>{frame=0;if(painter?.paint(p.mesh,camera.value)!==true) showing.value=false;});
}
async function open(focus=false, fallback?:MeshPose){
  if(!p.live||disposed||!visible||!viewBox.value||document.hidden)return;
  if(painter){showing.value=true;if(focus)viewBox.value?.focus({preventScroll:true});requestDraw();return;}
  const turn=++mountTurn;
  opened.value=true;failed.value=false;
  await nextTick();
  if(turn!==mountTurn||disposed||!interactive.value||!canvas.value||!visible||document.hidden)return;
  painter=startMeshPainter(canvas.value);
  showing.value=!!painter;
  if(!painter){
    failed.value=true;opened.value=false;candidate=grab=undefined;
    if(fallback)camera.value=fallback;
    canvasKey.value++;return;
  }
  if(focus)viewBox.value?.focus({preventScroll:true});
  requestDraw();
}
function close(){
  opened.value=false;failed.value=false;drop();
}
function lose(e:Event){
  const which=e.currentTarget;
  if(which!==canvas.value||!painter)return;
  e.preventDefault();close();failed.value=true;
}
function reset(){camera.value=p.mesh.view;}
const startCapture=(target:HTMLElement,id:number)=>{
  target.setPointerCapture(id);
  target.focus({preventScroll:true});
};
const applyMotion=(g:Gesture&{initialHorizontalOnly:boolean},e:PointerEvent)=>{
  const dx=e.clientX-g.start[0],dy=e.clientY-g.start[1];
  camera.value=meshView(g.pose.yaw+dx*.66,g.pose.pitch+(g.initialHorizontalOnly?0:dy*.53));
};
function start(e:PointerEvent){
  if(!p.live||failed.value||!e.isPrimary||e.button!==0||candidate||grab)return;
  const initial:Gesture={id:e.pointerId,start:[e.clientX,e.clientY],pose:camera.value};
  if(!interactive.value){candidate=initial;return;}
  grab={...initial,initialHorizontalOnly:false};
  startCapture(e.currentTarget as HTMLElement,e.pointerId);
}
function move(e:PointerEvent){
  const trial=candidate;
  if(trial?.id===e.pointerId){
    const dx=Math.abs(e.clientX-trial.start[0]),dy=Math.abs(e.clientY-trial.start[1]);
    // CSS pan-y is evaluated when the pointer goes down. Do not capture a
    // native page scroll or turn on a canvas for incidental contact.
    if(dy>=14&&dy>dx){candidate=undefined;return;}
    if(dx<14||dx<dy*1.5)return;
    candidate=undefined;grab={...trial,initialHorizontalOnly:true};
    startCapture(e.currentTarget as HTMLElement,e.pointerId);
    void open(false,trial.pose);
  }
  if(grab?.id===e.pointerId&&interactive.value)applyMotion(grab,e);
}
function end(e:PointerEvent){
  if(candidate?.id===e.pointerId)candidate=undefined;
  if(grab?.id===e.pointerId){if(interactive.value)applyMotion(grab,e);grab=undefined;}
}
function cancel(e:PointerEvent){
  if(candidate?.id===e.pointerId)candidate=undefined;
  if(grab?.id===e.pointerId)grab=undefined;
}
function key(e:KeyboardEvent){
  if(!interactive.value||e.altKey||e.ctrlKey||e.metaKey)return;
  const step=e.shiftKey?30:6;
  const drift:Record<string,[number,number]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
  if(e.key==='Escape'){e.preventDefault();close();return;}
  if(e.key==='Home'){e.preventDefault();reset();return;}
  const d=drift[e.key];if(!d)return;
  e.preventDefault();e.stopPropagation();camera.value=meshView(camera.value.yaw+d[0],camera.value.pitch+d[1]);
}
function visibility(){
  if(document.hidden)drop();
  else if(opened.value&&visible) void open();
}
watch(camera,requestDraw);
// The settled host can publish another validated object for the same mesh.
// Keep the reader's pose only while the full authored geometry/view agree.
const authorship=computed(()=>JSON.stringify([props.mesh.view??null,props.mesh.vertices,props.mesh.faces,props.mesh.deform??null]));
watch(authorship,()=>{resetShape();camera.value=p.mesh.view;});
watch(()=>p.mesh,requestDraw);
watch(()=>p.live, live=>{if(!live){resetShape();close();}});
onMounted(()=>{
  if(!host.value||!viewBox.value)return;
  if(typeof IntersectionObserver==='function'){
    intersect=new IntersectionObserver((xs)=>{
      if(!xs.length)return;
      const next=xs[0]!.isIntersecting;
      if(next===visible)return;
      visible=next;
      if(!visible)drop();
      else if(opened.value)void open();
    });intersect.observe(host.value);
  }
  if(typeof ResizeObserver==='function'){resize=new ResizeObserver(requestDraw);resize.observe(viewBox.value);}
  document.addEventListener('visibilitychange',visibility);
});
onUnmounted(()=>{
  disposed=true;intersect?.disconnect();resize?.disconnect();
  document.removeEventListener('visibilitychange',visibility);stopMorph();drop();
});
</script>

<template>
  <figure ref="host" class="g g-mesh-orbit" :data-view-mode="showing?'perspective':'poster'"
    :data-yaw="camera.yaw.toFixed(3)" :data-pitch="camera.pitch.toFixed(3)">
    <figcaption v-if="label" class="g-mesh-caption">{{label}}</figcaption>
    <div ref="viewBox" class="g-mesh-stage" :class="{'g-mesh-grab':interactive,'g-mesh-armable':live&&!failed}" :tabindex="interactive?0:undefined"
      :aria-label="interactive?'观察视角：拖动或用方向键，Home 复位、Esc 结束':'物件的静态观察图'"
      role="group" @pointerdown="start" @pointermove="move" @pointerup="end" @pointercancel="cancel"
      @lostpointercapture="cancel" @keydown="key">
      <svg v-if="!showing" class="g-mesh-canvas" viewBox="0 0 100 80" role="img" :aria-label="label||'物件观察图'">
        <polygon v-for="f in poster" :key="f.index" :points="f.points" :fill="f.swatch"/>
      </svg>
      <canvas v-if="opened" :key="canvasKey" ref="canvas" class="g-mesh-canvas"
        :class="{'g-mesh-canvas-hidden':!showing}" aria-hidden="true" @webglcontextlost="lose"/>
    </div>
    <div v-if="live" class="g-mesh-tools">
      <button type="button" :aria-pressed="interactive" @click="interactive?close():open(true)">{{interactive?'结束转动':'转动观察'}}</button>
      <button v-if="interactive" type="button" @click="reset">复位</button>
      <small v-if="failed" role="status">暂不能实时转动，静态示意仍可看。</small>
      <small v-else-if="interactive">在图内拖动，图外可继续滑动阅读。</small>
      <small v-else>横拖图像可直接绕看。</small>
    </div>
    <div v-if="live&&control&&!linked" class="g-mesh-shape">
      <label class="g-scene-param" data-layout="wide">
        <span>{{control[0]}}</span>
        <input type="range" :min="control[2]" :max="control[3]" :step="control[4]" :value="amount"
          :aria-label="control[0]" :style="{'--range-fill':((amount-control[2])/(control[3]-control[2])*100)+'%'}"
          @input="shapeEvents.onInput" @pointermove="shapeEvents.onPointermove"
          @pointerdown="shapeEvents.onPointerdown" @pointerup="shapeEvents.onPointerup"
          @pointercancel="shapeEvents.onPointercancel" @lostpointercapture="shapeEvents.onLostpointercapture">
        <output>{{amount}}</output>
      </label>
      <button type="button" class="g-scene-reset" :disabled="amount===control[1]" @click="resetShape">重置形状</button>
    </div>
    <small v-if="shapeWarning" class="g-mesh-shape-warning" role="status">{{shapeWarning}}</small>
  </figure>
</template>

<style>
.g-mesh-orbit{margin:0;min-inline-size:0;color:inherit}
.g-mesh-caption{padding-block:.35rem;color:inherit;font-weight:600}
.g-mesh-stage{position:relative;overflow:hidden;aspect-ratio:5/4;max-block-size:27rem;display:grid;isolation:isolate;touch-action:pan-y;
 background:radial-gradient(ellipse at 50% 60%,rgb(131 154 166/.16),transparent 69%),rgb(114 136 151/.10);border-radius:12px}
.g-mesh-canvas{position:absolute;inset:0;inline-size:100%;block-size:100%;display:block;pointer-events:none}
.g-mesh-armable{cursor:grab}
.g-mesh-grab{touch-action:none;cursor:grab;user-select:none}
.g-mesh-grab:active{cursor:grabbing}
.g-mesh-stage:focus-visible,.g-mesh-tools button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.g-mesh-canvas-hidden{opacity:0}
.g-mesh-tools{display:flex;gap:.45rem .8rem;align-items:center;flex-wrap:wrap;margin-block-start:.375rem;color:inherit}
.g-mesh-tools button{min-block-size:44px;background:none;border:1px solid rgb(116 133 144/.36);border-radius:99px;color:inherit;padding:.25rem .875rem;font:inherit}
.g-mesh-tools small{margin-inline-end:.25rem;opacity:.78}
.g-mesh-shape{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap;margin-block-start:.4rem}
.g-mesh-shape label{flex:1 1 12rem;min-width:0}.g-mesh-shape button{min-height:44px}
.g-mesh-shape-warning{display:block;margin-block-start:.35rem}
</style>
