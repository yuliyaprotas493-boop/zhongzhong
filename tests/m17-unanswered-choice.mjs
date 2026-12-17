// Run: node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/m17-unanswered-choice.mjs
import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame, evalWhen } from '../src/wanshi/genui/renderer/validation.ts';
import { readPresentationBinding, tryEvaluateExpression } from '../src/wanshi/genui/binding/index.ts';
import { currentControl } from '../src/wanshi/genui/renderer/localEdits.ts';
const ref=k=>({ref:k}),lit=literal=>({literal}),op=(op,...args)=>({op,args});
for (const type of ['Radio','Segmented','Select']) {
 const isA=op('eq',ref('tone'),lit('A')),blank=op('eq',ref('tone'),lit(''));
 const rate=op('if',isA,lit(3),lit(7));
 const total=op('multiply',ref('n'),rate);
 const forbidden=op('gt',total,lit(10));
 const doc={schema:'wanshi-composition',version:1,state:{tone:'A',n:4,optional:'',fixed:7,行动:''},root:{type:'Column',children:[
  {type,props:{label:'调式',name:'tone',options:[{label:'甲',value:'A'},{label:'乙',value:'B'}]},bind:{value:{state:'tone'}}},
  {type:'Slider',props:{label:'份数',name:'n',min:1,max:4,step:1},bind:{value:{state:'n'}}},
  {type:'Metric',props:{label:'读数'},bind:{value:{expression:total}}},
  {type:'Button',props:{label:'确定',action:{type:'submitIntent',value:'确认行动',set:{key:'行动',value:'选择'}}},bind:{disabled:{expression:forbidden}}},
  {type:'Button',props:{label:'略过',action:{type:'submitIntent',value:'确认行动',set:{key:'行动',value:'略过'}}}},
  {type:'Metric',props:{label:'事实'},bind:{value:{state:'fixed'}}},
 ]}};
 normalizeCompositionSpec(doc);
 const ix=indexComposition(doc),s=createRoomState(ix,{persist:false});
 validateCompositionFrame(doc,{mode:'live'},s,ix);
 const nodes=doc.root.children,scope=s.viewFor(nodes[2]);
 const metric=()=>readPresentationBinding('Metric','value',nodes[2].bind.value,scope);
 const disabled=i=>currentControl(doc.root,'root/'+i,s,ix,()=>true,true)?.context.disabled;
 const check=expr=>readPresentationBinding('Metric','value',{expression:expr},scope);
 assert.equal(s.get('tone'),'');assert.equal(s.get('n'),1);assert.equal(s.get('fixed'),7);
 assert.equal(metric(),'—');assert.equal(disabled(3),true);assert.equal(disabled(4),false);
 assert.equal(s.viewFor(nodes[5]).pendingChoice('tone'),false);
 assert.equal(tryEvaluateExpression(total,scope).value,7); // Raw arithmetic is not presentation or authorization.
 assert.equal(check(op('if',blank,lit('待选'),rate)),'待选');
 assert.equal(check(op('if',op('eq',lit('A'),ref('tone')),lit(1),lit(2))),'—');
 assert.equal(check(op('if',op('or',blank,isA),lit(3),lit(7))),3);
 assert.equal(check(op('if',op('and',isA,lit(false)),lit(3),lit(7))),7);
 assert.equal(check(op('if',lit(false),rate,lit(0))),0);
 assert.equal(readPresentationBinding('Metric','value',{expression:op('if',op('eq',ref('optional'),lit('A')),lit(99),lit(0))},s.roomView(ix.rooms[0].addr)),0);
 assert.equal(s.set('tone','A'),true); assert.equal(metric(),3);assert.equal(disabled(3),false);
 assert.equal(s.set('n',2),true); assert.equal(metric(),6);assert.equal(disabled(3),false);
 assert.equal(s.set('tone','B'),true); assert.equal(metric(),14);assert.equal(disabled(3),true);
 assert.equal(s.set('tone',''),true);assert.equal(metric(),'—');assert.equal(disabled(3),true);
 console.log('PASS',type,'blank, limits, changing selection, explicit guards, unrelated action, read-only values');
}
