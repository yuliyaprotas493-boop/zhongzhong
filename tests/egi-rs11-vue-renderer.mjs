// Actual Vue scheduler, actual renderer/primitives, deterministic in-memory host.
// This is not DOM, browser paint, or WASM performance evidence.
import assert from 'node:assert/strict';
import {createRenderer,nextTick} from 'vue';
import {renderComposition} from '../src/wanshi/genui/renderer/index.ts';
import {parseAssistantV2Compositions} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';
import {EGI_PRESENTATION_KEY} from '../src/wanshi/core/experiment/egiSupply.ts';
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const hostNode=(tag,text='')=>({tag,text,props:{},children:[],parent:null});
const detach=n=>{if(n.parent){const i=n.parent.children.indexOf(n);assert.ok(i>=0);n.parent.children.splice(i,1);n.parent=null;}};
function host(){return createRenderer({createElement:tag=>hostNode(tag),createText:t=>hostNode('#text',t),createComment:t=>hostNode('#comment',t),setText:(n,t)=>{n.text=t;},setElementText:(n,t)=>{for(const c of n.children)c.parent=null;n.children=[];n.text=t;},parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]??null,insert(n,p,a=null){detach(n);const i=a===null?p.children.length:p.children.indexOf(a);assert.ok(i>=0);p.children.splice(i,0,n);n.parent=p;},remove:detach,patchProp(n,k,old,v){if(v==null)delete n.props[k];else n.props[k]=v;},setScopeId(n,id){n.props[id]='';}});}
const all=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>all(c,p))];
const text=n=>n.tag==='#comment'?'':n.text+n.children.map(text).join('');
const cls=(n,c)=>String(n.props.class??'').split(/\s+/).includes(c);
const metric=n=>all(n,v=>cls(v,'g-metric-value'));
const ref=ref=>({ref}),lit=literal=>({literal}),op=(op,...args)=>({op,args});
function doc(){return {schema:'wanshi-composition',version:1,state:{x:2,y:7},root:{type:'Column',children:[
 {type:'Metric',id:'xMetric',props:{label:'甲'},bind:{value:{expression:op('divide',lit(20),ref('x'))}}},
 {type:'Metric',id:'yMetric',props:{label:'乙'},bind:{value:{expression:ref('y')}}},
 {type:'Button',id:'localButton',props:{label:'改数',action:{type:'updateLocalState',key:'x',value:5}}},
 {type:'Button',id:'submitButton',props:{label:'提交',action:{type:'submitIntent',value:'Confirm'}}}
]}};}
function mount(value,incrementalPresentation){const root=hostNode('root'),intents=[],mounted=[],updated=[];
 const result=renderComposition(value,'原文回退',{mode:'live',incrementalPresentation,allowedIntents:['Confirm'],isVisible:()=>true,onIntent:i=>intents.push(i)});assert.ok(result.ok,result.errors?.join(';'));
 const app=host().createApp({render:()=>result.vnode});app.mixin({mounted(){mounted.push(this.$options.name);},beforeUpdate(){updated.push(this.$options.name);}});app.mount(root);
 return {root,intents,mounted,updated,result,app};}
const a=mount(freeze(doc()),false),b=mount(freeze(doc()),true);
assert.equal(b.mounted.filter(n=>n==='GenuiIncrementalLeaf').length,2);assert.equal(a.mounted.filter(n=>n==='GenuiIncrementalLeaf').length,0);
function equal(){assert.equal(text(a.root),text(b.root));}
function write(k,v){assert.ok(a.result.state.set(k,v));assert.ok(b.result.state.set(k,v));}
const click=(m,label)=>all(m.root,n=>n.tag==='button'&&text(n).includes(label))[0].props.onClick;
equal();const untouched=metric(b.root)[1];b.updated.length=0;
write('x',4);write('x',5);await nextTick();equal();assert.equal(metric(b.root)[1],untouched);assert.equal(b.updated.filter(n=>n==='GenuiIncrementalLeaf').length,1);assert.equal(b.updated.filter(n=>n==='GenuiBoundComposition').length,0);
b.updated.length=0;write('x',5);await nextTick();equal();assert.equal(b.updated.filter(n=>n==='GenuiIncrementalLeaf').length,0);
click(a,'改数')();click(b,'改数')();await nextTick();equal();assert.equal(b.result.state.get('x'),5);
const stale=click(b,'提交');click(a,'提交')();stale();assert.deepEqual(a.intents,['Confirm']);assert.deepEqual(b.intents,['Confirm']);
// Invalid input must preserve the entire last validated frame, not display
// protocol text or clear a single value. Both paths must reject stale intent.
const prior = text(b.root), kept = metric(b.root)[0];
assert.deepEqual(metric(b.root).map(text), ['4','7']);
write('x',0);stale();assert.deepEqual(b.intents,['Confirm']);await nextTick();equal();assert.equal(text(b.root),prior);assert.equal(metric(b.root)[0],kept);assert.deepEqual(metric(a.root).map(text),['4','7']);stale();assert.deepEqual(b.intents,['Confirm']);
write('y',99);await nextTick();equal();assert.equal(text(b.root),prior);write('x',4);await nextTick();equal();assert.deepEqual(metric(b.root).map(text),['5','99']);stale();assert.deepEqual(b.intents,['Confirm']);click(b,'提交')();assert.deepEqual(b.intents,['Confirm','Confirm']);
const late=click(b,'提交');a.app.unmount();b.app.unmount();assert.ok(b.result.session.destroyed);late();assert.deepEqual(b.intents,['Confirm','Confirm']);b.result.state.set('x',6);await nextTick();assert.equal(text(b.root),'');
// A retained published VNode can be mounted again by the reading host.
// The new instance must accept current events but never revive the old lease.
for(const incremental of [false,true]){
 const original=mount(freeze(doc()),incremental),oldClick=click(original,'提交');
 original.result.state.set('x',4);await nextTick();original.app.unmount();
 const root=hostNode('root'),app=host().createApp({render:()=>original.result.vnode});app.mount(root);await nextTick();
 assert.equal(original.result.state.get('x'),4);oldClick();assert.deepEqual(original.intents,[]);
 const freshClick=click({root},'提交');freshClick();assert.deepEqual(original.intents,['Confirm']);
 app.unmount();freshClick();assert.deepEqual(original.intents,['Confirm']);
}
// Mutable documents and direct control bindings must stay on legacy renderer.
const mutable=mount(doc(),true);assert.ok(!mutable.mounted.includes('GenuiIncrementalLeaf'));mutable.app.unmount();
const direct=doc();direct.root.children[0].bind.value={state:'x'};const fallback=mount(freeze(direct),true);assert.ok(!fallback.mounted.includes('GenuiIncrementalLeaf'));fallback.app.unmount();
// Real completed-message path, independent setting and actual Vue host.
const previousStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
const localStore=new Map();const store={getItem:k=>localStore.get(k)??null,setItem:(k,v)=>localStore.set(k,v),removeItem:k=>localStore.delete(k)};
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:store});
try{
 const value=doc();value.root.children.pop(); // No host intent needed for this fixture.
 const content=['```wanshi-ui',JSON.stringify(value),'```',''].join('\n');
 function mountMessage(enabled,mode='live'){
  store.setItem(EGI_PRESENTATION_KEY,enabled?'1':'0');
  const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content,compositions:[{validated:true,at:1}]}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
  const parsed=parseAssistantV2Compositions(content,newCtx(state,0),{save:{id:'rs13',state},genre:'wuxia',messageId:'0',mode,storage:store,isVisible:()=>true});
  assert.equal(parsed.failed,false,JSON.stringify(parsed.compositions.map(p=>p.errors)));const part=parsed.compositions[0];assert.equal(part.kind,'composition');assert.equal(Object.isFrozen(part.spec),false);assert.equal(state.messages[0].content,content);
  const mounted=[],root=hostNode('root'),app=host().createApp({render:()=>part.vnode});app.mixin({mounted(){mounted.push(this.$options.name);}});app.mount(root);const result={text:text(root),count:mounted.filter(n=>n==='GenuiIncrementalLeaf').length};app.unmount();return result;
 }
 const off=mountMessage(false),on=mountMessage(true),replay=mountMessage(true,'replay');assert.equal(off.count,0);assert.equal(on.count,2);assert.equal(replay.count,0);assert.equal(off.text,on.text);
}finally{if(previousStorage)Object.defineProperty(globalThis,'localStorage',previousStorage);else delete globalThis.localStorage;}

// Exercise real Vue activation; no provider and no artistic score. Root fields
// beyond the original limit must stay usable without flattening nearby rooms.
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {analyzeLifeSubmission,lifeSubmissionSnapshot} from '../src/wanshi/genui/renderer/submission.ts';
import {lifeIntentText} from '../src/wanshi/genui/lifeIntent.ts';
{
 const field=(key,other={})=>({type:'Input',id:key,props:{name:key,label:key},bind:{value:{state:key}},...other});
 const btn=(label,action)=>({type:'Button',props:{label,action}});
 const submit=(label,value,choice)=>btn(label,{type:'submitIntent',value,set:{key:'选项',value:choice}});
 const make=pick=>normalizeCompositionSpec({schema:'wanshi-composition',version:1,
  state:{款识:'',未公开:'旧档',停用:false,备份:'',甲:'',乙:'',丙:'',丁:'',题名:'',未显:'',停用栏:'',未授权:'',选项:'',...(pick?{行动:''}:{})},
  root:{type:'Column',children:[
   field('款识'),field('题名'),{type:'Column',when:lit(false),children:[field('未显')]},
   field('停用栏',{props:{name:'停用栏',disabled:true}}),field('未授权'),
   {type:'Column',state:{私有:''},children:[field('私有')]},
   ...(pick ? [btn('挑选',{type:'updateLocalState',key:'行动',value:'往南'}),submit('盖印','确认行动','邮戳')] :
              [submit('落笔','提笔写信','近岸'),submit('递出','托人带信','远岭')])
  ]}});
 for(const pick of [false,true]){
  const spec=make(pick),root=hostNode('root'),seen=[];
  const result=renderComposition(spec,'fallback',{mode:'live',isVisible:id=>id!=='未授权',allowedIntents:['确认行动'],onIntent:intent=>{
   assert.equal(intent,'确认行动');seen.push(lifeIntentText(lifeSubmissionSnapshot(spec,result.state)));
  }});
  assert.ok(result.ok,result.errors?.join(';'));const app=host().createApp({render:()=>result.vnode});app.mount(root);
  const {state}=result;assert.equal(analyzeLifeSubmission(spec,state).disableSubmit,false);
  assert.equal(lifeIntentText(lifeSubmissionSnapshot(spec,state)),'');
  for(const key of ['款识','题名','未显','停用栏','未授权','私有']){
    const node=(()=>{const visit=n=>n.id===key?n:n.children?.map(visit).find(Boolean);return visit(spec.root)})();
    assert.ok(state.viewFor(node).set(key,key+'值'));
  }
  await nextTick();
  if(pick){
   assert.equal(analyzeLifeSubmission(spec,state).canSubmit,false);click({root},'挑选')();await nextTick();
   assert.equal(analyzeLifeSubmission(spec,state).canSubmit,true);assert.deepEqual(seen,[]);click({root},'盖印')();
   assert.deepEqual(seen,['往南\n款识：款识值\n题名：题名值\n选项：邮戳']);
  }else{
   click({root},'落笔')();click({root},'递出')();
   assert.deepEqual(seen,['提笔写信\n款识：款识值\n题名：题名值\n选项：近岸','托人带信\n款识：款识值\n题名：题名值\n选项：远岭']);
  }
  app.unmount();assert.equal(lifeIntentText(lifeSubmissionSnapshot(spec,state)),'');
 }
}
console.log(JSON.stringify({mode:'REAL_VUE_CUSTOM_HOST',localLeafUpdate:true,unchangedHostIdentity:true,batchedWrites:true,invalidRollback:true,recovery:true,staleIntentRejected:true,unmount:true,legacyFallback:true,completedMessageHost:true,sameTurnStaleRejected:true}));


// Actual registration path. A reversible local step reads the original pair,
// never whichever side was assigned first. No callbacks see half a move.
import {PendingEdits} from '../src/wanshi/genui/renderer/localEdits.ts';
import {MAX_LOCAL_UPDATES} from '../src/wanshi/genui/schema/composition.ts';
import {prepareStep} from '../src/wanshi/genui/actions/step.ts';
{
 const stat=(key,id=key)=>({type:'Metric',id,props:{label:id},bind:{value:{state:key}}});
 const act=(id,set,extra={})=>({type:'Button',id,props:{label:id,action:{type:'updateLocalState',set}},...extra});
 const field=(key,expression)=>({key,expression});
 const button=(root,label)=>all(root,n=>n.tag==='button'&&text(n)===label)[0];
 const move=[
  field('x',ref('y')),field('y',op('add',ref('x'),lit(1))),
  field('scratch',op('add',ref('scratch'),lit(1))),
  field('lock',op('gte',ref('scratch'),lit(2)))];
 const source=()=>normalizeCompositionSpec({schema:'wanshi-composition',version:1,
  state:{x:2,y:5,scratch:0,lock:false,z:0},
  root:{type:'Column',id:'testbed',children:[
   stat('x'),stat('y'),{...stat('scratch'),when:lit(false)},
   act('step',move,{bind:{disabled:{state:'lock'}}}),
   act('mixed',[field('x',lit(8)),field('y',lit('wrong'))]),
   act('input',[field('x',lit(9)),field('z',lit(1))]),
   act('bad',[field('x',lit(9)),field('y',ref('missing'))]),
   act('phase',[field('x',lit(1)),field('行动',lit(1))]),
   act('ratio',[field('x',op('divide',lit(24),ref('z')))]),
   {type:'Slider',id:'tracker',props:{name:'z',min:0,max:8,step:1},bind:{value:{state:'z'}}},
   {type:'Column',id:'hiddenbox',state:{privateN:1},children:[act('privateLeak',[field('x',ref('privateN'))])]},
   {type:'Button',id:'ok',props:{label:'confirm',action:{type:'submitIntent',value:'交付'}}}
  ]}});
 const gate=(spec,runtime={})=>{
  const root=hostNode('root'),seen=[];
  const result=renderComposition(spec,'raw',{mode:'live',isVisible:()=>true,
   allowedIntents:['确认行动'],onIntent:()=>seen.push(lifeSubmissionSnapshot(spec,result.state)),...runtime});
  assert.ok(result.ok,result.errors?.join(';'));const app=host().createApp({render:()=>result.vnode});app.mount(root);
  return {app,root,seen,state:result.state,close:()=>app.unmount()};
 };
 const spec=source(),c=gate(spec);
 assert.ok(!button(c.root,'step').props.disabled);
 for(const id of ['mixed','input','bad','phase','privateLeak','ratio']){
  const control=button(c.root,id);assert.ok(!control||control.props.disabled,id);
  control?.props.onClick?.();assert.equal(c.state.get('x'),2,id);
 }
 const frames=[]; const unsub=c.state.onSnapshotChange(()=>frames.push([c.state.get('x'),c.state.get('y')]));
 const press=button(c.root,'step').props.onClick;
 for(let i=0;i<4;i++) press();
 await nextTick();
 assert.deepEqual(frames,[[5,3],[3,6],[6,4]]);
 assert.ok(button(c.root,'step').props.disabled);assert.deepEqual(c.seen,[]);
 unsub();
 button(c.root,'confirm').props.onClick();
 assert.deepEqual({...c.seen[0]},{x:6,y:4,z:0,行动:'交付'});
 c.close();press();assert.equal(c.state.get('x'),6);
 const clean=source(),hold=new PendingEdits(JSON.stringify(clean),clean,()=>true);
 const a=gate(clean,{pendingEdits:hold});
 for(let i=0;i<3;i++) {button(a.root,'step').props.onClick();await nextTick();}
 assert.equal(a.state.get('x'),6);assert.ok(button(a.root,'confirm').props.disabled);
 const b=gate(source(),{acceptEdits:hold,scope:{saveId:'example',messageId:'panel',fenceIndex:0}});assert.ok(hold.close(true));await nextTick();
 assert.equal(b.state.get('x'),6);assert.equal(b.state.get('y'),4);assert.equal(b.state.get('lock'),true);
 assert.ok(button(b.root,'step').props.disabled);assert.deepEqual(b.seen,[]);a.close();b.close();
 const blocked=gate(source(),{mode:'replay'});
 assert.ok(button(blocked.root,'step').props.disabled);blocked.close();
 for(const set of [[],[move[0],move[0]],[field('constructor',lit(1))],[field('行动',lit(0))],Array.from({length:MAX_LOCAL_UPDATES+1},(_,i)=>field('i'+i,lit(3)))]){
  assert.equal(prepareStep({type:'updateLocalState',set}),undefined);
 }
}
console.log('Local step: single-publication, same snapshot, no child-private writes, held edits, explicit confirmation PASS');
