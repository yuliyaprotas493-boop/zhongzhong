/** Native, finite page rail. No pointer interception, no timers for animation. */
export function pageIndex(value: number, count: number): number {
  return Math.max(0, Math.min(Math.max(0, count - 1), Number.isFinite(value) ? Math.round(value) : 0));
}
export function pageRatio(ratios: readonly (number | undefined)[]): number {
  const known = ratios.filter((r): r is number => typeof r === 'number' && Number.isFinite(r) && r > 0).sort((a,b)=>a-b);
  const median=known.length ? known[Math.floor(known.length/2)]! : 1.25;
  // Mixed orientations share a slightly wider stage; full portraits remain available in original view.
  const mixed=known.some(r=>r<=.85)&&known.some(r=>r>=1.45);
  return Math.min(1.85, Math.max(mixed?1.25:.75,median));
}
// Non-media children may contain fields and local component state. They must not
// be unmounted merely because a user navigates to a distant page.
export function mountPage(media:boolean, current:number, page:number):boolean {
  return !media || Math.abs(current-page)<=2;
}
export function pageSegments(count: number, index: number) {
  const n=Math.min(24, Math.max(0,count));
  const selected=pageIndex(Math.floor(pageIndex(index,count)*n/Math.max(1,count)),n);
  return Array.from({length:n},(_,i)=>i===selected?'current':i<selected?'seen':'remaining');
}
export function connectPageRail(el: HTMLElement, options: {
  count:()=>number; index:()=>number; locked:()=>boolean; loop:()=>boolean;
  preview:(index:number)=>void; settle:(index:number)=>void;
}) {
  const win=el.ownerDocument.defaultView!;
  let current=pageIndex(options.index(),options.count()), committed=current, dirty=false, timer=0, frame=0, width=el.clientWidth;
  const clear=()=>{if(timer)win.clearTimeout(timer);timer=0;dirty=false;};
  const offset=(i:number)=>(el.children[i] as HTMLElement|undefined)?.offsetLeft ?? 0;
  const publish=(i:number)=>{if(i!==current){current=i;options.preview(i);}};
  const commit=()=>{clear();if(!options.locked()&&current!==committed){committed=current;options.settle(current);}};
  const sample=()=>{
    frame=0;
    if(options.locked()||!options.count())return;
    const start=offset(0), step=offset(1)-start || el.clientWidth || 1;
    const best=pageIndex((el.scrollLeft-start)/step,options.count());
    if(best!==current){publish(best);dirty=true;}
    if(dirty){if(timer)win.clearTimeout(timer);timer=win.setTimeout(commit,150);}
  };
  const scroll=()=>{if(!frame)frame=win.requestAnimationFrame(sample);};
  const end=()=>{if(frame){win.cancelAnimationFrame(frame);frame=0;}sample();if(dirty)commit();};
  const jump=(index:number,finish=false)=>{
    if(options.locked())return;
    clear();publish(pageIndex(index,options.count()));el.scrollLeft=offset(current);if(finish)commit();
  };
  const sync=(index:number)=>{
    clear();committed=pageIndex(index,options.count());publish(committed);el.scrollLeft=offset(current);
  };
  const key=(event:KeyboardEvent)=>{
    if(event.target!==el||options.locked()||options.count()<2||event.altKey||event.ctrlKey||event.metaKey)return;
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    const n=options.count();let i=event.key==='Home'?0:event.key==='End'?n-1:current+(event.key==='ArrowRight'?1:-1);
    if(options.loop())i=(i+n)%n;
    jump(i,true);
  };
  const resize=()=>{if(el.clientWidth!==width){width=el.clientWidth;el.scrollLeft=offset(current);}};
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(resize):undefined;
  observer?.observe(el);
  el.addEventListener('scroll',scroll,{passive:true});el.addEventListener('scrollend',end);el.addEventListener('keydown',key);
  sync(current);
  return {jump,commit,sync,destroy(){clear();if(frame)win.cancelAnimationFrame(frame);observer?.disconnect();el.removeEventListener('scroll',scroll);el.removeEventListener('scrollend',end);el.removeEventListener('keydown',key);}};
}
