import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { tryEvaluateExpression,prepareSharedExpressionSet } from '../src/wanshi/genui/binding/index.ts';
import { createRoomExpressionGraph } from '../src/wanshi/genui/binding/roomGraph.ts';
import { createReceipt,applyReceiptToState,replay } from '../src/wanshi/genui/isolation/replay.ts';
import { runIsolationSelfCheck } from '../src/wanshi/genui/isolation/selfCheck.ts';
import { createFieldObservations } from '../src/wanshi/genui/state/fieldObservation.ts';
const ref=ref=>({ref}),lit=literal=>({literal}),op=(op,...args)=>({op,args});
const binding=expression=>({expression});
const fixture=()=>{
 const children=Array.from({length:7},(_,i)=>({type:'Column',id:`r${i}`,state:{x:i,flag:false,items:['a']},children:[
  {type:'Metric',bind:{value:binding(op('add',ref('x'),ref('common')))}},
  {type:'Metric',bind:{value:binding(op('multiply',op('add',ref('x'),ref('common')),lit(2)))}},
  {type:'Text',bind:{text:binding(op('if',ref('flag'),lit('yes'),lit('no')))}},
  {type:'Metric',bind:{value:binding(op('divide',ref('common'),ref('x')))}},
  {type:'Text',bind:{text:binding(op('eq',ref('items'),lit('a')))}}
 ]}));
 const root={type:'Column',state:{common:2},children};
 const envelope={schema:'wanshi-composition',version:1,root};
 const index=indexComposition(envelope);
 const state=createRoomState(index,{persist:false});
 const slots=children.flatMap(r=>r.children.map(n=>({node:n,prop:Object.keys(n.bind)[0]})));
 const roomViews=children.map(r=>state.roomView(index.addrOf.get(r)));
 return {root,index,state,slots,roomViews};
};
let comparisons=0,frames=0,emptyFlushes=0,nonempty=0,refused=0;
const f=fixture(),g=createRoomExpressionGraph(f.state,f.slots);assert.ok(g);
function verify(){
 const got=g.snapshot();
 for(let i=0;i<f.slots.length;i++){const {node,prop}=f.slots[i];assert.deepEqual(got[i],tryEvaluateExpression(node.bind[prop].expression,f.state.viewFor(node)));comparisons++;}
 frames++;
}
function flush(){const r=g.flush();if(r)nonempty++;else emptyFlushes++;verify();return r;}
verify();assert.equal(g.flush(),undefined);
const old=g.snapshot();const prior=old[5];
assert.equal(f.roomViews[0].set('x',8),true);const first=flush();assert.equal(first.changed,1);assert.equal(g.at(5),prior);assert.equal(old[0].value,2);assert.equal(g.at(0).value,10);
assert.equal(f.state.viewFor(f.slots[0].node).set('flag',true),false);refused++;assert.equal(flush(),undefined);
assert.equal(f.roomViews[0].set('x','bad'),false);refused++;assert.equal(flush(),undefined);
assert.equal(f.state.set('common',7),true);const shared=flush();assert.equal(shared.changed,1);assert.ok(shared.outputChanges>7);
// Coalescing returns final actual values; no result from intermediate states.
for(let i=0;i<10000;i++)assert.equal(f.roomViews[1].set('x',i),true);
const coalesced=flush();assert.equal(coalesced.changed,1);assert.equal(g.at(5).value,10006);
const beforeNoop=g.snapshot();f.roomViews[1].set('x',9999);const noop=flush();assert.equal(noop.changed,0);assert.equal(noop.outputChanges,0);assert.deepEqual(g.snapshot(),beforeNoop);
let seed=1234567;function random(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;}
for(let i=0;i<4096;i++){
 const n=random(5);for(let j=0;j<n;j++){
  const r=f.roomViews[random(7)],kind=random(5);
  if(kind===0)f.state.set('common',random(19)-9);
  else if(kind===1)r.set('flag',!!random(2));
  else if(kind===2)r.set('items',[String(random(4))]);
  else r.set('x',random(17)-8);
 }
 if(i%97===0)f.state.resetToInitials();flush();
}
// Restore paths use original read authority before observer activation.
const restored=createRoomState(f.index,{specHash:'restore',restoreHash:'restore',restore:{n:{common:19}},persist:false});
const rg=createRoomExpressionGraph(restored,f.slots);assert.ok(rg);assert.equal(rg.at(0).value,19);rg.dispose();
// Multiple observers, failed subscriptions, foreign or unknown references.
const g2=createRoomExpressionGraph(f.state,f.slots);assert.ok(g2);const foreign=fixture();assert.equal(createRoomExpressionGraph(f.state,foreign.slots),undefined);refused++;
const alien={type:'Metric',bind:{value:binding(lit(1))}};assert.equal(createRoomExpressionGraph(f.state,[{node:alien,prop:'value'}]),undefined);refused++;
assert.throws(()=>f.state.observeReferences([{node:f.slots[0].node,key:'x'},{node:f.slots[0].node,key:'flag'}]));refused++;
g.dispose();g.dispose();assert.throws(()=>g.flush());refused++;
f.state.set('common',42);g2.flush();assert.equal(g2.at(0).value,42+f.roomViews[0].get('x'));g2.dispose();
// Retained observation is detached; array values are copies, not writable views.
const o=f.state.observeReferences([{node:f.slots[4].node,key:'items'}]);const v=o.initial();v[o.keys[0]].push('external');assert.ok(!f.roomViews[0].get('items').includes('external'));
f.roomViews[0].set('items',['fresh']);assert.deepEqual(o.drain()[o.keys[0]],['fresh']);assert.equal(o.drain(),undefined);o.dispose();assert.throws(()=>o.drain());refused++;
// Actual receipt apply uses owner writes; verify graph after applying and after replay.
const receiptSource=fixture();receiptSource.state.set('common',31);receiptSource.roomViews[2].set('x',12);
const receipt=createReceipt(receiptSource.state).receipt;
const target=fixture(), tg=createRoomExpressionGraph(target.state,target.slots);assert.ok(tg);
assert.ok(applyReceiptToState(target.state,receipt).ok);tg.flush();assert.equal(tg.at(10).value,43);
const replayed=replay(target.index,receipt).state, replayGraph=createRoomExpressionGraph(replayed,target.slots);assert.ok(replayGraph);assert.deepEqual(replayGraph.snapshot(),tg.snapshot());
assert.equal(applyReceiptToState(target.state,{...receipt,stateHash:'wrong'}).skipped,'spec-mismatch');assert.equal(tg.flush(),undefined);tg.dispose();replayGraph.dispose();
assert.ok(runIsolationSelfCheck({root:target.root}).ok);
// Actual draft serialization / restore, with in-memory storage adapter only.
const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
const options={scope:{saveId:'s',messageId:'m',fenceIndex:0},storage};
const draft=createRoomState(target.index,options),dg=createRoomExpressionGraph(draft,target.slots);assert.ok(dg);
draft.set('common',17);draft.roomView(target.index.addrOf.get(target.root.children[0])).set('x',4);dg.flush();
const reopened=createRoomState(target.index,options),reopenedGraph=createRoomExpressionGraph(reopened,target.slots);assert.ok(reopenedGraph);assert.deepEqual(reopenedGraph.snapshot(),dg.snapshot());assert.equal(reopenedGraph.at(0).value,21);dg.dispose();reopenedGraph.dispose();
// Pure cursor test: 100k changes are coalesced and owner reads are bounded.
let reads=0,val=0;const obs=createFieldObservations(()=>{reads++;return val;});const a=obs.observe([{addr:'a',key:'x'},{addr:'a',key:'x'}]);assert.equal(Object.keys(a.initial()).length,1);for(let i=0;i<100000;i++){val=i;obs.touch('a','x');}assert.equal(Object.values(a.drain())[0],99999);assert.equal(reads,2);a.dispose();obs.touch('a','x');
console.log(JSON.stringify({mode:process.env.EGI_RS10_TEST_DOUBLE==='1'?'ROOM_SOURCE_WITH_REACTIVE_IDENTITY_TEST_DOUBLE':'REAL_VUE_ROOM_SOURCE',frames,comparisons,emptyFlushes,nonempty,refused,coalescedWrites:100000,coalescedReads:reads}));
// Benchmark: real RoomState writes -> consumer results. In addition to the
// recursive evaluator, compare RS09 graph plus one poll per unique owner/key.
// The latter is a constructed full-state polling adapter, not an existing UI.
function pollingAdapter(f){
 const owners=new Map();
 function rewrite(node,e){
  if(Object.hasOwn(e,'ref')){const addr=f.index.visible.get(node).get(e.ref),key=JSON.stringify([addr,e.ref]);
   if(!owners.has(key))owners.set(key,{view:f.state.roomView(addr),key:e.ref});return {ref:key};}
  if(Object.hasOwn(e,'literal'))return e;
  return {op:e.op,args:e.args.map(x=>rewrite(node,x))};
 }
 const graph=prepareSharedExpressionSet(f.slots.map(({node,prop})=>rewrite(node,node.bind[prop].expression)));assert.ok(graph);
 const poll=()=>{const snapshot=Object.create(null);for(const [k,o] of owners)snapshot[k]=o.view.get(o.key);return graph.update(snapshot).results;};
 let result=poll();return {flush(){result=poll();},snapshot:()=>result,dispose:()=>graph.dispose()};
}
if(!process.argv.includes('--verify-only')){
 const med=x=>x.sort((a,b)=>a-b)[Math.floor(x.length/2)];
 for(const mode of ['single','burst','dense','idle']){
  const times={recursive:[],poll:[],next:[]};
  function run(kind){const f=fixture();const graph=kind==='next'?createRoomExpressionGraph(f.state,f.slots):kind==='poll'?pollingAdapter(f):undefined;let result=[];const t=performance.now();
   for(let i=0;i<512;i++){
    if(mode==='single')f.roomViews[i%7].set('x',i%51);
    if(mode==='burst')for(let j=0;j<16;j++)f.roomViews[i%7].set('x',(i+j)%51);
    if(mode==='dense'){f.state.set('common',i%31);for(let r=0;r<7;r++){f.roomViews[r].set('x',(i+r)%51);f.roomViews[r].set('flag',!!(i%2));}}
    if(graph)graph.flush();else result=f.slots.map(({node,prop})=>tryEvaluateExpression(node.bind[prop].expression,f.state.viewFor(node)));
   }
   const ms=performance.now()-t;if(graph){result=graph.snapshot();graph.dispose();}return {ms,result};
  }
  const order=['recursive','poll','next'];
  for(let i=0;i<24;i++){const results={};for(let j=0;j<3;j++){const kind=order[(i+j)%3];results[kind]=run(kind);}assert.deepEqual(results.recursive.result,results.next.result);assert.deepEqual(results.poll.result,results.next.result);if(i>=6)for(const kind of order)times[kind].push(results[kind].ms);}
  console.log(JSON.stringify({mode,frames:512,recursiveMs:med(times.recursive),pollMs:med(times.poll),nextMs:med(times.next),samples:times}));
 }
}
