<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref} from 'vue';
import type { ListeningState } from './listeningTypes';
import type { RainStage } from './rain/scene.mjs';
const props=defineProps<{state:ListeningState}>();
const emit=defineEmits<{toggle:[];previous:[];next:[];close:[];rate:[rate:number];voice:[id:string]}>();
const canvas=ref<HTMLCanvasElement>();
const started=ref(false);
const artWrong=ref(false);
const showBar=ref(true);
const notes=ref<'passage'|'settings'|null>(null);
const near=ref(false);
const moved=ref(false);
const ambient=ref(true);
const key=ref(0);
let stage:RainStage|undefined;
let request:AbortController|undefined;
let loadDeadline:number|undefined;
function clearLoadDeadline(){
  if(loadDeadline!==undefined)window.clearTimeout(loadDeadline);
  loadDeadline=undefined;
}
function noPicture(){
  clearLoadDeadline();
  artWrong.value=true;started.value=false;showBar.value=true;
}

const phaseLabel=computed(()=>({loading:'正在开始',playing:'正在朗读',paused:'已暂停',ended:'本段已读完',error:'朗读中断',idle:'待播放'}[props.state.phase]));
const toggleLabel=computed(()=>({loading:'取消朗读',playing:'暂停',paused:'继续',ended:'重听本段',error:'重试朗读',idle:'播放'}[props.state.phase]));
const here=computed(()=>`第 ${props.state.paragraph} 段 · 共 ${props.state.total} 段`);
const spoken=computed(()=>props.state.spokenIndex==null?0:Math.max(0,Math.min(props.state.text.length,props.state.spokenIndex)));
const hide=()=>{showBar.value=!showBar.value;if(!showBar.value)notes.value=null;};
async function startArt(){
  request?.abort();clearLoadDeadline();stage?.dispose();stage=undefined;
  const owner=request=new AbortController();
  artWrong.value=false;started.value=false;moved.value=false;near.value=false;key.value++;
  await nextTick();
  const holder=canvas.value;
  if(owner.signal.aborted||!holder)return;
  loadDeadline=window.setTimeout(()=>{
    if(request!==owner||owner.signal.aborted||started.value)return;
    owner.abort();stage?.dispose();stage=undefined;
    noPicture();
  },8500);
  try{
    const engine=await import('./rain/scene.mjs');
    if(owner.signal.aborted)return;
    if(!engine.supportsRainView(holder)){noPicture();return;}
    // Independent loading boundary: no 3-D asset is fetched for reading or TTS.
    const {default:mesh}=await import('./rain/rain-asset.mjs');
    const decoded=await engine.decodeStageAsset(mesh,owner.signal);
    if(owner.signal.aborted||canvas.value!==holder)return;
    stage=engine.mountRain(holder,decoded,{
      ambientMotion:ambient.value,
      onReady(){if(!owner.signal.aborted){clearLoadDeadline();started.value=true;}},
      onTap:hide,
      onViewChange(v){moved.value=v;},
      onError(){if(!owner.signal.aborted)noPicture();},
    });
  }catch{
    if(!owner.signal.aborted)noPicture();
  }
}
function lookCloser(){if(stage)near.value=stage.inspect();}
function home(){stage?.reset();near.value=false;}
function freeze(){ambient.value=!ambient.value;stage?.setAmbientMotion(ambient.value);}
function show(kind:'settings'|'passage'){notes.value=notes.value===kind?null:kind;showBar.value=true;}
function stageKey(e:KeyboardEvent){
 if(e.key===' '||e.key==='Enter'){e.preventDefault();hide();}
 else if((e.key==='+'||e.key==='=')&&started.value){e.preventDefault();stage?.zoom(1);}
 else if(e.key==='-'&&started.value){e.preventDefault();stage?.zoom(-1);}
 else if(e.key==='0'&&started.value){e.preventDefault();home();}
}
onMounted(()=>{void startArt();});
onBeforeUnmount(()=>{request?.abort();clearLoadDeadline();stage?.dispose();stage=undefined;});
</script>
<template>
 <section class="still-rain" aria-label="雨歇 · 留雨" :data-viewport="artWrong?'unavailable':started?'live':'loading'"
  :data-playing="state.phase" :data-voice-index="state.spokenIndex ?? ''" :data-paragraph="state.paragraph" :data-zoomed="moved || undefined">
  <canvas v-if="!artWrong" :key="key" ref="canvas" class="still-rain__view" tabindex="0"
   :aria-label="started?'雨后枝叶，单指转动，双指近看，轻点显示或收起界面':'正在加载三维枝叶'"
   @keydown="stageKey"></canvas>
  <div v-if="!started&&!artWrong" class="still-rain__center" role="status">正在打开画面</div>
  <div v-if="artWrong" class="still-rain__center still-rain__unavailable">
    <p role="status">此设备暂时无法显示立体画面，仍可朗读。</p>
    <button type="button" class="still-rain__retry" @click="startArt">重试画面</button>
  </div>
  <div class="still-rain__interface" :class="{'still-rain__interface--bare':!showBar&&started}">
   <header class="still-rain__head">
    <button type="button" class="still-rain__text-button" aria-label="返回正文" @click="emit('close')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9.5 3.3-4.7 4.7 4.7 4.7M5 8h8.3"/></svg>原文
    </button>
    <small>雨歇 <i></i> 留雨</small>
    <button type="button" class="still-rain__text-button" :disabled="!started" @click="lookCloser">{{near?'远看':'近看'}}</button>
   </header>
   <footer class="still-rain__dock">
    <div v-if="notes==='passage'" class="still-rain__panel" aria-label="当前朗读正文">
     <h3>{{state.chapterTitle}}</h3>
     <p><span class="still-rain__spoken">{{state.text.slice(0,spoken)}}</span>{{state.text.slice(spoken)}}</p>
    </div>
    <div v-if="notes==='settings'" class="still-rain__panel still-rain__settings" aria-label="听书设置">
     <label v-if="state.voices.length">音色 <select :value="state.voiceId??''" @change="emit('voice',($event.target as HTMLSelectElement).value)">
      <option v-for="voice in state.voices" :key="voice.id" :value="voice.id">{{voice.label}}</option>
     </select></label>
     <label v-if="state.rate!=null">语速 <select :value="state.rate" @change="emit('rate',Number(($event.target as HTMLSelectElement).value))">
      <option v-for="speed in [.75,1,1.15,1.35,1.55]" :key="speed" :value="speed">{{speed}} 倍</option>
     </select></label>
     <small v-if="state.rate!=null||state.voices.length">音色和语速从下一段生效。</small>
     <button v-if="started" type="button" :aria-pressed="!ambient" @click="freeze">{{ambient?'静止画面':'恢复微风'}}</button>
     <button v-if="started&&moved" type="button" @click="home">恢复原视角</button>
    </div>
    <p v-if="state.error" class="still-rain__error" role="status">{{state.error}}</p>
    <div class="still-rain__caption">
     <button type="button" :aria-expanded="notes==='passage'" aria-label="显示当前段落" @click="show('passage')">{{here}}</button>
     <span aria-live="polite">{{phaseLabel}}</span>
    </div>
    <div class="still-rain__navigation">
      <button type="button" :disabled="!state.canPrevious" aria-label="上一段" @click="emit('previous')">
       <svg viewBox="0 0 17 17" aria-hidden="true"><path d="M5 5v7m8-7-5 3.5 5 3.5"/></svg>
      </button>
      <button type="button" class="still-rain__play" :aria-label="toggleLabel" @click="emit('toggle')">
       <svg v-if="state.phase==='playing'" viewBox="0 0 17 17" aria-hidden="true"><path d="M6 4.5v8m5-8v8" stroke-width="1.6"/></svg>
       <svg v-else-if="state.phase==='loading'" viewBox="0 0 17 17" aria-hidden="true"><rect x="5.4" y="5.4" width="6.2" height="6.2" rx=".7"/></svg>
       <svg v-else viewBox="0 0 17 17" aria-hidden="true"><path d="M6 4.2v8.6l7-4.3z" fill="currentColor" stroke="none"/></svg>
      </button>
      <button type="button" :disabled="!state.canNext" aria-label="下一段" @click="emit('next')">
       <svg viewBox="0 0 17 17" aria-hidden="true"><path d="M12 5v7M4 5l5 3.5L4 12"/></svg>
      </button>
      <button type="button" :aria-expanded="notes==='settings'" aria-label="听书设置" @click="show('settings')">
       <svg viewBox="0 0 17 17" aria-hidden="true"><circle cx="4" cy="8.5" r=".55"/><circle cx="8.5" cy="8.5" r=".55"/><circle cx="13" cy="8.5" r=".55"/></svg>
      </button>
    </div>
   </footer>
  </div>
 </section>
</template>
<style scoped>
.still-rain{isolation:isolate;position:absolute;inset:0;overflow:hidden;box-sizing:border-box;background:#1b2220;color:#f4eee4;font:14px/1.65 system-ui,-apple-system,sans-serif}
.still-rain__view{position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none}
.still-rain__view:focus-visible{outline:2px solid #e6c7aa;outline-offset:-4px}
.still-rain__interface{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between;pointer-events:none;transition:opacity .45s ease}
.still-rain__interface--bare:not(:focus-within){opacity:0}
.still-rain__interface--bare:not(:focus-within) *{pointer-events:none}
.still-rain__head,.still-rain__dock{pointer-events:auto}
.still-rain__head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:calc(env(safe-area-inset-top) + 8px) max(12px,env(safe-area-inset-right)) 27px max(12px,env(safe-area-inset-left));background:linear-gradient(#141b18a8,transparent)}
.still-rain__head>button:last-child{justify-self:end}
.still-rain__head>button:first-child{justify-self:start}
.still-rain__head small{font:500 12px/1.2 serif;letter-spacing:.23em;display:flex;align-items:center;text-shadow:0 2px 5px #000}
.still-rain__head i{margin:0 9px 0 6px;width:3px;height:3px;border-radius:50%;background:#eaceb6}
.still-rain button,.still-rain select{font:inherit;color:inherit}
.still-rain button{cursor:pointer;background:none;border:0;min-width:44px;min-height:44px}
.still-rain button:disabled{opacity:.25;cursor:default}
.still-rain button:focus-visible,.still-rain select:focus-visible{outline:2px solid #edccad;outline-offset:2px;border-radius:6px}
.still-rain__text-button{display:flex;align-items:center;gap:4px;padding:0 8px;text-shadow:0 2px 6px #000}
.still-rain svg{display:block;width:17px;height:17px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.05}
.still-rain__dock{padding:38px max(16px,calc((100% - 431px)/2)) calc(16px + env(safe-area-inset-bottom));background:linear-gradient(transparent,#111714ca 57%,#0b100fdf)}
.still-rain__caption{display:flex;align-items:center;justify-content:space-between;margin:0 2px 1px;border-bottom:1px solid #f2e5d14f;color:#f8eee1;white-space:nowrap;font-size:12px;text-shadow:0 1px 4px #121612}
.still-rain__caption button{padding:0 2px}
.still-rain__caption span{color:#e1d5c6;opacity:.8}
.still-rain__navigation{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;align-items:center;text-align:center;padding:4px 0 0}
.still-rain__navigation button{justify-self:center;display:grid;place-items:center}
.still-rain__navigation .still-rain__play{border:1px solid #e8d6be81;border-radius:50%;background:#e2cfb418;color:#fff4e6}
.still-rain__error{font-size:13px;margin:0 2px;color:#eddbc7}
.still-rain__panel{max-height:35dvh;overflow:auto;box-sizing:border-box;padding:12px 16px;margin:0 0 7px;background:#18211cec;border:1px solid #f2e5d14d;border-radius:9px;overscroll-behavior:contain}
.still-rain__panel h3{font:600 16px/1.45 serif;margin:0 0 6px}
.still-rain__panel p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#fff5e8}
.still-rain__spoken{color:#b4ada0}
.still-rain__settings{display:flex;flex-wrap:wrap;align-items:center;gap:3px 13px}
.still-rain__settings label{display:flex;gap:8px;align-items:center;font-size:13px}
.still-rain__settings select{background:#202924;border:1px solid #f2e5d160;border-radius:4px;max-width:168px;height:40px;padding:0 3px}
.still-rain__settings small{flex-basis:100%;opacity:.82}
.still-rain__settings button{padding-inline:0;font-size:13px}
.still-rain__center{position:absolute;inset:45% 24px auto;text-align:center;color:#f5e6cf;pointer-events:none;letter-spacing:.12em;font-size:13px}
.still-rain__unavailable{pointer-events:auto;letter-spacing:normal}
.still-rain__retry{border-bottom:1px solid #e8d6be81!important}
@media(prefers-reduced-motion:reduce){.still-rain__interface{transition:none}}
</style>
