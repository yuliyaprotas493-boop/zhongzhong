import { h, type VNodeChild } from 'vue';
import { SCENE_LIMITS } from '../schema/scene';
import { SCENE_CLOCK, SCENE_INPUTS, parseSceneMotion, parseSceneParams, type SceneParam } from './sceneMath';
import { scenePoints, sceneSnap } from './sceneHandles';
import { sceneSpots } from './sceneSpots';
import type { SceneObjectPlan } from './sceneComposition';

export interface SceneWipe { param:SceneParam; left:string; right:string }
const reserved = new Set<string>([...SCENE_INPUTS,...SCENE_CLOCK]);
const normalized = (s:string) => s.normalize('NFKC').trim().toLowerCase();
const label = (s:string) => Array.from(s).length<=SCENE_LIMITS.wipeLabelMax && /[\p{L}\p{N}\p{S}]/u.test(s) &&
  !/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(s);

// The split is a view of a unique local parameter, not a second state key.
// Validate the wire as well as the parsed parameter: it could have been
// clamped, or a second declaration with the same name skipped by the parser.
export function prepareSceneWipe(p:Record<string,any>,plan:SceneObjectPlan):SceneWipe|undefined {
  if(typeof p.wipe!=='string'||p.wipe.length>512||plan.invalid||plan.truncated||
     plan.root.length!==2||!plan.root.every(n=>n.kind==='group'&&n.children.length))return;
  const fields=p.wipe.split(',').map((s:string)=>s.trim());
  const [key,left,right]=fields;
  if(fields.length!==3||!key||!left||!right||reserved.has(key)||!label(left)||!label(right)||normalized(left)===normalized(right))return;
  const params=parseSceneParams(p.params);
  const blocked=new Set(parseSceneMotion(p.tracks,params).tracks.map(t=>t.param));
  const editable=params.filter(q=>!blocked.has(q.name)&&!(reserved.has(q.name)&&Number.isFinite(p[q.name])));
  const param=editable.find(q=>q.name===key);
  if(!param||param.min!==0||param.max!==100)return;
  const entries=(p.params as unknown[]).filter(s=>typeof s==='string'&&s.trim().startsWith(key+'='));
  if(entries.length!==1||Number(String(entries[0]).split('=')[1]?.split(':')[0])!==param.value)return;
  if(sceneSnap(param,100)!==100 || sceneSnap(param,param.value)!==param.value)return;
  const drag=new Set(scenePoints(p.handles,editable).flatMap(q=>[q.x.name,q.y.name]));
  if(drag.has(key)||sceneSpots(p.spots,editable,drag).some(s=>s.param.name===key))return;
  return {param,left,right};
}

type Drag = {
  id:number; target:SVGRectElement; spec:SceneWipe; x:number; y:number; from:number;
  inverse:DOMMatrix; offset:number; horizontal:boolean; next?:number; frame?:number
};
export function createSceneWipe(active:(spec:SceneWipe)=>boolean,write:(param:SceneParam,n:number)=>void) {
  let drag:Drag|undefined;
  const release=()=>{
    const d=drag;
    if(!d)return;
    drag=undefined;
    if(d.frame!==undefined)cancelAnimationFrame(d.frame);
    try {d.target.releasePointerCapture?.(d.id);} catch { /* browser already cancelled */ }
    d.target.ownerDocument?.defaultView?.removeEventListener('blur',release);
  };
  const ready=(d:Drag)=>drag===d && d.target.isConnected!==false &&
    !d.target.closest?.('[inert]') && active(d.spec);
  const current=(e:PointerEvent)=>drag&&drag.target===e.currentTarget&&drag.id===e.pointerId?drag:undefined;
  const cancel=(e:PointerEvent)=>{if(current(e))release();};
  const flush=(d:Drag)=>{
    if(!ready(d)){if(drag===d)release();return;}
    if(d.next!==undefined){const n=d.next;d.next=undefined;write(d.spec.param,n);}
  };
  const motion=(e:PointerEvent,finish:boolean)=>{
    const d=current(e);
    if(!d)return;
    if(!ready(d)){release();return;}
    const dx=e.clientX-d.x,dy=e.clientY-d.y;
    if(!d.horizontal){
      if(Math.max(Math.abs(dx),Math.abs(dy))<5){if(finish)release();return;}
      // Retain native reading scroll, including diagonal vertical gestures.
      if(Math.abs(dx)<=Math.abs(dy)){release();return;}
      d.horizontal=true;
    }
    if(e.cancelable)e.preventDefault();
    // At the edges the visible knob is drawn just inside the viewport.
    // Preserve the initial grab offset for a short move, then let the
    // seam follow the finger, so both ends remain physically reachable.
    const delta=d.inverse.a*dx+d.inverse.c*dy;
    const x=d.from+delta+d.offset*Math.min(1,Math.abs(delta)/8);
    const physical=d.from+d.offset+delta;
    const n=sceneSnap(d.spec.param,physical<=0?0:physical>=100?100:x);
    if(n!==undefined)d.next=n;
    if(finish){flush(d);release();}
    else if(d.frame===undefined){
      if(typeof requestAnimationFrame!=='function'){flush(d);return;}
      d.frame=requestAnimationFrame(()=>{d.frame=undefined;flush(d);});
    }
  };
  const draw=(spec:SceneWipe,share:number):VNodeChild=>{
    const down=(e:PointerEvent)=>{
      if(drag||e.button!==0||e.isPrimary===false||!active(spec))return;
      const target=e.currentTarget as SVGRectElement;
      if(!target||target.isConnected===false||target.closest?.('[inert]'))return;
      let m:DOMMatrix|undefined;
      try{m=target.getScreenCTM()?.inverse();}catch{return;}
      if(!m||![m.a,m.b,m.c,m.d,m.e,m.f].every(Number.isFinite))return;
      const x=m.a*e.clientX+m.c*e.clientY+m.e,y=m.b*e.clientX+m.d*e.clientY+m.f;
      if(x<0||x>100||y<0||y>80||Math.abs(x-share)>7.01)return;
      try{target.setPointerCapture?.(e.pointerId);}catch{return;}
      drag={id:e.pointerId,target,spec,x:e.clientX,y:e.clientY,inverse:m,from:share,offset:x-share,horizontal:false};
      target.ownerDocument?.defaultView?.addEventListener('blur',release);
    };
    const cx=Math.min(96,Math.max(4,share));
    return h('g',{class:'g-scene-wipe-marker','aria-hidden':'true','data-share':share},[
      h('path',{d:'M'+share+' 0V80',stroke:'rgba(12,14,15,.50)','vector-effect':'non-scaling-stroke','stroke-width':3}),
      h('path',{d:'M'+share+' 0V80',stroke:'#fff','vector-effect':'non-scaling-stroke','stroke-width':1.5}),
      h('g',{transform:'translate('+cx+' 40)','pointer-events':'none'},[
        h('circle',{r:3.75,fill:'#fff',stroke:'rgba(12,14,15,.32)','vector-effect':'non-scaling-stroke','stroke-width':1}),
        h('path',{d:'M-1 -1.25 -2.2 0 -1 1.25 M1 -1.25 2.2 0 1 1.25',stroke:'#252629',fill:'none','stroke-linecap':'round','stroke-linejoin':'round','stroke-width':.5})
      ]),
      h('rect',{class:'g-scene-wipe-grip',x:Math.max(0,share-7),width:Math.min(100,share+7)-Math.max(0,share-7),y:0,height:80,fill:'transparent',
        style:{cursor:'ew-resize',touchAction:'pan-y pinch-zoom',userSelect:'none'},
        onPointerdown:down,onPointermove:(e:PointerEvent)=>motion(e,false),onPointerup:(e:PointerEvent)=>motion(e,true),
        onPointercancel:cancel,onLostpointercapture:cancel,
        onVnodeBeforeUnmount:(v:{el?:unknown})=>{if(drag?.target===v.el)release();}
      })
    ]);
  };
  return {draw,release};
}
