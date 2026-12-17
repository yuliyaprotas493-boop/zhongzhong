import {Projection} from './projection.mjs';
import {feedRecords,boundedChunks} from './records.mjs';
import {negotiate,FEATURES} from './compat.mjs';
// Shared admission budget. Bounds accepted task count, NOT CPU time or heap bytes.
// Shrinking never revokes accepted work. New work waits for outstanding permits to drain.
export class TaskBudget {
  #used=0; #ordinary=0; #capacity; #reserve;
  constructor(capacity=128,reserve=8){this.resize(capacity,reserve)}
  resize(capacity,reserve){if(!Number.isInteger(capacity)||capacity<2||capacity>4096||!Number.isInteger(reserve)||reserve<1||reserve>=capacity)throw Error('shared budget');this.#capacity=capacity;this.#reserve=reserve;}
  get stats(){return {used:this.#used,ordinary:this.#ordinary,capacity:this.#capacity,reserve:this.#reserve}}
  acquire(control=false){if(this.#used>=this.#capacity||(!control&&this.#ordinary>=this.#capacity-this.#reserve))return null;this.#used++;if(!control)this.#ordinary++;let released=false;return ()=>{if(released)return;released=true;this.#used--;if(!control)this.#ordinary--;};}
}
const DEFAULT_TASK_BUDGET=new TaskBudget();
// Single ordered session. Async bridge supports a dedicated Worker; synchronous
// bridges remain usable for tests/legacy embedding but cannot isolate a hang.
export class Host {
  constructor(bridge,root,epoch,{required=FEATURES.stream|FEATURES.boolState|FEATURES.rich,maxSteps=120,timeoutMs=10000,maxQueue=32,sourceIdleMs=30000,sharedBudget=DEFAULT_TASK_BUDGET}={}){
    if(!Number.isInteger(maxSteps)||maxSteps<1||maxSteps>10000||!Number.isFinite(timeoutMs)||timeoutMs<=0||!Number.isInteger(maxQueue)||maxQueue<2||maxQueue>256||!Number.isFinite(sourceIdleMs)||sourceIdleMs<1||sourceIdleMs>300000)throw Error('host budget');
    if(sharedBudget!==null&&!(sharedBudget instanceof TaskBudget))throw Error('shared budget adapter');this.sharedBudget=sharedBudget;this.admissionGuard=null;
    this.capabilities=negotiate(JSON.parse(bridge.profile()),required);this.bridge=bridge;this.epoch=BigInt(epoch);this.maxSteps=maxSteps;this.timeoutMs=timeoutMs;this.maxQueue=maxQueue;this.sourceIdleMs=sourceIdleMs;this.failed=false;this.onError=console.error;this.tail=Promise.resolve();this.queued=0;
    if('onFault' in bridge)bridge.onFault=e=>this.quarantine(e);
    this.p=new Projection(root,String(epoch),(field,version,value)=>{this.invoke(()=>bridge.edit(field,BigInt(version),value),{control:true}).catch(e=>this.report(e))});
  }
  report(e){try{this.onError(e)}catch{}}
  assertLive(){if(this.failed)throw Error('session quarantined');if(this.admissionGuard&&!this.admissionGuard()){const e=Error('stale host lease');this.quarantine(e);throw e;}}
  quarantine(e){if(this.failed)return;this.failed=true;this.p.root.inert=true;this.bridge.dispose?.();this.report(e);}
  budget(){return {steps:0,deadline:performance.now()+this.timeoutMs};}
  check(b,signal){this.assertLive();if(signal?.aborted)throw Error('cancelled');if(++b.steps>this.maxSteps||performance.now()>b.deadline)throw Error('retry budget exhausted');}
  wait(){return new Promise(resolve=>setTimeout(resolve,16));}
  // Reserve one admission slot for player control/cancellation. FIFO within accepted work.
  turn(fn,{control=false}={}){try{this.assertLive()}catch(e){return Promise.reject(e)}if(this.queued>=this.maxQueue-(control?0:1))return Promise.reject(Error('host queue full'));
    const release=this.sharedBudget?.acquire(control);if(this.sharedBudget&&!release)return Promise.reject(Error('shared queue full'));
    this.queued++;const next=this.tail.then(()=>{this.assertLive();return fn()});this.tail=next.catch(()=>{});return next.finally(()=>{this.queued--;release?.()});}
  async _drain(){this.assertLive();try{
    const b=JSON.parse(await this.bridge.pull(this.epoch,this.p.cursor));this.assertLive();const start=performance.now();
    if(!Array.isArray(b.packets)||b.packets.length>64||b.latest?.epoch!==String(this.epoch)||typeof b.latest.seq!=='string'||!/^\d{1,20}$/.test(b.latest.seq))throw Error('invalid pull receipt');
    const latest=BigInt(b.latest.seq);if(latest<this.p.cursor||latest>18446744073709551615n)throw Error('invalid journal head');
    for(const p of b.packets){if(BigInt(p.stamp.seq)>latest)throw Error('packet ahead of head');this.p.receive(p);}
    const elapsed=Math.min(4294967295,Math.round((performance.now()-start)*1000));
    if(b.packets.length)await this.bridge.ack(this.epoch,this.p.cursor);
    await this.bridge.feedback(elapsed,globalThis.navigator?.scheduling?.isInputPending?.()??false,this.p.cursor<latest);this.assertLive();return this.p.cursor<latest;
  }catch(e){this.quarantine(e);throw e;}}
  drain(){return this.turn(()=>this._drain());}
  async _flush(b){try{for(;;){this.check(b);if(!await this._drain())return;await this.wait();}}catch(e){this.quarantine(e);throw e;}}
  flush(b=this.budget()){return this.turn(()=>this._flush(b));}
  async invoke(fn,{signal,control=false}={}){const b=this.budget();for(;;){const r=await this.turn(async()=>{this.check(b,signal);let r;try{r=JSON.parse(await fn());this.assertLive();if(typeof r.ok!=='boolean'||typeof r.pressure!=='boolean'||(r.ok&&r.pressure))throw Error('invalid command receipt');}catch(e){this.quarantine(e);throw e;}await this._flush(b);return r;},{control});if(r.ok)return r;if(!r.pressure)throw Error(r.error);await this.wait();}}
  async submitRecords(g,lines,signal){let offset=0;const b=this.budget();while(offset<lines.length){const r=await this.turn(async()=>{this.check(b,signal);let r;try{r=JSON.parse(await this.bridge.model_records(g,lines.slice(offset).join('\n')));this.assertLive();const n=r.accepted;if(!Number.isInteger(n)||n<0||n>lines.length-offset||typeof r.ok!=='boolean'||typeof r.pressure!=='boolean'||(r.ok&&(r.pressure||n!==lines.length-offset))||(!r.ok&&n===lines.length-offset))throw Error('invalid batch receipt');offset+=n;}catch(e){this.quarantine(e);throw e;}await this._flush(b);return r;});if(r.ok)return;if(!r.pressure)throw Error(r.error);await this.wait();}}
  async begin(reads=[],grants=[],signal){return this.turn(async()=>{if(signal?.aborted)throw Error('cancelled');try{const g=await this.bridge.begin(Uint32Array.from(reads),Uint32Array.from(grants));this.assertLive();return g;}catch(e){this.quarantine(e);throw e;}});}
  async runModel(chunks,{reads=[],signal}={}){this.assertLive();if(signal?.aborted)throw Error('cancelled');const g=await this.begin(reads,[],signal);
    try{const seq=await feedRecords(boundedChunks(chunks,{signal,idleMs:this.sourceIdleMs}),lines=>this.submitRecords(g,lines,signal),{signal});await this.invoke(()=>this.bridge.finish(g,seq),{signal});return g;}
    catch(e){if(!this.failed){try{await this.invoke(()=>this.bridge.cancel(g),{control:true})}catch(cancelError){this.quarantine(cancelError)}}throw e;}
  }
}
