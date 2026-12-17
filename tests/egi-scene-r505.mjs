import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sceneExpressionToString,lowerSceneAuthoringRows} from '../src/wanshi/genui/primitives/sceneAuthoring.ts';
import {sceneObjectToString} from '../src/wanshi/genui/primitives/sceneObjectCodec.ts';
import {normalizeCompositionSpec,normalizeNodeShallow} from '../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../src/wanshi/genui/renderer/validation.ts';
import {toCanonicalDocument,validateCanonicalDocument} from '../src/wanshi/inpage/canonical.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
import {solveScene} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {parseSceneRelations} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import {parseSceneParams} from '../src/wanshi/genui/primitives/sceneMath.ts';
const ref=ref=>({ref}),op=(op,...args)=>({op,args});
const legacy=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/multi-allocation.json',import.meta.url)));
const author={...legacy,params:[{name:'boats',value:3,min:0,max:10,step:1,label:'派出船只'},{name:'trip',value:2,min:1,max:4,step:1,label:'每船往返次数'}],relations:[
 {kind:'let',name:'delivered',expression:op('multiply',ref('boats'),ref('trip'),5)},
 {kind:'let',name:'crew',expression:op('multiply',ref('boats'),{literal:2})},
 {kind:'let',name:'reserve',expression:op('subtract',20,ref('crew'))},
 {kind:'let',name:'coverage',expression:op('clamp',op('divide',ref('delivered'),60),0,1)},
 {kind:'check',label:'至少送达60袋粮',expression:op('gte',ref('delivered'),60)},
 {kind:'check',label:'岸上至少保留6人',expression:op('gte',ref('reserve'),6)},
 {kind:'seek',param:'boats',label:'寻找符合两项约束的船数',expression:op('gte',ref('delivered'),60)},
 {kind:'solve',params:['boats','trip'],label:'比较运粮方案',expression:1,objective:{direction:'min',expression:ref('crew')}}
 ],readouts:[{label:'送达粮食',expression:ref('delivered'),unit:'袋'},{label:'岸上留守',expression:ref('reserve'),unit:'人'}]};
const envelope=props=>({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props}});
const norm=p=>normalizeCompositionSpec(envelope(structuredClone(p)));
const normalized=norm(author);assert.deepEqual(normalized,norm(legacy));assert.deepEqual(normalizeCompositionSpec(structuredClone(normalized)),normalized);assert.deepEqual(normalizeNodeShallow(structuredClone(envelope(author).root)),normalized.root);
validateCompositionFrame(normalized,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(normalized)).count,1);
const solve=p=>{const vars=Object.fromEntries(parseSceneParams(p.params).map(p=>[p.name,p.value]));return solveScene(p,vars,0,parseSceneRelations(p.relations,Object.keys(vars)).solves[0]);};
assert.deepEqual(solve(normalized.root.props),solve(legacy));
for(let boats=0;boats<=10;boats++)for(let trip=1;trip<=4;trip++)assert.deepEqual(renderScene(normalized.root.props,{params:{boats,trip},resourcePrefix:"test"}),renderScene(legacy,{params:{boats,trip},resourcePrefix:"test"}));
const motion={objects:[{kind:'circle',cx:50,cy:40,r:ref('r'),fill:'p1'},{kind:'polyline',points:[[10,10],[20,op('add',20,ref('r'))],[30,30]],stroke:'p2'}],params:[{name:'r',value:3,min:0,max:10,step:1}],tracks:['duration=4','clock=on',{kind:'track',param:'r',keys:[{time:0,value:2},{time:4,value:op('multiply',ref('input1'),2)}],ease:'smooth'},{kind:'cue',time:2,label:'中段'}],input1:4,readouts:[{label:'直径',expression:op('multiply',ref('r'),2)}]};
const wire={...motion,objects:['circle,50,40,$r,p1','polyline,10,10,20,add(20;$r),30,30,p2,s=p2'],params:['r=3:0:10:1:r'],tracks:['duration=4','clock=on','r:0=2,4=mul($input1;2):smooth','cue=2|中段'],readouts:['直径|mul($r;2)']};
assert.deepEqual(norm(motion),norm(wire));for(let t=0;t<=4;t+=.25)assert.deepEqual(renderScene(norm(motion).root.props,{time:t,resourcePrefix:"test"}),renderScene(wire,{time:t,resourcePrefix:"test"}));
for(const x of [op('constructor',1),op('divide',1,2,3),{ref:'__proto__'},{ref:'a',literal:1},{literal:true},op('add','1;2',3),op('add','1),circle,0,0,5,p1',2),{op:'add',args:Array(65).fill(1)}])assert.equal(sceneExpressionToString(x),null);
let deep=1;for(let i=0;i<14;i++)deep=op('neg',deep);assert.equal(sceneExpressionToString(deep),null);
const invalid=[['readouts',{label:'x|injected',expression:1}],['relations',{kind:'solve',params:['x','x'],label:'go',expression:1}],['params',{name:'a',value:9,min:0,max:1,step:1}],['tracks',{kind:'track',param:'a',keys:[{time:0,value:1},{time:2,value:'1;2'}]}],['relations',{kind:'let',name:'x',expression:1,action:'submitIntent'}]];
for(const [field,row]of invalid){assert.equal(lowerSceneAuthoringRows(field,[row]),null);const p=norm({objects:['circle,50,40,2,p1'],[field]:[row]});assert.equal(p.root.props[field],undefined,field);validateCompositionFrame(p,{mode:'live'});}
assert.equal(lowerSceneAuthoringRows('readouts',Array(13).fill({label:'x',expression:1})),null);assert.equal(sceneObjectToString({kind:'circle',cx:50,cy:40,r:{ref:'x',state:'other'}}),null);
// No implicit external state reading: an unresolved local ref stays unknown.
const missing=norm({objects:['circle,50,40,2,p1'],readouts:[{label:'missing',expression:ref('outside')}]});assert.equal(renderScene(missing.root.props).children.flat(Infinity).filter(Boolean).some(x=>x.type==='dl'&&JSON.stringify(x).includes('无法计算')),true);
console.log('PASS R5.05: exact canonical lowering, shallow/full parity, 44 parameter frames, 17 motion frames, solve parity, atomic rejection, local scope, legacy string compatibility.');
