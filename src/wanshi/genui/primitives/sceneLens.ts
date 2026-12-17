import { computed, h, nextTick, ref, type VNode } from 'vue';
import { sceneViewBox, type SceneBounds } from './sceneViewport';

// A camera, not another interpretation of scene data. Origin is a fraction
// of the authored box. Pure screen transforms never evaluate the artwork.
type View = {x:number; y:number; k:number};
type Contact = {x:number; y:number};
type Gesture = {width:number; height:number; left:number; top:number; start:Contact; span:number; origin:View};
const whole = ():View => ({x:0,y:0,k:1});
const limit = (v:number, max:number) => Math.max(0, Math.min(v,max));
function zoom(k:number) { return Math.max(1,Math.min(k,4)); }
function shift(v:View, k:number, from:Contact, to:Contact):View {
  const high = 1-1/k;
  return {k,x:limit(v.x + from.x/v.k - to.x/k,high),y:limit(v.y + from.y/v.k - to.y/k,high)};
}
function extent([x,y,r,b]:SceneBounds, v:View) {
  const w=r-x,h=b-y;
  return sceneViewBox([x+v.x*w,y+v.y*h,x+(v.x+1/v.k)*w,y+(v.y+1/v.k)*h]);
}

export function createSceneLens(enter:()=>void) {
  const armed=ref(false), factor=ref(1);
  // At 1× there is nothing to pan. Hand a one-finger vertical drag back
  // to native reading while still accepting two-finger zoom on the artwork.
  const atHome=computed(()=>factor.value<=1);
  let pose=whole(), base:SceneBounds|undefined, svg:SVGSVGElement|undefined, toggle:HTMLButtonElement|undefined;
  let frame:number|undefined, drag:Gesture|undefined, retired=false;
  let tap:(Contact & {time:number})|undefined;
  const contacts=new Map<number,Contact>();
  let candidate=false;
  const paint=()=>{
    frame=undefined;
    if(!svg||!base||retired)return;
    svg.setAttribute('viewBox',extent(base,pose));
    factor.value=pose.k;
  };
  function move(v:View,now=false){
    pose=v;
    if(now){
      if(frame!==undefined)cancelAnimationFrame(frame);
      paint();
    }else if(frame===undefined)frame=requestAnimationFrame(paint);
  }
  const stop=(e:Event)=>e.stopPropagation();
  const inside=()=>!retired && armed.value && !!svg?.isConnected && !svg.closest('[inert]');
  const release=(id:number)=>{
    try{if(svg?.hasPointerCapture(id))svg.releasePointerCapture(id);}catch{/* replaced while held */}
  };
  function clear(){
    if(drag){
      document.removeEventListener('visibilitychange',cancel);
      window.removeEventListener('blur',cancel);
      window.removeEventListener('pagehide',cancel);
    }
    drag=undefined;candidate=false;
    const ids=[...contacts.keys()];contacts.clear();ids.forEach(release);
  }
  function cancel(){clear();tap=undefined;if(frame!==undefined)move(pose,true);}
  function close(){cancel();armed.value=false;move(whole(),true);}
  function end(){
    close();
    void nextTick(()=>{if(!retired)toggle?.focus({preventScroll:true});});
  }
  function reset(){cancel();move(whole(),true);}
  function focus(e:MouseEvent){
    if(retired)return;
    toggle=e.currentTarget as HTMLButtonElement;
    if(armed.value){close();return;}
    if(!svg?.isConnected || svg.closest('[inert]'))return;
    enter();armed.value=true;
    move(shift(whole(),1.6,{x:.5,y:.5},{x:.5,y:.5}),true);
    if(e.detail===0)void nextTick(()=>{if(inside())svg?.focus({preventScroll:true});});
  }
  function keyboard(e:KeyboardEvent){
    if(!inside()||e.ctrlKey||e.altKey||e.metaKey)return;
    const {k,x,y}=pose,step=.18/k;
    switch(e.key) {
      case 'ArrowRight': case 'ArrowLeft': case 'ArrowUp': case 'ArrowDown': {
        const dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0;
        const dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;
        cancel();move({x:limit(x+dx,1-1/k),y:limit(y+dy,1-1/k),k},true);break;
      }
      case '+':case '=':nudge(1.25);break;
      case '-':nudge(.8);break;
      case 'Home':case '0':reset();break;
      case 'Escape':end();break;
      default:return;
    }
    e.preventDefault();stop(e);
  }
  function nudge(factor:number) {
    if(!inside())return;
    cancel();
    const center={x:.5,y:.5};move(shift(pose,zoom(pose.k*factor),center,center),true);
  }
  function middle(){
    const [a,b]=contacts.values();
    return b ? {x:(a!.x+b.x)/2,y:(a!.y+b.y)/2,span:Math.hypot(a!.x-b.x,a!.y-b.y)}
             : {x:a!.x,y:a!.y,span:0};
  }
  function restart(){
    if(!svg||!base||!contacts.size)return;
    // xMidYMid meet can leave paper on the sides of an unusually tall scene.
    // This read happens only when the set of fingers changes.
    const rect=svg.getBoundingClientRect(),w=base[2]-base[0],h=base[3]-base[1];
    const scale=Math.min(rect.width/w,rect.height/h);
    if(!(scale>0&&Number.isFinite(scale))){ cancel();return; }
    const width=w*scale,height=h*scale;
    const start=middle();
    drag={width,height,left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,start,span:start.span,origin:pose};
  }
  function down(e:PointerEvent){
    if(!inside()||e.currentTarget!==svg||e.button!==0||contacts.size>=2||contacts.has(e.pointerId))return;
    const x=e.clientX,y=e.clientY,b=svg!.getBoundingClientRect();
    if(!(x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom))return;
    try{svg!.setPointerCapture(e.pointerId);}catch{return;}
    stop(e);e.preventDefault();
    contacts.set(e.pointerId,{x,y});
    if(contacts.size===1){
      candidate=true;
      // Keep a keyboard focus ring. Touching a drawing must not synthesize
      // a keyboard focus outline or jump the document to the SVG.
      if (e.pointerType !== 'touch') svg!.focus({preventScroll:true});
      document.addEventListener('visibilitychange',cancel);
      window.addEventListener('blur',cancel);
      window.addEventListener('pagehide',cancel);
    }else{tap=undefined;candidate=false;}
    restart();
  }
  function track(e:PointerEvent){
    if(e.currentTarget!==svg||!contacts.has(e.pointerId)||!drag)return;
    if(!inside()){cancel();return;}
    const {clientX:x,clientY:y}=e;
    if(!Number.isFinite(x)||!Number.isFinite(y))return;
    stop(e);
    contacts.set(e.pointerId,{x,y});
    const m=middle(),{width,height,left,top,span,origin,start}=drag;
    if(candidate){
      if(Math.hypot(m.x-start.x,m.y-start.y)<4)return;
      candidate=false;tap=undefined;
    }
    const k=span>1?zoom(origin.k*m.span/span):origin.k;
    move(shift(origin,k,{x:(start.x-left)/width,y:(start.y-top)/height},{x:(m.x-left)/width,y:(m.y-top)/height}));
  }
  function up(e:PointerEvent) {
    if(e.currentTarget!==svg||!contacts.has(e.pointerId))return;
    if(e.type!=='pointerup'){cancel();return;}
    track(e);
    if(!drag)return;
    stop(e);
    contacts.delete(e.pointerId);release(e.pointerId);
    if(contacts.size){restart();return;}
    if(candidate){
      const {clientX:x,clientY:y,timeStamp:time}=e;
      if(tap && time>=tap.time && time-tap.time<=360 && Math.hypot(x-tap.x,y-tap.y)<22){reset();return;}
      tap={x,y,time};
    }
    clear();if(frame!==undefined)move(pose,true);
  }
  const attach=(node:unknown)=>{
    if(svg===node)return;
    if(svg)close();
    svg=node as SVGSVGElement|undefined;
  };
  function attributes(bounds:SceneBounds) {
    if(base&&drag&&bounds.some((v,i)=>v!==base![i]))cancel();
    base=bounds;
    if(!armed.value)return {ref:attach};
    return {ref:attach,tabindex:0,viewBox:extent(bounds,pose),role:'group',
      'aria-description':atHome.value?'单指滑动阅读，双指缩放。键盘用加减号，Esc 退出。':'单指平移，双指缩放，双击恢复全图。键盘用方向键、加减号、零；Esc 退出。',
      'data-near':'true',onKeydown:keyboard,onPointerdown:down,onPointermove:track,
      onPointerup:up,onPointercancel:up,onLostpointercapture:up,
      onTouchstart:stop,onTouchmove:stop,onTouchend:stop,onTouchcancel:stop,
      onContextmenu:(e:Event)=>{stop(e);e.preventDefault();}};
  }
  const Controls=()=>h('div',{class:'g-lens-controls g-ink-tools',role:'group','aria-label':'调整视野',
    onKeydown:(e:KeyboardEvent)=>{if(e.key==='Escape')keyboard(e);},
  },[
    h('small',{'aria-hidden':'true'},[h('span',{class:'g-lens-keys'},'拖动或用方向键'),h('span',{class:'g-lens-touch'},atHome.value?'捏合放大':'拖动或捏合')]),
    h('button',{type:'button','aria-label':'缩小',disabled:factor.value<=1,onClick:()=>nudge(.8)},'−'),
    h('output',{'aria-label':'缩放比例','aria-live':'off'},Math.round(factor.value*100)+'%'),
    h('button',{type:'button','aria-label':'放大',disabled:factor.value>=4,onClick:()=>nudge(1.25)},'+'),
    h('button',{type:'button','aria-label':'恢复全图',onClick:reset},'全图'),
  ]);
  return {
    attributes,active:()=>armed.value,atHome:()=>atHome.value,close,dispose:()=>{close();retired=true;svg=undefined;toggle=undefined;},
    tools:():VNode=>h('div',{class:'g-ink-tools g-lens-tools',key:'lens'},[
      h('button',{type:'button','aria-pressed':armed.value,onClick:focus,
        title:'拖动看细节，双指缩放，双击恢复全图',onKeydown:(e:KeyboardEvent)=>{if(e.key==='Escape')keyboard(e);}},[
        h('svg',{width:16,height:16,viewBox:'0 0 20 20','aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':1.6,'stroke-linecap':'round'},[
          h('circle',{cx:8,cy:8,r:5.75}),h('path',{d:'M12.5 12.5 18 18M8 5.5v5M5.5 8h5'}),
        ]),armed.value?'退出近看':'近看',
      ]),
    ]),
    controls:():VNode=>h(Controls,{key:'lens-controls'}),
  };
}
