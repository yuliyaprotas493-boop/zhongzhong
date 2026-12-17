// Run: node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/m18-readout-guide.mjs
// This test exercises the real scope and expression engine. Browser tests handle focus and layout.
import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { dispatchBindingUpdate } from '../src/wanshi/genui/actions/index.ts';
import { readPresentationBinding, pendingAlternative } from '../src/wanshi/genui/binding/index.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { guideReadout } from '../src/wanshi/genui/renderer/readoutGuide.ts';
const lit=literal=>({literal}), ref=ref=>({ref}), op=(op,...args)=>({op,args});
const field=(type,key,label,values)=>({type,id:key,props:{label,name:key,options:values.map(([value,label])=>({value,label}))},bind:{value:{state:key}}});
const mode=field('Radio','mode','去程',[['0','休息'],['1','出行']]);
const covered=field('Select','cover','天气',[['false','晴天'],['true','雨天']]);
const extra=op('if',op('and',op('gt',ref('mode'),lit(0)),ref('cover')),lit(2),lit(0));
const amount=op('add',op('multiply',ref('mode'),lit(3)),extra);
const metric={type:'Metric',id:'amount',props:{label:'用时'},bind:{value:{expression:amount}}};
const submit={type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行程'}}};
const root={type:'Column',children:[mode,covered,metric,submit]};
const doc={schema:'wanshi-composition',version:1,state:{mode:1,cover:true},root};
normalizeCompositionSpec(doc);
const index=indexComposition(doc), state=createRoomState(index,{persist:false});
const local=state.viewFor(metric);
const choose=(n,value)=>dispatchBindingUpdate(n.bind.value,value,state.viewFor(n),{
 component:n.type,prop:'value',visible:true,disabled:false,userInitiated:true,options:n.props.options
});
function check(expected,missing,label,visible=()=>true) {
 const actual=readPresentationBinding('Metric','value',metric.bind.value,local);
 assert.equal(actual,expected);
 assert.equal(pendingAlternative(amount,local),missing);
 const views=root.children.map(node=>({props:{...node.props}}));
 views[2].props.value=actual;
 const original=views[3], scopeBefore=[state.get('mode'),state.get('cover')];
 guideReadout(root,{},views,state,index,visible);
 const box=views[3];
 const link=box===original ? undefined : box.children[0];
 if (!label) assert.ok(!link);
 else {
  assert.equal(link.type,'button');
  assert.equal(link.props.type,'button');
  assert.ok(link.props['aria-label'].includes(label));
  assert.ok(!link.props['aria-label'].includes(missing));
 }
 assert.equal(box===original ? box : box.children[1],original);
 assert.deepEqual([state.get('mode'),state.get('cover')],scopeBefore);
}
check('—','mode','去程');
check('—','mode',null,id=>id!=='mode');
check('—','mode',null,id=>id!=='amount');
assert.equal(pendingAlternative(op('or',ref('cover'),lit(true)),local),undefined);
assert.equal(pendingAlternative(op('and',ref('cover'),lit(false)),local),undefined);
assert.equal(pendingAlternative(op('if',lit(false),ref('mode'),ref('cover')),local),'cover');
assert.equal(pendingAlternative(op('eq',ref('mode'),lit('')),local),undefined);
choose(mode,'0');check(0);
choose(mode,'1');check('—','cover','天气');
choose(covered,'false');check(3);
choose(covered,'true');check(5);
console.log('PASS live missing-input labels, visibility, same action, branch-sensitive 0/false, no state write.');


// A disabled choice replaced by a bare caption used to promote the
// author's default to a constant. Keep its typed identity, not its value.
for (const type of ['Radio','Select','Segmented']) {
 for (const preset of [2, true, 'yes']) {
  const options=(typeof preset==='number' ? ['0','2'] : typeof preset==='boolean' ? ['true','false'] : ['yes','no']);
  const choice=field(type,'lane','选项',options.map((v,i)=>[v,'候选'+i]));
  for (const option of choice.props.options) option.disabled=true;
  const calc=op('if',op('eq',ref('lane'),lit(preset)),lit(10),lit(0));
  const metric={type:'Metric',props:{label:'可接人数'},bind:{value:{expression:calc}}};
  const fixed={type:'Metric',props:{label:'等候人数',value:31}};
  const gate={type:'Button',props:{label:'出发',action:{type:'submitIntent',value:'确认'}},bind:{disabled:{expression:op('eq',ref('lane'),lit(preset))}}};
  const sheet={schema:'wanshi-composition',version:1,state:{lane:preset},root:{type:'Column',children:[choice,metric,fixed,gate]}};
  normalizeCompositionSpec(sheet);
  const ix=indexComposition(sheet), localState=createRoomState(ix,{persist:false});
  validateCompositionFrame(sheet,{mode:'live'},localState,ix);
  const children=sheet.root.children;
  assert.equal(children[0].type,type==='Segmented'?'Radio':type); // Existing normalization rule.
  assert.equal(children[0].props.disabled,true);
  assert.equal(localState.get('lane'),'');
  assert.equal(readPresentationBinding('Metric','value',children[1].bind.value,localState.viewFor(children[1])),'—');
  assert.equal(children[2].props.value,31);
  assert.equal(readPresentationBinding('Button','disabled',children[3].bind.disabled,localState.viewFor(children[3])),true);
 }
}
console.log('PASS disabled numeric/boolean/text choice never becomes a constant; unrelated values preserved.');


// Wayfinding in a rich calculation is not a second submit or a second control.
{
 const initial=[state.get('mode'),state.get('cover')];
 const grid={type:'DataGrid',id:'tally',props:{}};
 const shown={type:'Metric',id:'count',props:{value:0,label:'件数'}};
 const exercise=(extra,visible=()=>true,button=submit)=>{
  const l={type:'Column',children:[mode,covered,metric,...extra,button]};
  const views=l.children.map(n=>({props:{...n.props}}));
  views[2].props.value=0;
  const original=views.at(-1),quantity=views[2];
  guideReadout(l,{},views,state,index,visible);
  const footer=views.at(-1);
  assert.equal(footer.children[1],original);
  if(footer.children[0]) {
   const up=footer.children[0], summary=views[2];
   assert.equal(up.props.type,'button');assert.equal(up.props.action,undefined);
   assert.equal(summary.children[0].children[0],quantity);
   assert.equal(summary.children[1].props.type,'button');
   assert.equal(summary.children[1].props.action,undefined);
  }
  return !!footer.children[0];
 };
 assert.equal(exercise([shown,grid]),true);
 assert.equal(exercise([shown,grid],id=>id!=='tally'),false);
 assert.equal(exercise([shown]),false);
 assert.equal(exercise([grid]),false);
 assert.deepEqual([state.get('mode'),state.get('cover')],initial);
}
console.log('PASS calculation navigation preserves original metrics, state and submit action.');
