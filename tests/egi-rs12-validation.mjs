import assert from 'node:assert/strict';
import { COMPONENT_REGISTRY,REQUIRED_PROPS,NESTING_RULES,COMPOSITION_LIMITS,EXPRESSION_OPS,EXPRESSION_ARITY } from '../src/wanshi/genui/schema/index.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { tryEvaluateExpression } from '../src/wanshi/genui/binding/index.ts';
import { validateCompositionFrame,prepareLeafValidation } from '../src/wanshi/genui/renderer/validation.ts';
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
const frame=createLeafFrame(root,state,check,resolve=>prepareLeafValidation(doc,{mode:'live'},state,index,resolve));assert.ok(frame);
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
const ti=indexComposition(typeDoc),ts=createRoomState(ti,{persist:false}),tc=resolve=>validateCompositionFrame(typeDoc,{mode:'live'},ts,ti,resolve),tf=createLeafFrame(typeDoc.root,ts,tc,resolve=>prepareLeafValidation(typeDoc,{mode:'live'},ts,ti,resolve));assert.ok(tf);
ts.set('flag',true);assert.equal(tf.advance(tc).valid,true);assert.equal(tf.values(typeDoc.root).text,17);ts.set('flag',false);assert.equal(tf.advance(tc).valid,true);assert.equal(tf.values(typeDoc.root).text,'ok');tf.dispose();
const objDoc=freeze({schema:'wanshi-composition',version:1,root:{type:'Text',bind:{text:b(literal({x:1}))}}});
const oi=indexComposition(objDoc),os=createRoomState(oi,{persist:false});
assert.equal(createLeafFrame(objDoc.root,os,resolve=>validateCompositionFrame(objDoc,{mode:'live'},os,oi,resolve),resolve=>prepareLeafValidation(objDoc,{mode:'live'},os,oi,resolve)),undefined);
// Simultaneous invalid nodes, unrelated changes, no-op, recovery in stages.
const d=freeze({schema:'wanshi-composition',version:1,state:{a:1,b:1,c:1},root:{type:'Column',children:['a','b','c'].map(key=>({type:'Metric',props:{label:key},bind:{value:b(op('divide',literal(10),ref(key)))}}))}});
const ix=indexComposition(d),st=createRoomState(ix,{persist:false}),mode={mode:'live'},ck=r=>validateCompositionFrame(d,mode,st,ix,r),f=createLeafFrame(d.root,st,ck,r=>prepareLeafValidation(d,mode,st,ix,r));assert.ok(f);
const original=f.values(d.root.children[2]);st.set('a',0);st.set('b',0);assert.equal(f.advance(ck).valid,false);assert.equal(f.advance(ck).valid,false);st.set('c',2);assert.equal(f.advance(ck).valid,false);assert.equal(f.values(d.root.children[2]),original);st.set('a',1);assert.equal(f.advance(ck).valid,false);st.set('b',1);const recovered=f.advance(ck);assert.equal(recovered.valid,true);assert.deepEqual(recovered.changed,[d.root.children[2]]);assert.equal(f.values(d.root.children[2]).value,5);
mode.mode='replay';assert.throws(()=>f.advance(ck),/expired/);f.dispose();
mode.mode='live';const ff=createLeafFrame(d.root,st,ck,r=>prepareLeafValidation(d,mode,st,ix,r));assert.ok(ff);let alternate=0;const other=r=>{alternate++;ck(r);};assert.ok(ff.advance(other).valid);st.set('a',0);assert.equal(ff.advance(other).valid,false);assert.equal(alternate,2);ff.dispose();st.set('a',1);
// Direct proof rejects a conditional document, a direct writable binding, a
// mutable document, and a malformed static property before granting a plan.
for(const alt of [{type:'Text',when:literal(true),bind:{text:b(literal('x'))}},{type:'Input',props:{name:'x'},bind:{value:{state:'x'}}},{type:'Text',props:{bogus:1},bind:{text:b(literal('x'))}}]){
 const bad=freeze({schema:'wanshi-composition',version:1,state:{x:'ok'},root:alt});const ix=indexComposition(bad),st=createRoomState(ix,{persist:false});assert.throws(()=>prepareLeafValidation(bad,{mode:'live'},st,ix,()=>({ok:true,value:'x'})));
}
const mut={schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:'ok'}}},mi=indexComposition(mut);assert.throws(()=>prepareLeafValidation(mut,{mode:'live'},createRoomState(mi,{persist:false}),mi,()=>undefined));
const direct=prepareLeafValidation(doc,{mode:'live'},state,index,(n,k)=>tryEvaluateExpression(n.bind[k].expression,state.viewFor(n)));assert.throws(()=>direct.advance(new Set([{}]),()=>undefined),/coordinate/);direct.dispose();assert.throws(()=>direct.advance(new Set(),()=>undefined),/expired/);
for(const v of [COMPONENT_REGISTRY,COMPONENT_REGISTRY[0].props,COMPONENT_REGISTRY[0].props.padding,REQUIRED_PROPS,REQUIRED_PROPS.Text,NESTING_RULES,NESTING_RULES.Text.allowedParents,COMPOSITION_LIMITS,EXPRESSION_OPS,EXPRESSION_ARITY,EXPRESSION_ARITY.add])assert.ok(Object.isFrozen(v));
assert.throws(()=>REQUIRED_PROPS.Text.push('unexpected'),TypeError);
const weird=[];Object.setPrototypeOf(weird,{__proto__:Array.prototype});Object.freeze(weird);assert.equal(stableLeafDocument(weird),false);
console.log(JSON.stringify({mode:process.env.EGI_RS10_TEST_DOUBLE==='1'?'ROOM_SOURCE_REACTIVE_IDENTITY_TEST_DOUBLE':'REAL_VUE_ROOM_SOURCE',frames,checks,validFrames,invalidFrames,recoveries,publishedLeaves,fullLeaves,publicationReduction:1-publishedLeaves/fullLeaves,numericTextCoerced:true,uncoercibleRejected:true,multiInvalidRecovery:true,proofBoundaries:true}));
