import assert from 'node:assert/strict';
import { effect, stop } from 'vue';
import { frameText } from '../src/wanshi/genui/primitives/frameText.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { compileSignals } from '../src/wanshi/genui/renderer/sceneSignals.ts';
import { rootOverflowFields, normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';

const panel = (state, ...children) => ({schema:'wanshi-composition',version:1,state,root:{type:'Column',children}});
const scene = (...signals) => ({type:'Scene',props:{objects:['circle,5,5,1,p1'],signals}});
const value = key=>({state:key});
const metric = key => ({type:'Metric',props:{label:key},bind:{value:value(key)}});
const field = key=>({type:'Input',props:{type:'number'},bind:{value:value(key)}});
const text = key => ({type:'Text',props:{text:'阈值'},when:{op:'gte',args:[{ref:key},{literal:3}]}});
const fake = {get:k=>k==='ordinary'?13:0, has:()=>true,set:()=>{throw Error('read-only')},snapshot:()=>{throw Error('no snapshot')}};
const build = doc=>compileSignals(doc.root,indexComposition(doc),rootOverflowFields(doc));
const read = (scope,n,k)=>scope.readers.get(n)?.view(fake).get(k);

// A real overflow wrapper is a transport detail, NOT a new semantic room.
for(const key of ['first','last']){
 const producer=scene(key+'|level'), output=metric(key), t=text(key);
 const doc=panel({first:0,b:1,c:2,d:3,e:4,f:5,g:6,h:7,last:0},producer,output,t);
 normalizeCompositionSpec(doc);
 assert.ok(rootOverflowFields(doc)?.includes('last'));
 const scope=build(doc)();
 scope.sinks.get(producer).publish({level:21});
 assert.equal(read(scope,output,key),21);
 assert.equal(read(scope,t,key),21);
 assert.equal(doc.state.first,0);
 assert.equal(doc.root.children[0].state.last,0);
}
// A user-written lookalike child with its own field is NOT a transport detail.
{
 const producer=scene('depth|s'), output=metric('depth');
 const doc=panel({depth:0},{type:'Column',props:{gap:2},state:{other:0},children:[producer,output]});
 assert.equal(build(doc),undefined);
}
// Per-alias effects never invalidate the rest of the scene or the static page.
{
 const sceneA=scene('clock|$scene_time','const|distance','scope|input1'), a=metric('clock'), b=metric('const'), stray=metric('scope');
 const doc=panel({clock:0,const:0,scope:0},sceneA,a,b,stray), mount=build(doc);
 const page=mount(),other=mount();
 const s=page.sinks.get(sceneA),deltas={a:0,b:0};
 const ea=effect(()=>{read(page,a,'clock');deltas.a++});
 const eb=effect(()=>{read(page,b,'const');deltas.b++});
 for(let i=0;i<=240;i++)s.publish({scene_time:i/60,distance:12,input1:19,other:i});
 assert.equal(read(page,a,'clock'),4);
 assert.equal(read(page,b,'const'),12);
 assert.equal(read(page,stray,'scope'),null);
 assert.equal(read(other,b,'const'),null);
 assert.deepEqual(deltas,{a:242,b:2});
 const view=page.readers.get(b).view(fake);
 assert.equal(view.get('ordinary'),13);
 assert.equal(view.set('const',1),false);
 assert.deepEqual(view.snapshot(),{});
 s.publish(undefined);
 assert.equal(view.get('const'),null);
 assert.equal(page.readers.get(a).ready(),false);
 stop(ea);stop(eb);
}
// No edge to an action, input (including a late writer), or second Scene.
{
 const src=scene('clock|$scene_time'), display=metric('clock');
 const btn={type:'Button',props:{label:'查看'},bind:{disabled:{expression:{op:'eq',args:[{ref:'clock'},{literal:1}]}}}};
 const second={type:'Scene',props:{objects:['circle,5,5,1,p1']},bind:{input1:value('clock')}};
 const tagged={type:'Text',when:text('clock').when,bind:{text:value('label')}};
 const nested={type:'Button',children:[text('clock')]};
 const scope=build(panel({clock:0,label:'书'},src,display,btn,second,tagged,nested))();
 for(const n of [btn,second,tagged,nested.children[0]])assert.equal(scope.readers.get(n),undefined);
 for(const writer of [field('clock'),{type:'Button',props:{action:{type:'updateLocalState',key:'clock',value:4}}},{type:'Button',props:{action:{type:'submitIntent',set:{key:'clock',value:2},value:'确认行动'}}}]){
   assert.equal(build(panel({clock:0},src,display,writer)),undefined);
 }
 assert.equal(build(panel({clock:2},src,display)),undefined);
 const dup=build(panel({clock:0},src,display,scene('clock|other')))();
 assert.equal(dup.sinks.get(src),undefined);
 assert.equal(read(dup,display,'clock'),null);
}
// A unit binding alone cannot subscribe the value or round an unrelated
// precise number; one animated table cell cannot limit its neighbours.
{
 const src=scene('time|$scene_time'), precise=metric('precise');
 precise.bind.unit={expression:{op:'if',args:[{ref:'time'},{literal:'秒'},{literal:'分'}]}};
 const mixed={type:'DataGrid',props:{columns:['time','static','plain'],rows:[{time:{ref:'time'},static:3.14159265,plain:{ref:'precise'}}]}};
 const mounted=build(panel({time:0,precise:3.14159265},src,precise,mixed))();
 assert.equal(mounted.readers.has(precise),false);
 assert.deepEqual([...mounted.readers.get(mixed).cells[0]],['time']);
 assert.equal(frameText(34.30499999999069),'34.305');
 assert.equal(frameText(0),'0');assert.notEqual(frameText(-0.000001),'0');
}
console.log('PASS signal boundary: room, split, writer, overlays, unknowns, 241 ticks with one initial static update');
