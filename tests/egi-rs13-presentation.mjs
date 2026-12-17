import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createPresentationDrain } from '../src/wanshi/genui/presentation/frameDrain.ts';
import { preparePresentationDocument } from '../src/wanshi/genui/presentation/hostDocument.ts';
import { stableLeafDocument,createLeafFrame } from '../src/wanshi/genui/presentation/leafFrame.ts';
import { createLeafFrame as oldFrame } from './fixtures/egi-rs13-rs12-leafFrame.ts';
import { readEgiPresentation,writeEgiPresentation } from '../src/wanshi/core/experiment/egiSupply.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame,prepareLeafValidation } from '../src/wanshi/genui/renderer/validation.ts';
const document=(count=60)=>({schema:'wanshi-composition',version:1,root:{type:'Column',children:Array.from({length:count},(_,i)=>({type:'Metric',id:'m'+i,state:{x:i+1},props:{label:'指标'+i},bind:{value:{expression:{op:'divide',args:[{literal:100},{ref:'x'}]}}}}))}});
const original=document(),snapshot=preparePresentationDocument(original);assert.ok(snapshot);assert.ok(stableLeafDocument(snapshot));assert.deepEqual(snapshot,original);assert.notEqual(snapshot.root.children[0],original.root.children[0]);original.root.children[0].state.x=999;assert.equal(snapshot.root.children[0].state.x,1);assert.equal(Object.isFrozen(original),false);
const getter=document();let invoked=0;Object.defineProperty(getter,'danger',{enumerable:true,get(){invoked++;return 1;}});assert.equal(preparePresentationDocument(getter),undefined);assert.equal(invoked,0);
const cyc=document();cyc.loop=cyc;assert.equal(preparePresentationDocument(cyc),undefined);
const alias=document();alias.root.children[1].state=alias.root.children[0].state;assert.equal(preparePresentationDocument(alias),undefined);
for(const alternative of [{type:'Text',props:{text:'static'}},{type:'Text',when:{literal:true},bind:{text:{expression:{literal:'x'}}}},{type:'Input',bind:{value:{state:'x'}}},{type:'Slider',bind:{value:{expression:{literal:1}}}}])assert.equal(preparePresentationDocument({schema:'wanshi-composition',version:1,root:alternative}),undefined);
const malformed=document();malformed.root.children.length++;assert.equal(preparePresentationDocument(malformed),undefined);
const special=document(1);special.root.children[0].state.x=-0;assert.ok(Object.is(preparePresentationDocument(special).root.children[0].state.x,-0));
const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};assert.equal(readEgiPresentation(storage),true);assert.equal(writeEgiPresentation(true,storage),true);assert.equal(readEgiPresentation(storage),true);assert.equal(writeEgiPresentation(false,storage),true);assert.equal(readEgiPresentation(storage),false);assert.equal(readEgiPresentation({getItem(){throw Error('blocked')}}),true);assert.equal(writeEgiPresentation(true,null),false);
let calls=0;const gate=createPresentationDrain(()=>calls++);assert.equal(gate.drain(),true);assert.equal(calls,0);assert.equal(gate.mark(),true);assert.equal(gate.mark(),false);assert.equal(gate.drain(),true);assert.equal(calls,1);gate.dispose();assert.equal(gate.mark(),false);assert.equal(gate.drain(),false);
let reentered=0;const reentrant=createPresentationDrain(()=>{assert.equal(reentrant.drain(),false);if(!reentered++){assert.equal(reentrant.mark(),true);}});reentrant.mark();assert.equal(reentrant.drain(),false);assert.equal(reentrant.drain(),true);assert.equal(reentered,2);reentrant.dispose();
const broken=createPresentationDrain(()=>{throw Error('failure')});broken.mark();assert.throws(()=>broken.drain(),/failure/);assert.equal(broken.mark(),false);assert.equal(broken.drain(),false);
function build(doc,old=false){const index=indexComposition(doc),state=createRoomState(index,{persist:false}),nodes=doc.root.children,views=nodes.map(n=>state.roomView(index.addrOf.get(n))),mode={mode:'live'},check=r=>validateCompositionFrame(doc,mode,state,index,r),frame=(old?oldFrame:createLeafFrame)(doc.root,state,check,r=>prepareLeafValidation(doc,mode,state,index,r));assert.ok(frame);return {state,nodes,views,frame,check};}
const b=build(snapshot);let oldNotifications=0,newNotifications=0,drains=0,last;const dg=createPresentationDrain(()=>{drains++;last=b.frame.advance(b.check);});const stop=b.state.onSnapshotChange(()=>{oldNotifications++;if(dg.mark())newNotifications++;});
for(let i=0;i<100000;i++)assert.ok(b.views[0].set('x',i+2));assert.equal(oldNotifications,100000);assert.equal(newNotifications,1);assert.equal(drains,0);assert.equal(dg.drain(),true);assert.equal(drains,1);assert.ok(last.valid);assert.equal(b.frame.values(b.nodes[0]).value,100/100001);
// Same-turn stale handler cannot use the previously published validity.
b.views[0].set('x',0);assert.equal(dg.drain(),true);assert.equal(last.valid,false);assert.equal(last.changed.length,0);b.views[0].set('x',2);assert.equal(dg.drain(),true);assert.equal(last.valid,true);assert.equal(b.frame.values(b.nodes[0]).value,50);stop();dg.dispose();b.frame.dispose();
const median=a=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];
const scenarios=[];let checks=0;
for(const pattern of ['single','sparse-invalid','wide-invalid','all']){
 const doc=preparePresentationDocument(document()),a=build(doc,true),b=build(doc);
 function write(s,i){if(pattern==='single')s.views[i%60].set('x',i+201);else if(pattern==='all')s.views.forEach((v,j)=>v.set('x',i+j+201));else if(pattern==='sparse-invalid'){s.views[0].set('x',i%2===0?0:i+201);s.views[1].set('x',i+101);}else {const m=i%4;if(m===0){s.views[0].set('x',0);s.views[1].set('x',0);}if(m===1)s.views.slice(2).forEach((v,j)=>v.set('x',i+j+201));if(m===2)s.views[0].set('x',i+201);if(m===3)s.views[1].set('x',i+201);}}
 for(let i=0;i<256;i++){write(a,i);write(b,i);const x=a.frame.advance(a.check),y=b.frame.advance(b.check);assert.deepEqual(x,y);for(const n of a.nodes){assert.deepEqual(a.frame.values(n),b.frame.values(n));checks++;}}
 function cycle(s){s.state.resetToInitials();s.frame.advance(s.check);const t=performance.now();let valid=0,pub=0;for(let i=0;i<256;i++){write(s,i);const r=s.frame.advance(s.check);valid+=Number(r.valid);pub+=r.changed.length;}return {ms:performance.now()-t,valid,pub};}
 for(let i=0;i<5;i++){cycle(a);cycle(b);}const x=[],y=[];for(let i=0;i<15;i++){const [aa,bb]=i%2?[cycle(b),cycle(a)].reverse():[cycle(a),cycle(b)];assert.equal(aa.valid,bb.valid);assert.equal(aa.pub,bb.pub);x.push(aa.ms);y.push(bb.ms);}const oldMs=median(x),newMs=median(y);scenarios.push({pattern,oldMs,newMs,speedup:oldMs/newMs,oldSamples:x,newSamples:y});a.frame.dispose();b.frame.dispose();
}
console.log(JSON.stringify({mode:process.env.EGI_RS10_TEST_DOUBLE==='1'?'ROOM_SOURCE_REACTIVE_IDENTITY_TEST_DOUBLE':'REAL_VUE_ROOM_SOURCE',snapshotIsolation:true,unsupportedFallback:true,storageIsolation:true,reentrancy:true,oldNotifications:100000,newNotifications:1,drainsBeforeEvent:1,sameTurnInvalidRejected:true,checks,scenarios}));
