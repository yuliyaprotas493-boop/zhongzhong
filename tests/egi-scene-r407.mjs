import assert from 'node:assert/strict';
import { evalSceneExpr } from '../src/wanshi/genui/primitives/sceneMath.ts';
import { parseSceneRelations, evaluateSceneRelations, sceneRelationFrame, searchSceneRelation } from '../src/wanshi/genui/primitives/sceneRelations.ts';
import { renderScene } from '../src/wanshi/genui/primitives/sceneView.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createLocalState } from '../src/wanshi/genui/state/index.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { dispatchBindingUpdate } from '../src/wanshi/genui/actions/index.ts';
import { readBinding } from '../src/wanshi/genui/binding/index.ts';
import { toCanonicalDocument, validateCanonicalDocument } from '../src/wanshi/inpage/canonical.ts';
const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];
const expr=(s,v={})=>evalSceneExpr(s,v);
assert.equal(expr('if(eq(0;0);7;div(1;0))'),7);
assert.equal(expr('and(0;div(1;0))'),0);assert.equal(expr('or(1;$missing)'),1);
assert.equal(expr('if($missing;1;2)'),null);assert.equal(expr('clamp(3;5;2)'),null);assert.equal(expr('mod(1;0)'),null);
for(const [e,v] of [['eq(2;2)',1],['neq(2;2)',0],['lt(1;2)',1],['lte(2;2)',1],['gt(2;1)',1],['gte(2;2)',1],['not(0)',1],['floor(2.9)',2],['ceil(2.1)',3],['round(2.6)',3],['mod(7;3)',1]])assert.equal(expr(e),v,e);
for(const e of ['if(1;2)','if(1;2;)','eq(1)','clamp(1;2)','mod(1;2;3)','and(1)','if(1;2;3))'])assert.equal(expr(e),null,e);
assert.equal(expr('mul(1000000;2)'),1000000); // old compatibility
assert.equal(evalSceneExpr('mul(1000000;2)',{},0,{remaining:256,strict:true}),null);
let rel=evaluateSceneRelations(parseSceneRelations(['let z=add($y;1)','let y=mul($x;2)','check|limit|lte($z;9)']),{x:4});assert.equal(rel.vars.z,9);assert.equal(rel.checks[0].status,'pass');assert.equal(rel.invalid,0);
rel=evaluateSceneRelations(parseSceneRelations(['let a=$b','let b=$a','let c=add($a;1)','let safe=5','let too=mul(1000000;2)','check|a|eq($a;0)','check|safe|eq($safe;5)','check|not bool|2']),{});assert.equal(rel.invalid,4);assert.equal(rel.vars.safe,5);assert.equal(rel.vars.a,undefined);assert.deepEqual(rel.checks.map(x=>x.status),['unknown','pass','unknown']);
rel=evaluateSceneRelations(parseSceneRelations(['let a=1','let a=2','let input1=3','let x=2','let scene_time=9'],['x']),{x:9});assert.equal(rel.invalid,4);assert.equal(rel.vars.a,undefined);assert.equal(rel.vars.x,9);
// Forward references, Unicode names, time, external input, shared draw/readouts/checks.
const p={label:'蓄水分配（假设）',params:['gate=2:0:10:1:分流量'],tracks:['clock=on','duration=10'],relations:['let 余量=sub($input1;$gate)','let 留存=mul($余量;$scene_progress)','check|至少保留三单位|gte($余量;3)','seek|gate|寻找最大分流附近可行点|gte($gate;5)'],objects:['rect,10,10,mul($余量;5),10,p0','rect,10,30,mul($留存;5),10,p1'],readouts:['剩余|$余量|单位','当前留存|$留存|单位'],input1:10};
assert.equal(sceneRelationFrame(p,{gate:5},5).vars.留存,2.5);
const v=renderScene(p,{params:{gate:5},time:5});assert.deepEqual(all(v,'rect').map(x=>x.props.width),[25,12.5]);assert.deepEqual(all(v,'dd').map(x=>x.children),['5 单位','2.5 单位']);assert.equal(all(v,'li')[0].props['data-status'],'pass');
const plan=parseSceneRelations(p.relations,['gate']);const seek=plan.seeks[0];const values={gate:2};assert.deepEqual(searchSceneRelation(p,values,5,seek),{kind:'found',value:5,matches:3,tested:11,uncertain:0});assert.deepEqual(values,{gate:2});
assert.equal(searchSceneRelation({...p,input1:3},values,5,seek).kind,'none');assert.equal(searchSceneRelation({...p,input1:undefined},values,5,seek).kind,'unknown');assert.equal(searchSceneRelation({...p,params:['gate=2:0:1000:1:分流']},values,5,seek).kind,'unsupported');assert.equal(searchSceneRelation({...p,tracks:['gate:0=0,10=10']},values,5,seek).kind,'unsupported');
const partial={...p,relations:['let a=if(eq($gate;0);div(1;0);1)','seek|gate|搜索|eq($a;1)']};const ps=parseSceneRelations(partial.relations,['gate']).seeks[0];assert.deepEqual(searchSceneRelation(partial,{gate:0},0,ps),{kind:'found',value:1,matches:10,tested:11,uncertain:1});
// Existing K3 derived normalization and binding are still the cross-component authority.
const doc=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{capacity:10},root:{type:'Column',derived:{limit:{op:'multiply',args:[{ref:'capacity'},{literal:2}]}},children:[{type:'Slider',props:{name:'capacity',min:5,max:20,step:1},bind:{value:{state:'capacity'}}},{type:'Scene',props:{...p,input1:undefined},bind:{input1:{expression:{ref:'limit'}}}},{type:'Metric',props:{label:'容量'},bind:{value:{expression:{ref:'limit'}}}}]}});
const index=indexComposition(doc),state=createLocalState(doc.state,undefined,undefined,{index,persist:false});const [slider,scene,metric]=doc.root.children;
const ctx={component:'Slider',visible:true,disabled:false,userInitiated:true,prop:'value',min:5,max:20,step:1};
assert.equal(dispatchBindingUpdate(slider.bind.value,15,state.viewFor(slider),ctx).ok,true);
const external=readBinding(scene.bind.input1,state.viewFor(scene));assert.equal(external,30);assert.equal(readBinding(metric.bind.value,state.viewFor(metric)),30);
assert.equal(sceneRelationFrame({...scene.props,input1:external},{gate:5},5).vars.余量,25);
assert.equal(dispatchBindingUpdate(scene.bind.input1,10,state.viewFor(scene),{...ctx,component:'Scene',prop:'input1'}).ok,false);
validateCompositionFrame(doc,{mode:'live'},state,index);assert.equal(validateCanonicalDocument(toCanonicalDocument(doc)).count,4);
console.log('PASS: named dependency graph, conditional arithmetic, unknown/cycle/overflow isolation, shared Scene frame, bounded inverse search, no mutation, K3 shared derived and canonical validation.');
// Deep dependency DAG must not depend on declaration order; shared prerequisites
// are evaluated once. The full declared-entry budget is the depth limit.
const chain=Array.from({length:50},(_,i)=>`let n${String(i).padStart(2,'0')}=${i===49?'1':`add($n${String(i+1).padStart(2,'0')};1)`}`);
const forward=evaluateSceneRelations(parseSceneRelations(chain),{}), reverse=evaluateSceneRelations(parseSceneRelations([...chain].reverse()),{});
assert.equal(forward.invalid,0);assert.equal(forward.vars.n00,50);assert.deepEqual(forward,reverse);
const expensive=Array.from({length:50},(_,i)=>`let v${String(i).padStart(2,'0')}=add(${Array.from({length:200},()=> '1').join(';')})`);
assert.deepEqual(evaluateSceneRelations(parseSceneRelations(expensive),{}),evaluateSceneRelations(parseSceneRelations([...expensive].reverse()),{}));
assert.ok(evaluateSceneRelations(parseSceneRelations(expensive),{}).invalid>0);
assert.equal(renderScene({...p,input1:undefined}).props['data-relation-unknown-count'],'1');
console.log('PASS: declaration-order independence, 50-level DAG, aggregate work cap and explicit unknown check diagnostic.');
