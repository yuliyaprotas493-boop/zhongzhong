// Actual Vue renderer + production parser/renderer, deterministic in-memory DOM.
// Browser geometry/gestures are independently covered by the geometry and touch gates.
import assert from 'node:assert/strict';
import { createRenderer, h, nextTick, shallowRef } from 'vue';
import { renderComposition, previewSurface } from '../src/wanshi/genui/renderer/index.ts';
import { GenuiMessageStream, parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';

const nodes = (n,p) => [ ...(p(n) ? [n] : []), ...n.children.flatMap(c=>nodes(c,p)) ];
const clazz = (n,c) => String(n.props.class??'').split(/[\s,]+/).includes(c);
const by = (n,c) => nodes(n,v=>clazz(v,c));
const str = n => n.tag==='#comment' ? '' : n.text+n.children.map(str).join('');
function pick(a,description){ assert.equal(a.length,1,description); return a[0]; }
const view = {matchMedia:()=>({matches:false}),addEventListener(){},removeEventListener(){}};
const hostEl = (tag,text='') => ({
 tag,text,parent:null,children:[],props:{},style:{},dataset:{},ownerDocument:{defaultView:view},
 get isConnected(){return this.tag==='root'||!!this.parent?.isConnected;},
 get disabled(){return this.props.disabled===true;},
 get valueAsNumber(){return this.value;},
 closest(q){if(q!=='[inert]')return null;for(let n=this;n;n=n.parent)if(n.props.inert===true)return n;return null;},
 getScreenCTM(){return {inverse:()=>({a:.5,b:0,c:0,d:.5,e:-5,f:-10})};},
 addEventListener(){}, removeEventListener(){},setPointerCapture(id){this.pointer=id;},
 releasePointerCapture(id){if(this.pointer===id)this.pointer=undefined;},
});
const detach=n=>{if(n.parent){const pos=n.parent.children.indexOf(n);assert.ok(pos>=0);n.parent.children.splice(pos,1);n.parent=null;}};
const vue=createRenderer({
 createElement:t=>hostEl(t),createText:t=>hostEl('#text',t),createComment:t=>hostEl('#comment',t),
 setText:(n,t)=>{n.text=t;},setElementText:(n,t)=>{for(const c of n.children)c.parent=null;n.text=t;n.children=[];},
 patchProp:(n,k,_,v)=>{if(v==null)delete n.props[k];else n.props[k]=v;},
 insert:(n,p,a)=>{detach(n);const i=a?p.children.indexOf(a):p.children.length;assert.ok(i>=0);p.children.splice(i,0,n);n.parent=p;},
 remove:detach,parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]??null,
});
const deferred=new Map();let tick=0, requests=0;
globalThis.__RUST_GENUI_ENABLED__=false;
globalThis.window=view;
globalThis.document={hidden:false,addEventListener(){},removeEventListener(){}};
globalThis.requestAnimationFrame=f=>{deferred.set(++tick,f);return tick;};
globalThis.cancelAnimationFrame=i=>deferred.delete(i);
globalThis.fetch=()=>{requests++;throw Error('scene experiment attempted an outbound request');};
const warnings=[], errors=[], intents=[];let writes=0, id=0;
const storage={getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++};
const flush=async()=>{for(let i=0;i<4;i++)await nextTick();};
const raw=value=>'\x60\x60\x60wanshi-ui\n'+JSON.stringify(value)+'\n\x60\x60\x60\n';
const state=(content='',phase='life',message={})=>({
 phase,genre:'wuxia',step:1,character:{姓名:'陆青'},stats:{health:50,wealth:25},
 messages:content?[{role:'assistant',protocol:2,wireFraming:2,wireNormalization:1,content,...message}]:[],
 decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}},
});
const host=(world,mode='live',visible=true)=>({
 save:{id:'m9-wipe-gate-'+(++id),state:world},genre:'wuxia',messageId:'0',mode,storage,
 isVisible:()=>visible,onIntent:x=>intents.push(x),
});
function compile(content,{phase='life', mode='live', visible=true, message={}, morph}={}){
 const input=typeof content==='string'?content:raw(content);
 const world=state(input,phase,message), before=JSON.stringify(world);
 const r=parseAssistantV2Compositions(input,newCtx(world,0),host(world,mode,visible),true,morph);
 return {part:r.compositions.find(p=>p.kind==='composition'),fail:r.failed,
  unchanged(){assert.equal(JSON.stringify(world),before,'story/save did not change');}};
}
const plan=(key,caption,start,over={},bind)=>({
 type:'Scene',id:key,
 props:{label:caption,wipe:'cut,偏冷,偏暖',framing:'content',
  params:['cut='+start+':0:100:5:对照比例','y=15:0:80:5:独立量'],
  objects:['group','rect,0,0,100,80,p1','end','group','rect,0,0,100,80,p2','end'],
  readouts:['当前比例|$cut|%'],...over},...(bind?{bind}:{}),
});
const doc=(...children)=>({schema:'wanshi-composition',version:1,state:{feedValue:0,externalValue:20,authority:100,cropSpec:'cut,甲,乙'},root:{type:'Column',id:'palette',children}});
const twin=doc(plan('cold','第一张',35,{signals:['feedValue|cut']}),plan('warm','第二张',65),{
 type:'Metric',id:'signal',props:{label:'只读处'},bind:{value:{state:'feedValue'}}
});
const selected=shallowRef(null), root=hostEl('root');
const app=vue.createApp({render:()=>h('main',[selected.value?h('section',{key:selected.value.key,inert:selected.value.inert===true},[selected.value.part.vnode]):null])});
app.config.errorHandler=e=>errors.push(String(e));
app.config.warnHandler=(msg,instance,trace)=>warnings.push({message:String(msg),component:instance?.$options?.name??null,trace:String(trace??'')});
app.mount(root);
let serial=0;
const show=async(part,key=++serial,inert=false)=>{assert.ok(part?.vnode,'production composition must have a vnode');selected.value={part,key,inert};await flush();};
const wraps=()=>by(root,'g-scene-wrap');
const grip=n=>pick(by(n,'g-scene-wipe-grip'),'unique divider hit target');
const slider=(n, label='对照比例')=>pick(nodes(n,x=>x.tag==='input'&&x.props['aria-label']===label),label);
const out=n=>str(pick(nodes(n,x=>x.tag==='dd'),'one readout'));
const value=n=>slider(n).props.value;
const marker=n=>by(n,'g-scene-wipe-marker')[0];
const rectFor=(n,layer)=>{
 const g=pick(by(n,'g-scene-wipe-'+layer),'clipped '+layer);
 const id=String(g.props['clip-path']).slice(5,-1);
 return pick(nodes(n,x=>x.tag==='clipPath'&&x.props.id===id),'own clip resource').children[0].props;
};
const check=(n,at,left='偏冷',right='偏暖')=>{
 assert.equal(value(n),at);
 assert.equal(out(n),at+' %');
 assert.equal(pick(nodes(n,x=>x.tag==='svg'),'single view').props.viewBox,'0 0 100 80');
 const a=rectFor(n,'left'),b=rectFor(n,'right');
 assert.deepEqual([a.x,a.width,a.height,b.x,b.width,b.height],[0,at,80,at,100-at,80]);
 assert.equal(str(pick(by(n,'g-scene-wipe-key'),'comparison key')),left+right);
};
const input=async(n,v)=>{n.value=v;n.props.onInput({target:n});await flush();};
const ev=(n,x,y=40,id=1)=>({currentTarget:n,button:0,isPrimary:true,pointerId:id,clientX:10+2*x,clientY:20+2*y,cancelable:true,preventDefault(){}});
const drag=async(n,from,to)=>{n.props.onPointerdown(ev(n,from));n.props.onPointerup(ev(n,to));await flush();};
const asserts=[];
const test=async(name,check)=>{try{await check();asserts.push([name,true]);}catch(error){asserts.push([name,false,String(error)]);}};
await test('real production live: neighbour, graph, range, publication and no write',async()=>{
 const data=compile(twin);await show(data.part);
 const [a,b]=wraps();
 assert.equal(wraps().length,2);check(a,35);check(b,65);
 assert.notEqual(by(a,'g-scene-wipe-left')[0].props['clip-path'],by(b,'g-scene-wipe-left')[0].props['clip-path']);
 const metric=()=>str(pick(by(root,'g-metric-value'),'read-only metric'));
 assert.equal(metric(),'35');
 await drag(grip(a),35,58);check(a,60);check(b,65);assert.equal(metric(),'60');
 assert.equal(marker(a).props['data-share'],60);
 assert.equal(slider(a).props['aria-valuetext'],'偏冷 60%，偏暖 40%');
 await input(slider(b),25);check(a,60);check(b,25);assert.equal(metric(),'60');
 await drag(grip(a),60,-4);check(a,0);
 assert.equal(by(a,'g-scene-wipe-left')[0].props['aria-hidden'],'true');
 await input(slider(a),100);check(a,100);
 assert.equal(by(a,'g-scene-wipe-right')[0].props['aria-hidden'],'true');assert.equal(metric(),'100');
 assert.equal(data.part.state.get('feedValue'),0);
 assert.equal(data.part.state.get('authority'),100);
 data.unchanged();
});

for(const [what,options] of [
 ['creation',{phase:'character'}],['history',{mode:'replay'}],['silent',{message:{silent:true}}],['hidden',{visible:false}]
])await test('static permission '+what,async()=>{
 const data=compile(twin,options);await show(data.part);
 for(const [index,n] of wraps().entries()){
  const at=index?65:35;check(n,at);
  assert.equal(by(n,'g-scene-wipe-grip').length,0,what);
  const range=slider(n);assert.equal(range.props.disabled,true,what);
  await input(range,95);check(n,at);
 }
 data.unchanged();
});
await test('component-preview never receives draggable authority',async()=>{
 const part=previewSurface()(twin);assert.ok(part.ok,part.errors?.join(';'));
 await show(part);const [n]=wraps();check(n,35);
 assert.equal(by(n,'g-scene-wipe-grip').length,0);assert.equal(slider(n).props.disabled,true);
});
await test('auth is not a model attribute or a binding',async()=>{
 const fake=doc(plan('cold','伪造',35,{wipeLive:true,sceneExploration:true}));
 // Both outcomes are safe: schema can reject forged fields or retain plain static content.
 const rendered=renderComposition(fake,'伪造',{mode:'replay',sceneExploration:true,isVisible:()=>true});
 if(rendered.ok){await show(rendered);assert.equal(by(root,'g-scene-wipe-grip').length,0);}
 const injected=doc(plan('cold','伪造绑定',35,{}, {wipe:{state:'cropSpec'}}));
 const data=compile(injected);if(data.part){await show(data.part);assert.equal(by(root,'g-scene-wipe-grip').length,0);}
 data.unchanged();
});
const bad=[
 ['external',{wipe:'input1,甲,乙',params:['input1=40:0:100:5:假参数']},{input1:{state:'externalValue'}}],
 ['clock',{wipe:'scene_time,甲,乙',params:['scene_time=40:0:100:5:假参数']}],
 ['track',{tracks:['cut:0=0,2=100']}],
 ['handle',{handles:['cut|y|移动点']}],
 ['spot',{spots:['cut,10,35,35,甲','cut,90,70,70,乙']}],
 ['duplicate',{params:['cut=40:0:100:5:首份','cut=45:0:100:5:第二份']}],
];
for(const [name,props,bind] of bad)await test('invalid split plus valid neighbour '+name,async()=>{
 const data=compile(doc(plan('cold','不合规',35,props,bind),plan('warm','仍可操作',65)));
 await show(data.part);const [a,b]=wraps();
 assert.equal(by(a,'g-scene-wipe-grip').length,0);
 assert.equal(by(a,'g-scene-wipe-key').length,0);
 assert.equal(by(a,'g-scene-wipe-left').length,0);
 await input(slider(b),75);check(b,75);data.unchanged();
});
await test('refused stale pointer, after hiding and after unmount',async()=>{
 const first=compile(doc(plan('cold','首图',35)));
 await show(first.part);
 const [a]=wraps(), old=grip(a), range=slider(a), pointerup=old.props.onPointerup;
 old.props.onPointerdown(ev(old,35));assert.equal(old.pointer,1);
 const hidden=compile(doc(plan('cold','首图',35)),{visible:false});
 await show(hidden.part);
 pointerup(ev(old,85));await input(range,90);
 check(wraps()[0],35);assert.equal(old.pointer,undefined);
 assert.ok(!old.isConnected);
 first.unchanged();hidden.unchanged();
});

const single=doc(plan('imprint','相同画布',35));
function incoming({phase='life',allow=true}={}){
 const world=state('',phase), before=JSON.stringify(world);
 const stream=new GenuiMessageStream(newCtx(world,0),undefined,false,true,true,true);
 stream.enableLocalEdits(typeof allow==='function'?allow:()=>allow);
 return {stream,unchanged(){assert.equal(JSON.stringify(world),before);}};
}
await test('strict unclosed is static, closed+leased becomes live and keeps the same value in final',async()=>{
 const body=JSON.stringify(single);
 const {stream,unchanged}=incoming();
 stream.push('\x60\x60\x60wanshi-ui\n'+body,false,true);stream.flushPreview();
 const initial=stream.compositions.find(p=>p.kind==='composition');
 assert.ok(initial?.partial?.committed===false,'see a strict read-only preview before closing');
 const key=++serial;
 await show(initial,key,true);
 assert.equal(by(root,'g-scene-wipe-grip').length,0);
 stream.push('\n\x60\x60\x60\n',false,true);
 const closed=stream.compositions.find(p=>p.kind==='composition');
 assert.ok(closed?.partial?.committed&&closed.partial.local);
 await show(closed,key);
 const [n]=wraps();check(n,35);
 const target=slider(n);
 await drag(grip(n),35,55);check(n,55);
 stream.push('后文继续。\n',false,true);
 assert.equal(stream.compositions.find(p=>p.kind==='composition'),closed);
 const settled=compile(raw(single),{morph:stream.morphHandoff()});
 await show(settled.part,key);
 assert.equal(slider(wraps()[0]),target);
 check(wraps()[0],55);
 settled.unchanged();unchanged();
});
await test('repaired, incomplete and creation streams cannot add compare permissions',async()=>{
 const body=JSON.stringify(single), variations=[
  ['repair JSON trailing comma', {allow:true},'\x60\x60\x60wanshi-ui\n'+body.slice(0,-1)+',}\n\x60\x60\x60\n'],
  ['closing without an authorized lease',{allow:false},raw(single)],
  ['closing during creation',{phase:'character'},raw(single)],
  ['alternate fence cannot grant compare',{allow:true},raw(single).replace('wanshi-ui','genui')],
 ];
 const faults=[];
 for(const [why,options,wire] of variations){
  const {stream,unchanged}=incoming(options);
  stream.push(wire,false,true);stream.flushPreview();
  const first=stream.compositions.find(p=>p.kind==='composition');
  if(first){
   await show(first);
   if(by(root,'g-scene-wipe-grip').length>0||wraps().some(n=>by(n,'g-scene-wipe-key').length&&slider(n).props.disabled!==true))faults.push(why);
  }
  unchanged();
 }
 assert.deepEqual(faults,[]);
});
await test('interrupted fence admission and each repaired settled surface',async()=>{
 const body=JSON.stringify(single);
 const received=incoming();
 received.stream.push('\x60\x60\x60wanshi-ui\n'+body,false,true);
 received.stream.flushPreview();
 received.stream.finishPartial();
 const partial=received.stream.compositions.find(p=>p.kind==='composition');
 if(partial){await show(partial);assert.equal(by(root,'g-scene-wipe-grip').length,0,'an interrupted unclosed fence cannot become live');}
 received.unchanged();
 const later=compile('\x60\x60\x60wanshi-ui\n'+body.slice(0,-1)+',}\n\x60\x60\x60\n');
 if(later.part){
  await show(later.part);
  assert.equal(by(root,'g-scene-wipe-grip').length,0,'syntactically repaired content in formal host cannot gain wipe input');
  assert.ok(wraps().every(n=>!by(n,'g-scene-wipe-key').length||slider(n).props.disabled===true));
 }
 later.unchanged();
});

await test('only original canonical syntax: ambiguous bytes preserve static comparison but not input',async()=>{
 const body=JSON.stringify(single), ticks='\x60\x60\x60';
 const exact=raw(single);
 const duplicate=body.replace('"wipe":','"wipe":"cut,先前图甲,先前图乙","wipe":');
 assert.notEqual(duplicate,body);
 const rows=[
  ['duplicate member',ticks+'wanshi-ui\n'+duplicate+'\n'+ticks+'\n'],
  ['uppercase opener',exact.replace('wanshi-ui','WANSHI-UI')],
  ['same-line closer',ticks+'wanshi-ui\n'+body+' '+ticks+'\n'],
 ];
 for(const [label,wire] of rows){
  const draft=incoming();
  draft.stream.push(wire,false,true);draft.stream.flushPreview();
  const stages=[['stream',draft.stream.compositions.find(p=>p.kind==='composition')]];
  const final=compile(wire);stages.push(['settled',final.part]);
  for(const [stage,part] of stages){
   const where=label+' '+stage;
   assert.ok(part,where+' retains a visible comparison');
   await show(part);
   const n=pick(wraps(),where+' one scene');
   check(n,35);
   assert.equal(by(n,'g-scene-wipe-grip').length,0,where);
   assert.equal(slider(n).props.disabled,true,where);
   await input(slider(n),85);
   check(n,35);
  }
  draft.unchanged();final.unchanged();
 }
});
app.unmount();await flush();
assert.equal(intents.length+writes+errors.length+deferred.size+requests,0,JSON.stringify({intents,writes,errors,scheduled:deferred.size,requests}));
console.log(JSON.stringify({tests:asserts,warnings,requests,intents:intents.length,storageWrites:writes}));
assert.deepEqual(asserts.filter(a=>!a[1]),[]);
