// Run bun tests/turn_release.mjs. For the frozen Composition, set DRIVER_ROOT and DRIVER_BASE=1.
import assert from 'node:assert/strict';
const root=process.env.DRIVER_ROOT?new URL('file://'+process.env.DRIVER_ROOT+'/'):new URL('../',import.meta.url);
const load=path=>import(new URL('src/wanshi/core/'+path+'.ts',root));
const store=new Map();
globalThis.localStorage={getItem:key=>store.get(key)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
globalThis.fetch=()=>{throw Error('forbidden')};
const {Engine}=await load('engine');
const {getApis}=await load('storage');
const {kernelEventStore}=await load('kernel/adapters/browserEventStore');
const api=getApis();
api.items=[{id:'fixture',name:'mock',url:'https://fixture.invalid/v1',key:'fixture-only',enabled:true,model:'mini',models:[{id:'mini',enabled:true}]}];
api.activeId='fixture';
const seed=()=>({genre:'social-mystery',phase:'life',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content:'天已亮。'}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
const intervals=new Map();let next=0;
globalThis.setInterval=fn=>{intervals.set(++next,fn);return next};
globalThis.clearInterval=id=>intervals.delete(id);
const time=performance.now.bind(performance);
let advance=0;
Object.defineProperty(performance,'now',{value:()=>time()+advance});
let bad=true;
const hooks={onDelta(){},onThinkToken(){},onStatus(){},onThinking(){},onClearThinking(){},onError(){},onNotice(){},onPhase(){},onPlanChange(){if(bad)throw Error('plan failure')},onDone(){}};
const engine=new Engine(hooks);
const send=()=>engine.send(seed(),'我向前走。',{slotId:'fixture',logicalId:Symbol(),allowRetry:true});
await assert.rejects(send,/plan failure/);
const observed={intervals:intervals.size,activeLog:!!kernelEventStore.currentAttemptId(),streaming:engine.streaming};
if(!process.env.DRIVER_BASE)assert.deepEqual(observed,{intervals:0,activeLog:false,streaming:false});
if(!engine.streaming){
 const stale=[...intervals.values()];
 bad=false;
 advance=365000;let req=0,aborts=0;
 globalThis.fetch=async (_,opts)=>{
   req++;
   opts.signal.addEventListener('abort',()=>aborts++);
   if(req===1)for(const fn of stale)fn();
   return new Response('data: {"choices":[{"delta":{"content":"新的一轮。"}}]}\n\ndata: [DONE]\n\n');
 };
 await send();
 observed.followup={req,aborts};
 if(!process.env.DRIVER_BASE)assert.deepEqual(observed.followup,{req:1,aborts:0});
}
console.log(JSON.stringify(observed));
