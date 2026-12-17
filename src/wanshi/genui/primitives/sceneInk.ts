import {h, ref, shallowRef, type VNode} from 'vue';
import type {SceneBounds} from './sceneViewport';

// Ephemeral pencil over an existing coordinate space. Never a scene variable,
// a tool payload, a durable message, a submitted field, or a source of markup.
const STROKES=40, SAMPLES=4096, PER_STROKE=1024;
type Point = readonly [number,number];
type Mark = { id:number; d:string; count:number };
type Drag = { id:number; node:SVGRectElement; inverse:DOMMatrix; bounds:SceneBounds; limit:number; points:Point[]; lastClient:Point };
const fmt=(n:number)=>String(+n.toFixed(4));
function curve(points:readonly Point[]):string{
  const first=points[0]!;
  let d='M'+fmt(first[0])+' '+fmt(first[1]);
  // One-point strokes are intentional dots; their round cap is scale-independent.
  if(points.length===1)return d+'l0 0';
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i]!, q=points[i+1]!;
    d+='Q'+fmt(x)+' '+fmt(y)+' '+fmt((x+q[0])/2)+' '+fmt((y+q[1])/2);
  }
  const last=points[points.length-1]!;
  return d+'L'+fmt(last[0])+' '+fmt(last[1]);
}
function mark(d:string,key:number){
  const path={d,fill:'none','vector-effect':'non-scaling-stroke','stroke-linecap':'round','stroke-linejoin':'round'};
  return h('g',{key,class:'g-ink-stroke'},[
    h('path',{...path,stroke:'var(--paper,white)','stroke-width':4.6,opacity:.7}),
    h('path',{...path,stroke:'currentColor','stroke-width':2.35}),
  ]);
}
export function createSceneInk(pause:()=>void){
  // Only these two descendant components subscribe. Drawing never invalidates
  // scene geometry or its clock, even while a panel streams into the document.
  const armed=ref(false), marks=shallowRef<readonly Mark[]>([]), draft=ref(''), notice=ref('');
  let history:readonly Mark[]|undefined, drag:Drag|undefined, ticket:number|undefined;
  let serial=0, retired=false;
  const room=()=>SAMPLES-marks.value.reduce((n,m)=>n+m.count,0);
  const cancel=()=>{
    if(ticket!==undefined){cancelAnimationFrame(ticket);ticket=undefined;}
    const prev=drag;drag=undefined;draft.value='';
    if(!prev)return;
    document.removeEventListener('visibilitychange',cancel);
    window.removeEventListener('blur',cancel);
    window.removeEventListener('pagehide',cancel);
    try{if(prev.node.hasPointerCapture(prev.id))prev.node.releasePointerCapture(prev.id);}catch{/* detached target */}
  };
  function close(){cancel();armed.value=false;notice.value='';}
  function reset(){close();history=undefined;marks.value=[];}
  function capture(e:PointerEvent, final=false){
    const s=drag;if(!s||s.id!==e.pointerId||s.points.length>=s.limit)return;
    const dx=e.clientX-s.lastClient[0],dy=e.clientY-s.lastClient[1];
    if(s.points.length && dx*dx+dy*dy<(final ? .04:1.44))return;
    const [x0,y0,x1,y1]=s.bounds;
    const m=s.inverse;
    const x=m.a*e.clientX+m.c*e.clientY+m.e,y=m.b*e.clientX+m.d*e.clientY+m.f;
    if(!Number.isFinite(x)||!Number.isFinite(y))return;
    const p:Point=[Math.max(x0,Math.min(x1,x)),Math.max(y0,Math.min(y1,y))];
    s.lastClient=[e.clientX,e.clientY];
    const prev=s.points[s.points.length-1];
    if(!prev||prev[0]!==p[0]||prev[1]!==p[1])s.points.push(p);
  }
  function begin(e:PointerEvent, bounds:SceneBounds){
    if(retired||!armed.value||e.button!==0)return;
    if(!e.isPrimary||drag)return;
    const node=e.currentTarget as SVGRectElement;
    if(!node.isConnected||node.closest('[inert]'))return;
    let inverse:DOMMatrix;
    try{
      const screen=node.getScreenCTM();if(!screen)return;
      inverse=screen.inverse();
    }catch{return;}
    // A touch browser may promote a nearby tap in the caption to the closest
    // active control. Only the original unadjusted point starts a stroke.
    const {a,b,c,d,e:tx,f:ty}=inverse;
    const x=a*e.clientX+c*e.clientY+tx,y=b*e.clientX+d*e.clientY+ty;
    if(!(x>=bounds[0]&&x<=bounds[2]&&y>=bounds[1]&&y<=bounds[3]))return;
    e.stopPropagation();e.preventDefault();
    const remaining=room();
    if(!remaining||marks.value.length>=STROKES){notice.value='已满，请撤回或清空';return;}
    try{node.setPointerCapture(e.pointerId);}catch{return;}
    pause();notice.value='';
    drag={id:e.pointerId,node,inverse,bounds,limit:Math.min(remaining,PER_STROKE),points:[],lastClient:[0,0]};
    document.addEventListener('visibilitychange',cancel);
    window.addEventListener('blur',cancel);
    window.addEventListener('pagehide',cancel);
    capture(e);if(!drag.points.length){cancel();return;}
    draft.value=curve(drag.points);
  }
  function move(e:PointerEvent){
    const s=drag;if(!s||s.id!==e.pointerId||s.node!==e.currentTarget)return;
    e.stopPropagation();
    if(!s.node.isConnected||s.node.closest('[inert]')){cancel();return;}
    // Track the last sample even when coalesced coordinates are unavailable.
    const batch=e.getCoalescedEvents?.()??[];
    for(let i=0;i<batch.length;i+=Math.max(1,Math.ceil(batch.length/12)))capture(batch[i]!);
    capture(e);
    if(ticket===undefined)ticket=requestAnimationFrame(()=>{
      ticket=undefined;
      if(drag===s)draft.value=curve(s.points);
    });
  }
  function finish(e:PointerEvent){
    const s=drag;if(!s||s.id!==e.pointerId||s.node!==e.currentTarget)return;
    e.stopPropagation();
    if(e.type==='pointerup'&&s.node.isConnected&&!s.node.closest('[inert]')){
      capture(e,true);
      marks.value=[...marks.value,{id:++serial,d:curve(s.points),count:s.points.length}];
      history=undefined;
      if(s.points.length===s.limit)notice.value=room()?'请抬笔另画':'已满，请撤回或清空';
    }
    cancel();
  }
  const quiet=(e:Event)=>e.stopPropagation();
  const block=(e:Event)=>{e.preventDefault();e.stopPropagation();};
  // Isolate the wet line, so moving the pen doesn't recreate prior SVG paths.
  const Strokes=()=>h('g',marks.value.map(s=>mark(s.d,s.id)));
  const Trace=()=>draft.value?mark(draft.value,-1):null;
  const Layer=({bounds:[x,y,right,bottom]}:{bounds:SceneBounds})=>h('g',{
    class:'g-scene-ink','aria-hidden':'true',style:{pointerEvents:'none'},
  },[
    h(Strokes),h(Trace),
    armed.value?h('rect',{class:'g-ink-target',onVnodeBeforeUnmount:cancel,x,y,width:right-x,height:bottom-y,fill:'transparent',
      style:{touchAction:'none',cursor:'crosshair',pointerEvents:'all',userSelect:'none'},
      onPointerdown:(e:PointerEvent)=>begin(e,[x,y,right,bottom]),onPointermove:move,
      onPointerup:finish,onLostpointercapture:finish,onPointercancel:finish,
      onTouchstart:quiet,onTouchend:quiet,onContextmenu:block,
    }):null,
  ]);
  const Tools=()=>h('div',{class:'g-ink-tools',role:'group','aria-label':'临时标注',
    onKeydown:(e:KeyboardEvent)=>{if(e.key==='Escape'&&armed.value){e.stopPropagation();close();}},
  },[
    h('button',{type:'button','aria-pressed':armed.value,'aria-label':'标注',title:'临时标注，不写入存档',
      onClick:()=>{if(retired)return;if(armed.value)close();else{pause();armed.value=true;}},
    },[
      h('svg',{width:16,height:16,viewBox:'0 0 20 20','aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':1.5,'stroke-linejoin':'round'},[
        h('path',{d:'M3 16.8l1.2-4.3L14 2.8a1.8 1.8 0 012.6 0l.6.7a1.8 1.8 0 010 2.5l-9.8 9.7L3 16.8ZM12.5 4.4l3.1 3.2'}),
      ]),
      armed.value?'收笔':'标注',
    ]),
    armed.value?h('span',{role:'status'},notice.value||'不保存'):null,
    armed.value?h('button',{type:'button',disabled:!marks.value.length&&!history,onClick:()=>{
      cancel();notice.value='';marks.value=history??marks.value.slice(0,-1);history=undefined;
    }},'撤回'):null,
    armed.value?h('button',{type:'button',disabled:!marks.value.length,onClick:()=>{
      cancel();notice.value='';history=marks.value;marks.value=[];
    }},'清空'):null,
  ]);
  return {
    layer:(bounds:SceneBounds):VNode=>h(Layer,{key:'scene-ink',onVnodeBeforeUnmount:close,bounds}),
    tools:():VNode=>h(Tools,{key:'scene-ink-tools'}),
    active:()=>armed.value,close,reset,dispose:()=>{retired=true;reset();},
  };
}
