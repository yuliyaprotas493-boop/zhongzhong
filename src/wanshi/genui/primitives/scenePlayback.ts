// One frame source for all explicitly playing Scenes. No persistent state,
// model calls or world authority. The soft budget limits dispatch, not Vue paint.
export const SCENE_PLAYBACK_LIMIT = 32;
const MAX_PER_FRAME = 4, FRAME_BUDGET_MS = 4;
type Stop = () => void;
interface Player { target: Element | null; started: number; sample: (now:number)=>boolean; pause: Stop; allowReduced: boolean }
interface PlaybackHost {
  now:()=>number;
  request:(fn:FrameRequestCallback)=>number;
  cancel:(id:number)=>void;
  hidden:()=>boolean;
  reduced?:()=>boolean;
  visible?:(target:Element)=>boolean;
  listen:(fn:(forcePause?:boolean)=>void)=>Stop;
  observe:(fn:(target:Element,time:number)=>void)=>{add:(target:Element)=>void;remove:(target:Element)=>void;close:Stop};
}
export function createScenePlayback(host:PlaybackHost) {
  const players = new Map<symbol,Player>();
  const byTarget = new Map<Element,symbol>();
  let frame:number|undefined, unlisten:Stop|undefined, observer:ReturnType<PlaybackHost['observe']>|undefined;
  let generation=0, dispatching=false;
  const disposeIdle=()=>{
    if(players.size)return;
    generation++;
    if(frame!==undefined){host.cancel(frame);frame=undefined;}
    unlisten?.();unlisten=undefined;observer?.close();observer=undefined;
  };
  const remove=(id:symbol)=>{
    const p=players.get(id);if(!p)return;
    players.delete(id);
    if(p.target&&byTarget.get(p.target)===id){byTarget.delete(p.target);observer?.remove(p.target);}
    disposeIdle();
  };
  const pause=(id:symbol)=>{const p=players.get(id);if(!p)return;remove(id);try{p.pause();}catch{/* one faulty client cannot stop other players */}};
  const pauseAll=()=>{for(const id of [...players.keys()])pause(id);};
  const pausedByPreference=(player:Player)=>host.reduced?.()===true&&!player.allowReduced;
  const targetGone=(element:Element|null)=>!!element&&(!element.isConnected||host.visible?.(element)===false);
  const schedule=()=>{
    if(dispatching||frame!==undefined||!players.size)return;
    const epoch=generation;
    frame=host.request(now=>{if(epoch!==generation)return;frame=undefined;tick(now);});
  };
  const tick=(now:number)=>{
    dispatching=true;
    try{
      if(host.hidden()){pauseAll();return;}
      const start=host.now(), ids:symbol[]=[];
      for(const id of players.keys()){ids.push(id);if(ids.length===MAX_PER_FRAME)break;}
      for(const id of ids){
        const p=players.get(id);if(!p)continue;
        // Rotate before calling user code; cancellation/re-entry is safe.
        players.delete(id);players.set(id,p);
        try{if(pausedByPreference(p)||targetGone(p.target)||!p.sample(now))pause(id);}catch{pause(id);}
        if(host.now()-start>=FRAME_BUDGET_MS)break;
      }
    }finally{dispatching=false;schedule();}
  };
  return {
    start(target:Element|null,sample:Player['sample'],onPause:Stop,allowReduced=false):Stop|undefined {
      if(host.hidden()||(!allowReduced&&host.reduced?.()===true)||players.size>=SCENE_PLAYBACK_LIMIT||targetGone(target)||(target&&byTarget.has(target)))return;
      const id=Symbol('scene-playback');
      if(!players.size){
        const epoch=++generation;
        unlisten=host.listen(forcePause=>{if(epoch===generation&&(forcePause||host.hidden()))pauseAll();});
        observer=host.observe((el,time)=>{if(epoch!==generation)return;const key=byTarget.get(el);const p=key&&players.get(key);if(key&&p&&time>=p.started)pause(key);});
      }
      players.set(id,{target,started:host.now(),sample,pause:onPause,allowReduced});
      if(target){byTarget.set(target,id);observer?.add(target);}
      schedule();
      return ()=>remove(id);
    },
  };
}
/** A frame-rate-independent coordinate. Never integrate the number of RAFs. */
export function scenePlaybackTime(duration:number, from:number, start:number, now:number):number {
  return Math.min(duration, from + Math.max(0, now - start) / 1000);
}

const motionQuery='(prefers-reduced-motion: reduce)';
const getMotion=()=>typeof window!=='undefined'?window.matchMedia?.(motionQuery):undefined;
let observedMotion:MediaQueryList|undefined;
export const sceneMotionReduced=()=>(observedMotion??getMotion())?.matches===true;
function visiblePlayer(target:Element):boolean{
  const document=target.ownerDocument;
  if(!document)return true; // A non-DOM adapter may only expose isConnected.
  if(target.closest('[inert],[hidden],[aria-hidden="true"]'))return false;
  const view=document.defaultView;
  if(!view)return false;
  if(typeof target.checkVisibility==='function'){
    if(!target.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true,opacityProperty:true}))return false;
  }else if(!target.getClientRects().length||view.getComputedStyle(target).visibility!=='visible')return false;
  // The shared observer handles scroll ancestors. Only older environments need
  // to read the viewport box on the sampled active element.
  if(typeof IntersectionObserver==='function')return true;
  const r=target.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<view.innerWidth&&r.top<view.innerHeight;
}
const pool=createScenePlayback({
  now:()=>performance.now(),request:fn=>requestAnimationFrame(fn),cancel:id=>cancelAnimationFrame(id),
  hidden:()=>typeof document!=='undefined'&&document.hidden,
  reduced:sceneMotionReduced,visible:visiblePlayer,
  listen:fn=>{
    if(typeof document==='undefined')return ()=>{};
    const doc=document, view=doc.defaultView, media=observedMotion=getMotion();
    const changed=()=>fn(), leaving=()=>fn(true), preference=()=>{if(media?.matches)fn(true);};
    doc.addEventListener('visibilitychange',changed);
    view?.addEventListener('pagehide',leaving);
    media?.addEventListener?.('change',preference);
    return ()=>{
      doc.removeEventListener('visibilitychange',changed);
      view?.removeEventListener('pagehide',leaving);
      media?.removeEventListener?.('change',preference);
      if(observedMotion===media)observedMotion=undefined;
    };
  },
  observe:fn=>{
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const e of entries)if(!e.isIntersecting)fn(e.target,e.time);}):undefined;
    return {add:el=>observer?.observe(el),remove:el=>observer?.unobserve(el),close:()=>observer?.disconnect()};
  },
});
export const startScenePlayback=pool.start;
