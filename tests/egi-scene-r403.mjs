// Integration through the existing canonical validator, scoped room and action gate.
// Run with installed Vue using the same TS loader as other EGI tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scenePath, sceneArrow } from '../src/wanshi/genui/primitives/sceneGeometry.ts';
import { sceneObjectToString } from '../src/wanshi/genui/primitives/sceneObjectCodec.ts';
import { renderScene } from '../src/wanshi/genui/primitives/sceneView.ts';
import { scenePaintBounds } from '../src/wanshi/genui/primitives/sceneViewport.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createLocalState } from '../src/wanshi/genui/state/index.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { dispatchBindingUpdate } from '../src/wanshi/genui/actions/index.ts';
import { readBinding } from '../src/wanshi/genui/binding/index.ts';
import { toCanonicalDocument, validateCanonicalDocument } from '../src/wanshi/inpage/canonical.ts';
const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];
assert.equal(scenePath('M 10 10|Q 20 $input1 50 20|Z',{input1:30}),'M10 10 Q20 30 50 20 Z');
for(const d of ['M 0 0|Z','L 2 2|Z','M 1 2|A 2 3','M 0 0|L $missing 4','M 0 0|L 999 4','M 0 0|L 2 3 onclick=evil','M 0 0|L 1 2|Z|L 3 4'])assert.equal(scenePath(d,{}),null,d);
assert.equal(sceneArrow([10,10,10,10]),null);
assert.equal(sceneObjectToString({kind:'path',d:'M 0 0|L 5 5',stroke:'p1'}),'path,M 0 0|L 5 5,none,s=p1');
const scene={type:'Scene',props:{label:'覆盖试验（假设）',objects:[
 'path,M 10 40|Q 50 sub(40;$input1) 90 40|L 90 50|Q 50 add(50;$input1) 10 50|Z,p2,fo=.2,s=p2,w=1',
 'arrow,10,40,add(10;$input1),40,p0,w=1.2',
 'polyline,10,60,50,55,90,60,p1,dash=2:1',
 'circle,50,40,div($input1;2),none,s=p3,rot=$input2:50:40',
 'rect,42,32,16,16,p0,round=3,o=div($input1;50)',
 'textc,50,75,4,currentColor,覆盖范围'
],readouts:['覆盖|$input1|步','角度|$input2|度']},bind:{input1:{state:'range'},input2:{expression:{op:'multiply',args:[{ref:'range'},{literal:2}]}}}};
const input={schema:'wanshi-composition',version:1,state:{range:20},root:{type:'Column',children:[{type:'Slider',props:{min:10,max:40,step:1,label:'覆盖'},bind:{value:{state:'range'}}},scene,{type:'Metric',props:{label:'覆盖'},bind:{value:{state:'range'}}}]}};
const doc=normalizeCompositionSpec(input);
assert.equal(validateCanonicalDocument(toCanonicalDocument(doc)).count,4);
const index=indexComposition(doc), state=createLocalState(doc.state,undefined,undefined,{index,persist:false});
const [slider,shape,metric]=doc.root.children;
const propsOf=n=>({...n.props,...Object.fromEntries(Object.entries(n.bind??{}).map(([k,b])=>[k,readBinding(b,state.viewFor(n))]))});
const context={component:'Slider',visible:true,disabled:false,userInitiated:true,prop:'value',min:10,max:40,step:1};
for(const range of [20,30,40,10]){
 assert.equal(dispatchBindingUpdate(slider.bind.value,range,state.viewFor(slider),context).ok,true);
 validateCompositionFrame(doc,{mode:'live'},state,index);
 const props=propsOf(shape),v=renderScene(props);
 assert.equal(v.props['data-invalid-count'],undefined);
 assert.equal(all(v,'path')[0].props.d,`M10 40 Q50 ${40-range} 90 40 L90 50 Q50 ${50+range} 10 50 Z`);
 assert.equal(all(v,'path')[0].props['fill-opacity'],.2);
 assert.equal(all(v,'circle')[0].props.r,range/2);
 assert.equal(all(v,'circle')[0].props.transform,`rotate(${range*2} 50 40)`);
 assert.equal(all(v,'polyline')[0].props['stroke-dasharray'],'2 1');
 assert.equal(all(v,'rect')[0].props.rx,3);
 assert.equal(all(v,'rect')[0].props.opacity,range/50);
 assert.equal(all(v,'text')[0].props['text-anchor'],'middle');
 assert.deepEqual(all(v,'dd').map(n=>n.children),[`${range} 步`,`${range*2} 度`]);
 assert.equal(propsOf(metric).value,range);
}
assert.equal(dispatchBindingUpdate(shape.bind.input1,30,state.viewFor(shape),{...context,component:'Scene',prop:'input1'}).ok,false);
assert.equal(dispatchBindingUpdate(slider.bind.value,50,state.viewFor(slider),context).ok,false);
assert.equal(propsOf(metric).value,10);
assert.equal(scenePaintBounds('circle',{cx:50,cy:40,r:10,fill:'red','fill-opacity':0}),null);
const mixed=renderScene({objects:['circle,50,40,10,p0','circle,160,120,10,p1']},{onFit:()=>{}});
assert.ok(all(mixed,'button').some(b=>b.children==='显示完整图形'));
const fixture=normalizeCompositionSpec(JSON.parse(readFileSync(new URL('./fixtures/egi-r4/sluice-composition.json',import.meta.url),'utf8')));
const fixtureIndex=indexComposition(fixture), fixtureState=createLocalState(fixture.state,undefined,undefined,{index:fixtureIndex,persist:false});
validateCompositionFrame(fixture,{mode:'live'},fixtureState,fixtureIndex);
assert.equal(validateCanonicalDocument(toCanonicalDocument(fixture)).count,5);
const fixtureScene=fixture.root.children[1];
const fixtureProps={...fixtureScene.props,...Object.fromEntries(Object.entries(fixtureScene.bind).map(([k,b])=>[k,readBinding(b,fixtureState.viewFor(fixtureScene))]))};
assert.equal(renderScene(fixtureProps).props['data-invalid-count'],undefined);
console.log('PASS: canonical normalization, K3 room binding and authorized Slider update, read-only Scene, shared Metric, curves/arrow/style/readouts, invalid geometry and partial clipping.');
