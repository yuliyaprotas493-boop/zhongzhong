import assert from 'node:assert/strict';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { tryEvaluateExpression } from '../src/wanshi/genui/binding/index.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { createLeafFrame,stableLeafDocument } from '../src/wanshi/genui/presentation/leafFrame.ts';
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const ref=ref=>({ref}),literal=literal=>({literal}),op=(op,...args)=>({op,args}),b=expression=>({expression});
const root={type:'Column',state:{base:12},children:Array.from({length:6},(_,i)=>({type:'Column',state:{x:i+1,tag:'房'+i},children:[
 {type:'Metric',props:{label:'指标'},bind:{value:b(op('add',ref('x'),ref('base'))),delta:b(op('multiply',ref('x'),literal(2)))}},
 {type:'Metric',props:{label:'比例'},bind:{value:b(op('divide',ref('base'),ref('x')))}},
 {type:'Text',bind:{text:b(ref('tag'))}}
]}))};
const doc=freeze({schema:'wanshi-composition',version:1,root});assert.ok(stableLeafDocument(doc));
const index=indexComposition(doc),state=createRoomState(index,{persist:false}),nodes=root.children.flatMap(n=>n.children),views=root.children.map(n=>state.roomView(index.addrOf.get(n)));
let checks=0,frames=0,validFrames=0,invalidFrames=0,publishedLeaves=0,fullLeaves=0,recoveries=0;
function expected(resolve){const out=new Map();for(const n of nodes){const p={};for(const [k,binding] of Object.entries(n.bind)){const r=resolve(n,k,binding);if(!r?.ok)throw Error('invalid dynamic prop');p[k]=r.value;}out.set(n,p);}return out;}
const baseline=()=>{validateCompositionFrame(doc,{mode:'live'},state,index);return expected((n,k,b)=>tryEvaluateExpression(b.expression,state.viewFor(n)));};
const check=resolve=>{validateCompositionFrame(doc,{mode:'live'},state,index,resolve);};
const frame=createLeafFrame(root,state,check);assert.ok(frame);
let last=baseline(),lastValid=true;
function verify(){let next;try{next=baseline();}catch{}const r=frame.advance(check);assert.equal(r.valid,!!next);frames++;
 if(next){validFrames++;if(!lastValid)recoveries++;const changed=nodes.filter(n=>Object.keys(next.get(n)).some(k=>!Object.is(next.get(n)[k],last.get(n)[k])));assert.deepEqual(new Set(r.changed),new Set(changed));publishedLeaves+=r.changed.length;fullLeaves+=nodes.length;last=next;}
 else{invalidFrames++;assert.equal(r.changed.length,0);}
 for(const n of nodes){assert.deepEqual({...frame.values(n)},last.get(n));checks+=Object.keys(last.get(n)).length;}
 lastValid=r.valid;return r;
}
assert.equal(verify().changed.length,0);views[0].set('x',7);assert.equal(verify().changed.length,2);views[0].set('x',0);assert.equal(verify().valid,false);state.set('base',99);verify();views[0].set('x',4);assert.ok(verify().valid);state.resetToInitials();verify();
let seed=913821;function rand(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;}
for(let i=0;i<4096;i++){for(let j=0,k=rand(5);j<k;j++){const view=views[rand(6)];switch(rand(3)){case 0:view.set('x',rand(9)-4);break;case 1:view.set('tag','段'+rand(13));break;case 2:state.set('base',rand(31)-15);break;}}if(i%23===0)state.resetToInitials();verify();}
const saved=frame.values(nodes[0]);frame.dispose();frame.dispose();assert.equal(frame.values(nodes[0]),undefined);assert.throws(()=>frame.advance(check));assert.ok(Object.isFrozen(saved));
assert.equal(createLeafFrame({...root},state,check),undefined);assert.equal(stableLeafDocument(Object.freeze({nested:{}})),false);const cycle={};cycle.self=cycle;Object.freeze(cycle);assert.equal(stableLeafDocument(cycle),false);
for(const alternative of [ {type:'Text',when:literal(true),bind:{text:b(literal('x'))}}, {type:'Slider',bind:{value:{state:'base'}}}, {type:'Text',bind:{text:{state:'base'}}}, {type:'Column',bind:{gap:b(literal(1))},children:[]} ]){
 const doc=freeze({schema:'wanshi-composition',version:1,root:{type:'Column',state:{base:1},children:[alternative]}});assert.equal(createLeafFrame(doc.root,createRoomState(indexComposition(doc),{persist:false}),()=>{}),undefined);
}
// Binding tolerance: a numeric expression bound to a text prop is coerced
// (validator/renderer String(...) it) instead of failing the whole frame.
// Leaf values keep the raw scalar; an uncoercible object literal still
// gets no frame at all.
const typeDoc=freeze({schema:'wanshi-composition',version:1,state:{flag:false},root:{type:'Text',bind:{text:b(op('if',ref('flag'),literal(17),literal('ok')))}}});
const ti=indexComposition(typeDoc),ts=createRoomState(ti,{persist:false}),tc=resolve=>validateCompositionFrame(typeDoc,{mode:'live'},ts,ti,resolve),tf=createLeafFrame(typeDoc.root,ts,tc);assert.ok(tf);
ts.set('flag',true);assert.equal(tf.advance(tc).valid,true);assert.equal(tf.values(typeDoc.root).text,17);ts.set('flag',false);assert.equal(tf.advance(tc).valid,true);assert.equal(tf.values(typeDoc.root).text,'ok');tf.dispose();
const objDoc=freeze({schema:'wanshi-composition',version:1,root:{type:'Text',bind:{text:b(literal({x:1}))}}});
const oi=indexComposition(objDoc),os=createRoomState(oi,{persist:false});
assert.equal(createLeafFrame(objDoc.root,os,resolve=>validateCompositionFrame(objDoc,{mode:'live'},os,oi,resolve)),undefined);
console.log(JSON.stringify({mode:process.env.EGI_RS10_TEST_DOUBLE==='1'?'ROOM_SOURCE_REACTIVE_IDENTITY_TEST_DOUBLE':'REAL_VUE_ROOM_SOURCE',frames,checks,validFrames,invalidFrames,recoveries,publishedLeaves,fullLeaves,publicationReduction:1-publishedLeaves/fullLeaves,numericTextCoerced:true,uncoercibleRejected:true}));
