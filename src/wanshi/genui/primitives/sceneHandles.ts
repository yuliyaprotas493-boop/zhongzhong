import {h} from 'vue';
import {SCENE_LIMITS} from '../schema/scene';
import type {SceneParam} from './sceneMath';
import type {SceneBounds} from './sceneViewport';

type Point = { x:SceneParam; y:SceneParam; label:string };
type Pair = [number,number];
type Values = Record<string,number>;

// A handle is only another way to edit two declared, independent sliders.
// No guessed inverse expression, screen-to-state path or host action.
export function scenePoints(raw:unknown, editable:SceneParam[]):Point[] {
  if (!Array.isArray(raw)) return [];
  const free = new Map(editable.map(p=>[p.name,p]));
  const points:Point[]=[];
  for (const row of raw.slice(0, SCENE_LIMITS.handles)) {
    if (typeof row!=='string') continue;
    const fields=row.split('|').map(s=>s.trim());
    const [u,v,label]=fields;
    if (fields.length!==3 || !u || !v || u===v || !label) continue;
    const x=free.get(u), y=free.get(v);
    if (!x || !y || x.min>=x.max || y.min>=y.max) continue;
    points.push({x,y,label:label.slice(0,72)});
    free.delete(u); free.delete(v);
  }
  return points;
}

// Snap from min, not zero; dragging and the native range must agree even
// for fractional steps and an upper bound not on the step grid.
export function sceneSnap(p:SceneParam, next:number) {
  const n=Math.min(p.max,Math.max(p.min,next));
  const count=Math.floor((p.max-p.min)/p.step + 1e-10);
  const rung=Math.min(count,Math.round((n-p.min)/p.step+1e-10));
  const candidate=p.min+rung*p.step;
  if (!Number.isSafeInteger(rung) || !Number.isFinite(candidate)) return;
  return Math.min(p.max,Math.max(p.min,Number(candidate.toPrecision(14))));
}

type Grab = {
  point:Point; target:SVGGElement; pointer:number; touch:boolean;
  pos:Pair; start:Pair; inverse:DOMMatrix; next?:Pair;
  frame?:number; moved?:boolean;
};

// One gesture per scene, at most one geometry update per frame, no global
// pointer listener. Pan the page everywhere except an actual drag handle.
export function createSceneHandles(get:()=>Values, set:(values:Values)=>void) {
  let drag: Grab|undefined;
  const read=({x,y}:Point):Pair=>[get()[x.name]??x.value, get()[y.name]??y.value];
  const write=({x,y}:Point, [a,b]:Pair) => {
    if (!Number.isFinite(a)||!Number.isFinite(b)) return;
    const before=get();
    if (before[x.name]===a && before[y.name]===b) return;
    set({...before,[x.name]:a,[y.name]:b});
  };
  const release=(undo=false) => {
    const g=drag; drag=undefined;
    if (!g) return;
    if (g.frame!=null) cancelAnimationFrame(g.frame);
    if (g.target.hasPointerCapture(g.pointer)) g.target.releasePointerCapture(g.pointer);
    if (undo) write(g.point,g.start);
  };
  const flush=() => {
    const g=drag;
    if (!g) return;
    g.frame=undefined;
    if (!g.target.isConnected || g.target.closest('[inert]')) { release(); return; }
    if (!g.next) return;
    const [a,b]=g.next; g.next=undefined;
    const dx=a-g.pos[0], dy=b-g.pos[1], m=g.inverse;
    const x=sceneSnap(g.point.x,g.start[0]+m.a*dx+m.c*dy);
    const y=sceneSnap(g.point.y,g.start[1]+m.b*dx+m.d*dy);
    if (x!=null && y!=null) write(g.point,[x,y]);
  };
  const down=(point:Point,e:PointerEvent) => {
    if (drag || !e.isPrimary || e.button!==0) return;
    const target=e.currentTarget as SVGGElement;
    const inverse=target.ownerSVGElement?.getScreenCTM()?.inverse();
    if (!inverse || !Number.isFinite(inverse.a)) return;
    target.setPointerCapture(e.pointerId);
    drag={point,target,pointer:e.pointerId,touch:e.pointerType==='touch', pos:[e.clientX,e.clientY],start:read(point),inverse};
    target.focus({preventScroll:true});
    e.preventDefault();
  };
  // A captured SVG pointer may still be cancelled by native page scrolling.
  // Only this accepted one-finger handle touch claims both movement axes.
  const touchStart=(e:TouchEvent) => {
    if (drag?.touch && drag.target===e.currentTarget && e.touches.length===1 && e.cancelable) e.preventDefault();
  };
  const move=(e:PointerEvent) => {
    if (!drag || e.pointerId!==drag.pointer) return;
    drag.moved=true;drag.next=[e.clientX,e.clientY];
    drag.frame??=requestAnimationFrame(flush);
  };
  const up=(e:PointerEvent) => {
    if (!drag || e.pointerId!==drag.pointer) return;
    if (drag.frame!=null) cancelAnimationFrame(drag.frame);
    if (drag.moved || e.clientX!==drag.pos[0] || e.clientY!==drag.pos[1]) {
      drag.next=[e.clientX,e.clientY]; flush();
    }
    release();
  };
  const cancel=(e:PointerEvent)=>{if (e.pointerId===drag?.pointer) release(true);};
  const key=(point:Point,e:KeyboardEvent) => {
    if (e.key==='Escape' && drag) { release(true);e.preventDefault();return; }
    if (drag || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();e.stopPropagation();
    const pos=read(point), i=e.key==='ArrowLeft'||e.key==='ArrowRight'?0:1;
    const dir=e.key==='ArrowRight'||e.key==='ArrowDown'?1:-1, param=i===0?point.x:point.y;
    const n=sceneSnap(param,pos[i]+dir*param.step*(e.shiftKey?10:1));
    if (n!=null){pos[i]=n;write(point,pos);}
  };
  const draw=(points:Point[],view:SceneBounds) => {
    const scale=(view[2]-view[0])/SCENE_LIMITS.canvasWidth;
    return points.map(point=>{
      const [x,y]=read(point);
      const label=point.label+'，'+point.x.label+' '+x+'，'+point.y.label+' '+y;
      return h('g',{
        key:'drag:'+point.x.name+':'+point.y.name,class:'g-scene-grip',tabindex:0,role:'group',
        transform:'translate('+x+' '+y+') scale('+scale+')',
        'aria-label':label+'。可拖动或按方向键移动。',
        onPointerdown:(e:PointerEvent)=>down(point,e),onPointermove:move,onPointerup:up,
        onTouchstart:touchStart,onPointercancel:cancel,onLostpointercapture:cancel,onKeydown:(e:KeyboardEvent)=>key(point,e),
      },[
        h('title',label),h('circle',{r:6,fill:'transparent'}),
        h('circle',{r:3.9,class:'g-scene-grip-halo'}),
        h('circle',{r:2.2,class:'g-scene-grip-core'}),
        h('circle',{r:0.85,fill:'currentColor'}),
      ]);
    });
  };
  return {draw,release};
}
