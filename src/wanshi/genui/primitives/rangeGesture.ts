// Chromium changes a range as soon as a finger touches the track, before
// deciding whether that touch was a vertical reading gesture. Keep native
// track math, thumb, keyboard and focus; hold only the ambiguous first input.
// Key by DOM node so a Vue patch at the end of a stream cannot reset a drag.
type Gesture = {id:number; x:number; y:number; initial:string; pending?:string; axis?:'x'|'y'};
const active = new WeakMap<HTMLInputElement,Gesture>();
function down(e:PointerEvent) {
 const el = e.currentTarget as HTMLInputElement;
 if (e.pointerType !== 'touch' || el.disabled || !e.isPrimary) return;
 active.set(el,{id:e.pointerId,x:e.clientX,y:e.clientY,initial:el.value});
}
function move(e:PointerEvent) {
 const el=e.currentTarget as HTMLInputElement, g=active.get(el);
 if (!g || g.id!==e.pointerId || g.axis) return;
 const x=Math.abs(e.clientX-g.x), y=Math.abs(e.clientY-g.y);
 if (Math.max(x,y)>=6) g.axis = x>1.15*y ? 'x' : 'y';
}
function cancel(e:PointerEvent) {
 const el=e.currentTarget as HTMLInputElement;
 if (active.get(el)?.id===e.pointerId) active.delete(el);
}
export function rangeEvents(accept:(e:Event)=>void) {
 return {
  onPointerdown:down, onPointermove:move, onPointercancel:cancel, onLostpointercapture:cancel,
  onPointerup(e:PointerEvent) {
   const el=e.currentTarget as HTMLInputElement, g=active.get(el);
   if (!g || g.id!==e.pointerId) return;
   move(e);
   active.delete(el);
   if (el.disabled || g.axis==='y' || g.pending===undefined) return;
   el.value=g.pending;
   if (el.value!==g.initial) accept(e);
  },
  onInput(e:Event) {
   const el=e.target as HTMLInputElement, g=active.get(el);
   if (g && g.axis!=='x') {
    g.pending=el.value;
    el.value=g.initial;
    return;
   }
   if (g) g.pending=undefined;
   accept(e);
  }
 };
}
