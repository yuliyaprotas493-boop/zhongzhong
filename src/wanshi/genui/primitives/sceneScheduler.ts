// Cooperative, bounded scheduling for local Scene searches. No state authority,
// DOM access or model calls. A step is synchronous; cancellation occurs between steps.
export type SceneTaskOutcome<T> = {kind:'done';value:T}|{kind:'cancelled'|'busy'|'failed'};
export interface SceneTask<T> {result:Promise<SceneTaskOutcome<T>>;cancel:()=>void}
interface Job {step:()=>boolean;cancel:()=>void}
const MAX_PENDING=8, MAX_STEPS=128, SLICE_MS=6;
const queue:Job[]=[];
let timer:ReturnType<typeof setTimeout>|undefined;
let pendingCount=0;
function schedule(){if(timer===undefined&&queue.length)timer=setTimeout(tick,0);}
function tick(){
  timer=undefined;
  const job=queue.shift();if(!job)return;
  const start=performance.now();
  for(let n=0;n<MAX_STEPS;n++){
    if(job.step()){schedule();return;}
    if(performance.now()-start>=SLICE_MS)break;
  }
  queue.push(job);schedule();
}
export function scheduleSceneTask<T>(make:()=>Generator<void,T,void>):SceneTask<T>{
  if(pendingCount>=MAX_PENDING)return {result:Promise.resolve({kind:'busy'}),cancel:()=>{}};
  pendingCount++;
  let factory:(()=>Generator<void,T,void>)|undefined=make;
  let resolve!:(outcome:SceneTaskOutcome<T>)=>void;
  const result=new Promise<SceneTaskOutcome<T>>(r=>{resolve=r;});
  let iterator:Generator<void,T,void>|undefined, settled=false;
  const finish=(outcome:SceneTaskOutcome<T>)=>{
    if(settled)return;settled=true;pendingCount--;
    const index=queue.indexOf(job);if(index>=0)queue.splice(index,1);
    // Dropping the suspended generator releases its snapshots, arrays and caches.
    iterator=undefined;factory=undefined;
    if(!queue.length&&timer!==undefined){clearTimeout(timer);timer=undefined;}
    resolve(outcome);
  };
  const job:Job={step:()=>{
    if(settled)return true;
    try{if(!iterator){const created=factory!();if(settled)return true;iterator=created;}const next=iterator.next();if(next.done){finish({kind:'done',value:next.value});return true;}return settled;}
    catch{finish({kind:'failed'});return true;}
  },cancel:()=>finish({kind:'cancelled'})};
  queue.push(job);schedule();
  return {result,cancel:job.cancel};
}
