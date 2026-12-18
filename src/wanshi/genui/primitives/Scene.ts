import { createRegionTool, regionSpec, regionLimit, preservesRegion } from './sceneRegion';
import { createSceneWipe, prepareSceneWipe, type SceneWipe } from './sceneWipe';
import { createSceneLens } from './sceneLens';
import {createSceneInk} from './sceneInk';
import { createSceneHandles,scenePoints } from './sceneHandles';
import { sceneSpots, sceneSpotLayer } from './sceneSpots';
import { rangeEvents } from './rangeGesture';
import { layoutRootAttributes } from '../art-policy/compositionLayout';
import { SceneIncremental } from './sceneIncremental';
import { solveSceneSteps, type SolveResult } from './sceneSolve';
import { prepareSceneRelations, searchSceneRelationSteps, type SceneSearchResult } from './sceneRelations';
import { computed, defineAsyncComponent, defineComponent, h, nextTick, onUnmounted, ref, watch, type PropType } from 'vue';
import { renderScene, nextSceneResourcePrefix } from './sceneView';
import './primitives.css';
import { SCENE_INPUTS, sceneMotionActive, sceneTime, type SceneParam } from './sceneMath';
import { prepareSceneObjects } from './sceneComposition';
import type { SceneBounds } from './sceneViewport';
import { scheduleSceneTask } from './sceneScheduler';
import { sceneMotionReduced, scenePlaybackTime, startScenePlayback } from './scenePlayback';
import { mesh3D, type Mesh3D } from '../schema/mesh3d';

const MeshOrbit = defineAsyncComponent({ loader:()=>import('./SceneMeshOrbit.vue'),
  errorComponent:defineComponent({setup:()=>()=>h('p',{role:'status'},'三维观察暂不可用。')}) });

type SceneNumbers = Readonly<Record<string,number>>;
export interface SceneSink { publish(frame:SceneNumbers | undefined):void; spotNote?(param:string,value:number):string|undefined }

function numericFrame(vars:SceneNumbers | undefined,clock:boolean):SceneNumbers | undefined {
  if(!vars)return;
  const values:Record<string,number>=Object.create(null);
  for(const key of Object.keys(vars)){
    // Legacy parameter names must not pretend to be a running clock.
    if(!clock&&(key==='scene_time'||key==='scene_progress'))continue;
    const n=vars[key];
    if(typeof n==='number'&&Number.isFinite(n)&&key!=='__proto__'&&key!=='prototype'&&key!=='constructor')values[key]=n;
  }
  return Object.freeze(values);
}
function sameFrame(a:SceneNumbers | undefined,b:SceneNumbers | undefined):boolean {
  if(!a||!b)return a===b;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&Object.is(a[k],b[k]));
}
const deliver=(sink:SceneSink, frame:SceneNumbers | undefined)=>{
  try{sink.publish(frame);}catch{/* a host observer cannot break the independently usable Scene */}
};

// G 造形/演形：参数滑杆与播放控制全本地（零模型调用、不改世界状态），默认不自动播放。
// 无 params/tracks 时与静态 Scene 完全一致；renderer 直渲路径走 shared.renderScene（t=0）。
export default defineComponent({
  name: 'GenuiScene',
  inheritAttrs: false,
  props: {
    label: { type: String, required: false, default: undefined },
    objects: { type: Array, required: true },
    mesh3d: { type:Object as PropType<Mesh3D>, default:undefined },
    meshOrbitLive: { type:Boolean, default:false },
    meshLinkedAmount: { type:Number, default:undefined }, // Render-time scoped numeric input only.
    framing: { type: String, required: false, default: undefined },
    presentation: { type: String, required: false, default: undefined },
    palette: { type: String, required: false, default: undefined },
    annotation: { type: String, required: false, default: undefined },
    legend: { type: Array, required: false, default: undefined },
    params: { type: Array, required: false, default: undefined },
    ink: { type: Boolean, default:false },
    lens: { type: Boolean, default:false },
    handles: { type: Array, required: false, default: undefined },
    spots: { type: Array, required: false, default: undefined },
    wipe: { type: String, default: undefined },
    wipeLive: { type: Boolean, default: false },
    brush: { type: String, default: undefined },
    brushLive: { type: Boolean, default: false },
    tracks: { type: Array, required: false, default: undefined },
    readouts: { type: Array, required: false, default: undefined },
    relations: { type: Array, required: false, default: undefined },
    // Renderer-only callback; JSON/model data cannot supply a publisher.
    sceneSink: { type:Object as PropType<SceneSink>, default:undefined },
    awaitingLinkedChoice: { type:Boolean, default:false },
    input1: { type: Number, required: false, default: undefined },
    input2: { type: Number, required: false, default: undefined },
    input3: { type: Number, required: false, default: undefined },
    input4: { type: Number, required: false, default: undefined },
    input5: { type: Number, required: false, default: undefined },
    input6: { type: Number, required: false, default: undefined },
    input7: { type: Number, required: false, default: undefined },
    input8: { type: Number, required: false, default: undefined },
  },
  setup(p, context) {
    const attrs = context?.attrs ?? {};
    const resourcePrefix=nextSceneResourcePrefix();
    const incremental = new SceneIncremental();
    const prepared = computed(() => prepareSceneRelations(p as Record<string,unknown>));
    const objects = computed(() => prepareSceneObjects(p.objects));
    const declared = computed(() => prepared.value.params);
    const motion = computed(() => prepared.value.motion);
    const external = computed(() => new Set(SCENE_INPUTS.filter(k => typeof p[k] === 'number' && Number.isFinite(p[k]))));
    const tracked = computed(() => new Set(motion.value.tracks.map(t => t.param)));
    const initialValues = () => Object.fromEntries(declared.value.map(x => [x.name, x.value]));
    const values = ref<Record<string, number>>(initialValues());
    const time = ref(0);
    const relationPlan = computed(() => prepared.value.plan);
    const search = ref<{ index: number; stamp: string; result: SceneSearchResult }>();
    const stamp = () => JSON.stringify([p.relations,p.params,p.tracks,p.readouts,values.value,time.value,...SCENE_INPUTS.map(k=>p[k])]);
    const comparison = ref<{index:number; stamp:string; result:SolveResult}>();
    const preview = ref<{before:Record<string,number>; stamp:string; changedInputs?: true}>();
    type RequestKind = 'seek'|'solve';
    const pending = ref<{kind:RequestKind; index:number; stamp:string}>();
    const failure = ref<{kind:RequestKind; index:number; stamp:string; text:string}>();
    let active: {cancel:()=>void}|undefined;
    let disposed=false;
    const cancelSearch = () => { const job=active; active=undefined; pending.value=undefined; job?.cancel(); };
    // A user edit starts a new local experiment, even if they later return
    // to the same numbers. Never resurrect an old result or undo operation.
    const invalidateComparison = () => { cancelSearch(); search.value=undefined; comparison.value=undefined; failure.value=undefined; };
    const invalidateSearch = () => { invalidateComparison(); preview.value=undefined; };
    const isPending=(kind:RequestKind,index:number)=>pending.value?.kind===kind&&pending.value.index===index;
    const failureText=(kind:RequestKind,index:number)=>failure.value?.kind===kind&&failure.value.index===index&&failure.value.stamp===stamp()?failure.value.text:'';
    // Only watch the expensive semantic stamp while work is outstanding.
    watch(()=>pending.value?stamp():undefined, next=>{if(pending.value&&next!==pending.value.stamp)cancelSearch();},{flush:'sync'});
    const startSearch=async <T>(kind:RequestKind,index:number,make:(snapshot:Record<string,unknown>,input:Record<string,number>,at:number)=>Generator<void,T,void>,publish:(result:T,key:string)=>void)=>{
      if(disposed)return;
      if(isPending(kind,index)){cancelSearch();return;}
      cancelSearch();stop();failure.value=undefined;
      search.value=undefined;comparison.value=undefined;
      const key=stamp(), snapshot:Record<string,unknown>={};
      for(const k of ['params','tracks','relations','readouts',...SCENE_INPUTS] as const){const v=p[k];snapshot[k]=Array.isArray(v)?v.slice():v;}
      const input={...values.value}, at=time.value;
      const task=scheduleSceneTask(()=>make(snapshot,input,at));
      active=task;pending.value={kind,index,stamp:key};
      const outcome=await task.result;
      if(active!==task)return;
      active=undefined;pending.value=undefined;
      if(disposed||key!==stamp())return;
      if(outcome.kind==='done')publish(outcome.value,key);
      else if(outcome.kind==='busy'||outcome.kind==='failed')failure.value={kind,index,stamp:key,text:outcome.kind==='busy'?'本地计算任务较多，请重试。':'本次计算未完成，请重试。'};
    };

    const displayNumber = (n:number|null) => n===null?'无法计算':String(n);
    const camera = ref<SceneBounds>();
    const playing = ref(false);
    const host = ref<HTMLElement|null>(null);
    let scheduled=false;
    let pendingSink:SceneSink|undefined, deliveredSink:SceneSink|undefined;
    let pendingNumbers:SceneNumbers|undefined, deliveredNumbers:SceneNumbers|undefined;
    const flushFrame=()=>{
      scheduled=false;
      const active=!disposed&&host.value&&pendingSink===p.sceneSink?pendingSink:undefined;
      const next=active?numericFrame(pendingNumbers,motion.value.clock):undefined;
      pendingNumbers=undefined;
      const changed=active!==deliveredSink;
      if(changed){
        const old=deliveredSink;
        deliveredSink=undefined;deliveredNumbers=undefined;
        if(old)deliver(old,undefined);
      }
      if(active&&!disposed&&host.value&&pendingSink===active&&p.sceneSink===active&&
         (changed||!sameFrame(deliveredNumbers,next))){
        deliveredSink=active;deliveredNumbers=next;
        deliver(active,next);
      }
    };
    const stopPublishing=()=>{
      const old=deliveredSink;
      deliveredSink=pendingSink=undefined;deliveredNumbers=pendingNumbers=undefined;
      if(old)deliver(old,undefined);
    };

    const playbackNotice = ref('');
    let releasePlayback: (()=>void)|undefined;
    const stop = () => { const release=releasePlayback;releasePlayback=undefined;release?.();playing.value=false;playbackNotice.value=''; };
    const toggle = () => {
      if(disposed)return;
      if (playing.value) { stop(); return; }
      pen?.close();
      const reduced=sceneMotionReduced(), paintInterval=reduced?100:32;
      invalidateSearch();
      const from = time.value >= motion.value.duration ? 0 : time.value;
      const start = performance.now();
      let lastPaint = start;
      const release=startScenePlayback(host.value, now=>{
        if(disposed||!playing.value)return false;
        const next = scenePlaybackTime(motion.value.duration, from, start, now);
        if (next >= motion.value.duration || now - lastPaint >= paintInterval) { time.value = next; lastPaint = now; }
        return next < motion.value.duration;
      },()=>{releasePlayback=undefined;playing.value=false;},reduced);
      if(!release){playbackNotice.value='暂时无法播放，请稍后重试。';return;}
      releasePlayback=release;playbackNotice.value='';time.value=from;playing.value=true;
    };
    const moveTime=(next:number)=>{
      if(disposed||!Number.isFinite(next))return;
      invalidateSearch();stop();time.value=sceneTime(motion.value,next);
    };
    const singleStep=(direction:-1|1)=>{
      const step=motion.value.step;
      if(step!==undefined)moveTime(Number((time.value+direction*step).toFixed(9)));
    };
    const stepKey=(e:KeyboardEvent)=>{
      if(motion.value.step===undefined||e.altKey||e.ctrlKey||e.metaKey)return;
      if(e.key==='ArrowLeft'||e.key==='ArrowDown'){e.preventDefault();singleStep(-1);}
      else if(e.key==='ArrowRight'||e.key==='ArrowUp'){e.preventDefault();singleStep(1);}
    };
    // The handle overlay and the range inputs share one set of parameters.
    // Track time and external inputN values are never direct write targets.
    const editable=computed(()=>declared.value.filter(
      x=>!tracked.value.has(x.name) && !external.value.has(x.name as typeof SCENE_INPUTS[number])));
    const points=computed(()=>scenePoints(p.handles,editable.value));
    const spotNote=ref<{name:string,value:number,text:string}>();
    let noteGeneration=0, noteTrigger:Element|undefined;
    function closeNote(restore=false){
      const from=noteTrigger;if(restore&&from?.isConnected)(from as HTMLElement).focus?.({preventScroll:true});
      noteGeneration++;spotNote.value=undefined;noteTrigger=undefined;
    }
    function maybeShowSpotNote(name:string,value:number,trigger?:Element){
      closeNote();
      const request=noteGeneration,sink=p.sceneSink,text=sink?.spotNote?.(name,value);
      if(!text||!trigger)return;
      // Scene and the subscribed leaves flush in separate Vue batches.
      void (async()=>{
        await nextTick();await nextTick();await nextTick();
        if(disposed||request!==noteGeneration||p.sceneSink!==sink||values.value[name]!==value||
           !trigger.isConnected||trigger.closest('[hidden],[inert]'))return;
        const scene=host.value,scope=scene?.parentElement,feed=scene?.closest('.feed');
        if(!scope||!feed)return;
        const originals=Array.from(scope.children).filter(node=>node.matches('.g-text')&&
          node.textContent?.trim()===text&&node.getClientRects().length&&!node.closest('[hidden],[inert]'));
        if(originals.length!==1)return;
        const field=originals[0]!.getBoundingClientRect(), viewing=feed.getBoundingClientRect();
        const parent=feed.closest('.tab-pane');
        const dock=parent?.querySelector('.composer-wrap')??parent?.querySelector('.composer');
        const bottom=Math.min(viewing.bottom,window.innerHeight,dock?.getBoundingClientRect().top??Infinity);
        const inside=field.top>=Math.max(0,viewing.top)&&field.bottom<=bottom;
        // No default positioning or focus changes. Put a visual echo beside the
        // figure only when the original reading position is outside view.
        if(inside)return;
        noteTrigger=trigger;spotNote.value={name,value,text};
      })();
    }
    watch(values,()=>{const old=spotNote.value;if(old&&values.value[old.name]!==old.value)closeNote();});
    watch(()=>p.sceneSink,()=>closeNote());
    const spots=computed(()=>Array.isArray(p.spots)&&p.spots.length
      ?sceneSpots(p.spots,editable.value,new Set(points.value.flatMap(({x,y})=>[x.name,y.name])))
      :[]);
    // Providers of computed descriptors need not cache object identities.
    // Revalidate against the fully declared writable shape, not its allocation.
    const sameParam=(a:SceneParam,b:SceneParam)=>a.name===b.name && a.min===b.min && a.max===b.max &&
      a.step===b.step && a.value===b.value && a.label===b.label;
    const wipe=computed(()=>p.wipe!==undefined?prepareSceneWipe(p,objects.value):undefined);
    const region=computed(()=>{
      if(typeof p.brush!=='string')return undefined;
      const used=new Set(points.value.flatMap(({x,y})=>[x.name,y.name]));
      for(const spot of spots.value)used.add(spot.param.name);
      if(p.wipe)used.add(p.wipe.split(',')[0]!.trim());
      return regionSpec(p.brush,p.params,editable.value,used);
    });
    let brush:ReturnType<typeof createRegionTool>|undefined;
    function makeBrush(){
      return createRegionTool(()=>region.value,()=>!disposed&&p.brushLive,
        ()=>values.value,
        next=>{invalidateSearch();values.value=next;},
        ()=>{stop();divider.release();handles.release();lens?.close();pen?.close();camera.value=undefined;});
    }
    let splitActive=false;
    const mayAdjust=(expected:SceneWipe)=>{
      const current=wipe.value;
      return !disposed && p.wipeLive && !brush?.active() && !lens?.active() && !pen?.active() &&
        !!current && expected.left===current.left && expected.right===current.right && sameParam(expected.param,current.param);
    };
    // The solver's optional local preview must obey the same controls as a direct gesture.
    // Reject the whole candidate instead of applying a subset and mislabelling its score.
    const canPreview=(next:Record<string,number>)=>{
      if(disposed || brush?.drawing())return false;
      const has=(key:string)=>Object.prototype.hasOwnProperty.call(next,key);
      const pair=wipe.value;
      if(pair && has(pair.param.name) && !mayAdjust(pair))return false;
      const keys=region.value;
      return !keys || !keys.some(has) || (p.brushLive && preservesRegion(keys,{...values.value,...next}));
    };
    const setLocalParam=(param:SceneParam,n:number)=>{
      if(wipe.value?.param.name===param.name && (!mayAdjust(wipe.value)||values.value[param.name]===n))return;
      if(disposed || !Number.isFinite(n) || !editable.value.some(active=>sameParam(active,param))) return;
      const limit=region.value&&regionLimit(region.value,param.name,values.value);
      if(limit){
        if(!p.brushLive || brush?.drawing())return;
        n=Math.min(limit.max,Math.max(limit.min,Math.round(n)));
        if(n===values.value[param.name])return;
      }
      invalidateSearch(); values.value = { ...values.value, [param.name]: Math.min(param.max, Math.max(param.min, n)) };
    };
    const divider=createSceneWipe(spec=>splitActive&&mayAdjust(spec),setLocalParam);
    watch(()=>p.wipe!==undefined?JSON.stringify([p.wipe,p.wipeLive,p.objects,p.spots,p.handles,p.params,p.tracks]):null,
      ()=>{invalidateSearch();divider.release();splitActive=false;},{flush:'sync'});
    const handles = createSceneHandles(()=>values.value,next=>{
      if (!disposed) { invalidateSearch(); stop(); values.value=next; }
    });
    watch(points,()=>handles.release(),{flush:'sync'});
    let lens:ReturnType<typeof createSceneLens>|undefined;
    const makeInk=()=>createSceneInk(()=>{brush?.close();stop(); divider.release(); handles.release();lens?.close();});
    let pen=p.ink?makeInk():undefined;
    const makeLens=()=>createSceneLens(()=>{brush?.close();stop(); divider.release(); handles.release();pen?.close();});
    if (p.lens) lens=makeLens();
    if (p.brush) brush=makeBrush();
    watch(()=>p.brush!==undefined?JSON.stringify([p.brush,p.brushLive,p.objects,p.params,p.tracks,p.spots,p.handles,p.wipe]):undefined,
      ()=>{invalidateSearch();brush?.close();brush?.dispose();brush=p.brush?makeBrush():undefined;},{flush:'sync'});
    watch(()=>p.lens,enabled=>{lens?.dispose();lens=enabled?makeLens():undefined;},{flush:'sync'});
    watch(()=>p.ink, enabled=>{pen?.dispose();pen=enabled?makeInk():undefined;},{flush:'sync'});
    // Changing view or a parameter preserves world-space annotations. A
    // replacement drawing or a reset cannot inherit another drawing's notes.
    watch(()=>p.ink||p.lens?JSON.stringify(p.objects):undefined,()=>{pen?.reset();lens?.close();},{flush:'sync'});
    watch(() => JSON.stringify([p.params, p.tracks]), () => { invalidateSearch(); stop(); time.value = 0; values.value = initialValues(); camera.value = undefined; pen?.reset(); lens?.close(); },{flush:'sync'});
    watch(() => JSON.stringify([p.relations,p.readouts]), invalidateSearch, {flush:'sync'});
    watch(() => JSON.stringify(SCENE_INPUTS.map(k=>p[k])), () => {
      // A neighboring edit changes feasibility, not the player's local working
      // coordinates. Retire the stale answer but keep this trial visibly reversible.
      invalidateComparison();
      const saved=preview.value;
      if(saved)preview.value={before:saved.before,stamp:stamp(),changedInputs:true};
    }, {flush:'sync'});
    onUnmounted(()=>{disposed=true;closeNote();brush?.dispose();divider.release();lens?.dispose();pen?.dispose();handles.release();cancelSearch();stop();stopPublishing();});
    const mesh = computed(()=>mesh3D(p.mesh3d)?p.mesh3d:undefined);
    return () => {
      if(mesh.value)return h('div',{...layoutRootAttributes(attrs),class:'g-scene-wrap'},[h(MeshOrbit,{mesh:mesh.value,label:p.label,live:p.meshOrbitLive,linkedAmount:p.meshLinkedAmount})]);
      const sink=p.sceneSink;
      const observer=sink&&typeof sink.publish==='function'?sink:undefined;
      let sampled:SceneNumbers|undefined;
      if(observer||deliveredSink||scheduled){
        // Stage undefined first so a throwing render clears this sink's stale
        // values. Publish only after the renderer has patched this Vue batch.
        pendingSink=observer;pendingNumbers=undefined;
        if(!scheduled){scheduled=true;void nextTick(flushFrame);}
      }
      const choices=spots.value;
      const splitView={spec:wipe.value,ready:false,...(p.wipeLive&&wipe.value?{draw:divider.draw}:{})};
      const picture=renderScene(p as Record<string, any>, { comparison:splitView, brush:region.value?brush:undefined, brushLive:p.brushLive, ink:pen, lens, grips: points.value.length ? bounds=>handles.draw(points.value,bounds) : undefined,
          spotNote: choices.length&&spotNote.value?h('div',{class:'g-scene-spot-peek'},[
            // The original paragraph is the only accessible reading. This
            // mirror must not echo the narration to a screen reader.
            h('p',{'aria-hidden':'true'},spotNote.value.text),
            h('button',{type:'button','aria-label':'收起图上说明',onClick:()=>closeNote(true)},[h('span',{'aria-hidden':'true'},'×')]),
          ]):undefined,
          ...(choices.length?{spots:(bounds,blocked)=>sceneSpotLayer(choices,bounds,values.value[choices[0]!.param.name]??choices[0]!.param.value,
            ()=>disposed||blocked(),(spot,trigger)=>{
              const match=spots.value.find(s=>s.value===spot.value && s.x===spot.x && s.y===spot.y &&
                s.label===spot.label && sameParam(s.param,spot.param));
              if(match){
                setLocalParam(match.param,match.value);
                if(values.value[match.param.name]===match.value)maybeShowSpotNote(match.param.name,match.value,trigger);
              }
            })}:{}), incremental, preparedRelations: prepared.value, preparedObjects: objects.value, resourcePrefix, params: values.value, time: time.value, camera: camera.value, onFit: b => { lens?.close(); camera.value = b; }, onResetCamera: () => { lens?.close(); camera.value = undefined; }, ...(observer?{observeFrame:(frame:SceneNumbers|undefined)=>{sampled=frame;}}:{}) });
      splitActive=splitView.ready;
      const controls: ReturnType<typeof h>[] = [];
      // A scene may be one of several in a reply. Keep the visual and
      // native-control names; tell assistive tech which work owns them.
      const caption = p.label?.trim() ? resourcePrefix+'-caption' : undefined;
      const rangeFill = (value:number,min:number,max:number) => ({'--range-fill': `${max > min ? Math.max(0,Math.min(100,100*(value-min)/(max-min))) : 0}%`});
      for (const param of editable.value) {
        const pair=splitView.spec?.param.name===param.name?splitView.spec:undefined;
        const edge=region.value&&regionLimit(region.value,param.name,values.value);
        const range=edge??param;
        const share=pair?Number((values.value[param.name]??param.value).toPrecision(14)):0;
        controls.push(h('label', { class: 'g-scene-param', 'data-layout': Array.from(param.label).reduce((n,c)=>n+(/[^\x00-\x7f]/.test(c)?2:1),0)>16?'wide':'compact' }, [
          h('span', param.label),
          h('input', {
            ...(pair?{disabled:!mayAdjust(pair)}:edge?{disabled:!p.brushLive}:{}),
            ...(pair&&splitActive?{'aria-valuetext':pair.left+' '+share+'%，'+pair.right+' '+Number((100-share).toPrecision(14))+'%'}:{}),
            type: 'range', min: range.min, max: range.max, step: param.step,
            value: values.value[param.name], 'aria-label': param.label, 'aria-describedby':caption, style:rangeFill(values.value[param.name] ?? param.value,range.min,range.max),
            ...rangeEvents((e: Event) => {
              const input=e.target as HTMLInputElement;
              if(input.isConnected!==false && !input.disabled && !input.closest?.('[inert]')) {
                setLocalParam(param,input.valueAsNumber);
                if(edge && input.valueAsNumber!==values.value[param.name])input.valueAsNumber=values.value[param.name]!;
              }
            }),
          }),
          h('output', pair&&splitActive?share+'%':String(values.value[param.name])),
        ]));
      }
      if (sceneMotionActive(motion.value)) {
        const step=motion.value.step;
        const decimals=(n:number)=>String(n).split('.')[1]?.length??0;
        const precision=step===undefined?1:Math.min(3,Math.max(1,decimals(step),decimals(motion.value.duration)));
        const timeLabel=time.value.toFixed(precision);
        const stepButton=(direction:-1|1)=>h('button',{
          type:'button',class:'g-scene-reset',
          title:(direction<0?'上一步':'下一步')+' · '+step+' 秒',
          'aria-label':direction<0?'上一步':'下一步', 'aria-describedby':caption,
          disabled:direction<0?time.value<=0:time.value>=motion.value.duration,
          onClick:()=>singleStep(direction),
        },[h('span',{'aria-hidden':'true'},direction<0?'←':'→')]);

        controls.push(h('div', { class: 'g-scene-motion' }, [
          h('button', { type: 'button', class: 'g-scene-play', 'aria-pressed': playing.value, 'aria-describedby':caption, onClick: toggle },
            playing.value ? '暂停' : '播放'),
          h('input', {
            type: 'range', min: 0, max: motion.value.duration, step: 'any', value: time.value,
            'aria-label': '时间', 'aria-describedby':caption, 'aria-valuetext': `${timeLabel} 秒 / ${motion.value.duration} 秒`, class: 'g-scene-scrub', style:rangeFill(time.value,0,motion.value.duration),
            ...(step!==undefined?{onKeydown:stepKey}:{}),
            ...rangeEvents((e:Event)=>moveTime((e.target as HTMLInputElement).valueAsNumber)),
          }),
          h('output', `${timeLabel}/${motion.value.duration}s`),
          h('button', { type: 'button', class: 'g-scene-reset', 'aria-describedby':caption, onClick: () => { brush?.close(); divider.release(); invalidateSearch(); stop(); time.value = 0; values.value = initialValues(); camera.value = undefined; pen?.reset(); lens?.close(); } }, '复原'),
          step!==undefined?h('div',{role:'group','aria-label':'时间步进',class:'g-scene-camera',style:{gridColumn:'1/-1',justifySelf:'end'}},[
            stepButton(-1),h('span',step+' 秒'),stepButton(1),
          ]):null,
          playbackNotice.value?h('span',{role:'status'},playbackNotice.value):null,
        ]));
        if (motion.value.cues.length) controls.push(h('select', {
          class: 'g-scene-cue-select', 'aria-label': '定位演示阶段', 'aria-describedby':caption,
          value: '',
          onChange: (e: Event) => { const target = e.target as HTMLSelectElement; const raw = target.value; target.value = ''; if (raw === '') return; const cue = motion.value.cues.find(c => String(c.time) === raw); if(cue)moveTime(cue.time); },
        }, [h('option', { value: '', disabled: true }, '定位演示阶段'), ...motion.value.cues.map(c => h('option', { value: String(c.time), key: c.time }, `${c.time}s · ${c.label}`))]));
      }
      if (declared.value.some(param => !external.value.has(param.name as typeof SCENE_INPUTS[number])) && !sceneMotionActive(motion.value)) controls.push(h('button', { type: 'button', class: 'g-scene-reset', onClick: () => { brush?.close(); divider.release(); invalidateSearch(); values.value = initialValues(); pen?.reset(); lens?.close(); } }, '复原'));
      if (relationPlan.value.seeks.length) controls.push(h('div', { class: 'g-scene-seeks' }, relationPlan.value.seeks.map((seek,index) => {
        const current = search.value?.index===index && search.value.stamp===stamp() ? search.value.result : undefined;
        const result = current?.kind==='found' ? `候选 ${current.value}（${current.matches}/${current.tested} 个采样点满足${current.uncertain ? `，${current.uncertain} 个未知` : ''}；未应用）` : current?.kind==='none' ? `检查 ${current.tested} 个采样点，未找到满足条件的值。` : current?.kind==='unknown' ? '部分条件无法判定，不能确认无解。' : current?.kind==='unsupported' ? '仅支持不超过128个采样点的可编辑局部参数。' : '';
        return h('div', {key:index}, [h('button', {type:'button',class:'g-scene-reset',onClick:()=>startSearch('seek',index,(snapshot,input,at)=>searchSceneRelationSteps(snapshot,input,at,seek,true),(value,key)=>{search.value={index,stamp:key,result:value};})},isPending('seek',index)?'取消计算':seek.label),isPending('seek',index)?h('p',{role:'status'},'正在计算…'):null,failureText('seek',index)?h('p',{role:'status'},failureText('seek',index)):null,result ? h('p',{role:'status'},result):null]);
      })));
      const trial=preview.value;
      if (relationPlan.value.solves.length) controls.push(h('div',{class:'g-scene-solves'},[
        ...(trial&&trial.stamp===stamp()?[h('div',{class:'g-scene-preview'},[
          h('span',{role:'status'},trial.changedInputs?'条件已变，仍在预演；未提交行动。':'正在预演候选参数；未提交行动。'),
          h('button',{type:'button',class:'g-scene-reset',onClick:()=>{if(disposed||preview.value!==trial||trial.stamp!==stamp())return;invalidateSearch();values.value={...trial.before};}},'撤销预演'),
        ])]:[]),
        ...relationPlan.value.solves.map((spec,index)=>{
          const current=comparison.value?.index===index&&comparison.value.stamp===stamp()?comparison.value.result:undefined;
          const title=current?.kind==='unsupported'?current.reason:current?`已检查 ${current.tested}/${current.total} 个组合 · ${current.matched} 个满足${current.uncertain?` · ${current.uncertain} 个无法判定`:''}${!current.complete?' · 预算耗尽，尚有未检查组合':''}`:'';
          return h('section',{key:index,class:'g-scene-solve'},[
            h('button',{type:'button',class:'g-scene-reset',onClick:()=>startSearch('solve',index,(snapshot,input,at)=>solveSceneSteps(snapshot,input,at,spec,true),(value,key)=>{comparison.value={index,stamp:key,result:value};})},isPending('solve',index)?'取消计算':spec.label),
            isPending('solve',index)?h('p',{role:'status'},'正在计算…'):null,
            failureText('solve',index)?h('p',{role:'status'},failureText('solve',index)):null,
            current?h('p',{role:'status'},title):null,
            current?.kind==='none'?h('p','在声明的离散参数范围内没有满足全部条件的组合。'):null,
            current?.kind==='unknown'?h('p','信息不完整，不能确认无解。'):null,
            current?.kind==='found'?h('div',{class:'g-scene-candidates'},[
              h('p',`${current.ranked?'已完整检查声明的参数网格':'以下仅为已验证候选，排序可能不完整'}；显示 ${current.candidates.length} 个。${spec.objective?'按声明的目标排序。':'按接近当前参数排序。'}`),
              ...current.candidates.map((candidate,i)=>h('div',{class:'g-scene-candidate',key:i},[
                h('div',{class:'g-scene-candidate-head'},[
                  h('span',Object.entries(candidate.values).map(([name,value])=>`${declared.value.find(x=>x.name===name)?.label??name} ${displayNumber(value)}`).join(' · ')),
                  h('button',{type:'button',class:'g-scene-reset',disabled:!canPreview(candidate.values),onClick:()=>{if(comparison.value?.result!==current||comparison.value.stamp!==stamp()||!canPreview(candidate.values))return;const before={...values.value};invalidateSearch();values.value={...before,...candidate.values};preview.value={before,stamp:stamp()};}},'预演'),
                ]),
                candidate.score!==null?h('p',`目标值 ${displayNumber(candidate.score)}（${spec.objective?.direction==='min'?'越小越好':'越大越好'}）`):null,
                candidate.metrics.length?h('dl',{class:'g-scene-comparison'},candidate.metrics.map((metric,j)=>h('div',[
                  h('dt',metric.label),h('dd',`${displayNumber(current.baseline[j]?.value??null)} → ${displayNumber(metric.value)}${metric.unit?' '+metric.unit:''}`),
                ]))):null,
              ])),
            ]):null,
          ]);
        }),
      ]));
      const view = h('div', { ...layoutRootAttributes(attrs), class: 'g-scene-wrap', ref:host,
        ...(spotNote.value?{onKeydown:(event:KeyboardEvent)=>{
          if(event.key==='Escape'&&!event.defaultPrevented&&
             (event.target as Element|undefined)?.closest?.('.g-scene-spot,.g-scene-spots,.g-scene-spot-peek')){
            event.preventDefault();closeNote(true);
          }
        }}:{}),
        ...(caption && controls.length ? {role:'group','aria-labelledby':caption} : {}) }, [
        picture,
        p.awaitingLinkedChoice ? h('p',{class:'g-scene-diagnostic',role:'status'},'部分图形要等相关选项确定后才会显示。') : null,
        ...controls,
      ]);
      if(observer)pendingNumbers=sampled;
      return view;
    };
  },
});
