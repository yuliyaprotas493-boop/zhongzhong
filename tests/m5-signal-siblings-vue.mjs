// Real Vue scheduler/production renderer, instrumented browser frame source and
// in-memory host. Does not assert native paint, live traffic, or provider behavior.
import assert from 'node:assert/strict';
import {createRenderer,h,nextTick,shallowRef} from 'vue';
import {renderComposition} from '../src/wanshi/genui/renderer/index.ts';

const el=(tag,text='')=>({tag,text,props:{},children:[],parent:null,get isConnected(){return !!this.parent;}});
const rm=n=>{if(!n.parent)return;n.parent.children.splice(n.parent.children.indexOf(n),1);n.parent=null;};
const vue=createRenderer({
 createElement:tag=>el(tag),createText:t=>el('#text',t),createComment:t=>el('#comment',t),setText:(n,t)=>{n.text=t;},
 setElementText:(n,t)=>{for(const c of n.children)c.parent=null;n.children=[];n.text=t;},patchProp:(n,k,_,v)=>{n.props[k]=v;},
 insert:(n,p,a)=>{rm(n);const i=a?p.children.indexOf(a):p.children.length;assert.ok(i>=0);p.children.splice(i,0,n);n.parent=p;},
 remove:rm,parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]??null,
});
const root=el('root');
const all=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>all(c,p))];
const cls=(n,c)=>String(n.props.class??'').split(/[\s,]+/).includes(c);
const text=n=>n.tag==='#comment'?'':n.text+n.children.map(text).join('');
const wraps=()=>all(root,n=>cls(n,'g-scene-wrap'));
const wrap=label=>wraps().find(v=>all(v,n=>n.tag==='figcaption'&&text(n)===label).length);
const metric=label=>{
 const m=all(root,n=>cls(n,'g-metric')).find(v=>all(v,n=>cls(n,'g-metric-label')&&text(n)===label).length);
 assert.ok(m,label);
 return all(m,n=>cls(n,'g-metric-value'))[0];
};
const read=label=>text(metric(label));
const time=label=>all(wrap(label),n=>cls(n,'g-scene-scrub'))[0].props.value;
const hit=(label,control)=>{
 const node=all(wrap(label),n=>n.tag==='button'&&text(n)===control)[0];
 assert.ok(node,label+' '+control);node.props.onClick();
};
const seek=(label)=>all(wrap(label),n=>cls(n,'g-scene-scrub'))[0].props.onInput;
const of=k=>({state:k}), ref=k=>({ref:k}), lit=value=>({literal:value});
const amount='观察量', left='琥珀端', right='青瓷端', valueLeft='琥珀读数', valueRight='青瓷读数';
const gauge=(label)=>({type:'Metric',id:label,props:{label},bind:{value:of(amount)}});
function scene(label,num,id=label,when){
 return {type:'Scene',id,
  ...(when?{when}:{}),
  props:{label,objects:['circle,add(20;mul(5;$scene_time)),40,4,p1'],
   tracks:['clock=on','duration=6.05','step=.25'],
   readouts:['同帧量|$frame_amount'],relations:['let frame_amount='+num],
   signals:[amount+'|frame_amount']}};
}
function panel(formula='add(10;mul(5;$scene_time))'){
 return {schema:'wanshi-composition',version:1,state:{显示前图:true},root:{type:'Column',id:'studio',children:[
  {type:'Column',id:'private-left',state:{[amount]:0},children:[
   scene(left,formula,'left-source',{op:'eq',args:[ref('显示前图'),lit(true)]}),
   gauge(valueLeft),
  ]},
  {type:'Column',id:'private-right',state:{[amount]:0},children:[
   scene(right,'add(80;mul(10;$scene_time))','right-source'),
   gauge(valueRight)
  ]},
  // This real third room has its own ordinary seed, but no producer.
  // The ancestor's live projection must never be visible here.
  {type:'Column',id:'isolated-third',state:{[amount]:0,旁注:1},children:[gauge('第三房初始值')]},
 ]}};
}
const calls=[], runtime={mode:'live',isVisible:()=>true,morphKeys:new Map(),allowedIntents:[],onIntent:v=>calls.push(v)};
const compile=(doc)=>{
 const p=renderComposition(doc,'纸页原文',runtime);
 assert.ok(p.ok,p.errors?.join(';'));return {...p,doc};
};
globalThis.fetch=()=>{throw Error('Scene signal gate attempted a request');};
let now=0, tickId=0;
const pending=new Map();
globalThis.requestAnimationFrame=f=>{pending.set(++tickId,f);return tickId;};
globalThis.cancelAnimationFrame=i=>pending.delete(i);
Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>now}});
function tick(delta){
 now+=delta;
 assert.equal(pending.size,1,'playing scenes share the same host frame source');
 const [id,run]=pending.entries().next().value;pending.delete(id);run(now);
}
const active=shallowRef(compile(panel())), first=active.value;
const app=vue.createApp({render:()=>h('main',[active.value.vnode])});
const errors=[];app.config.errorHandler=e=>errors.push(String(e));app.mount(root);
const settle=async()=>{for(let i=0;i<4;i++)await nextTick();};
assert.equal(read(valueLeft),'—');assert.equal(read(valueRight),'—');
await settle();
assert.equal(read(valueLeft),'10');assert.equal(read(valueRight),'80');
assert.equal(read('第三房初始值'),'0'); // Ordinary, explicitly declared numeric state.
assert.equal(first.state.viewFor(first.doc.root.children[0].children[1]).get(amount),0,'live readout does not mutate authoritative state');
const leftNode=wrap(left),rightNode=wrap(right),oldSlider=seek(left);

hit(left,'播放');hit(right,'播放');tick(400);await settle();
assert.equal(time(left),.4);assert.equal(time(right),.4);
assert.equal(read(valueLeft),'12');assert.equal(read(valueRight),'84');
assert.equal(read('第三房初始值'),'0');
hit(left,'暂停');tick(300);await settle();
assert.equal(time(left),.4);assert.equal(read(valueLeft),'12');
assert.equal(read(valueRight),'87');
assert.equal(wrap(left),leftNode);assert.equal(wrap(right),rightNode);
const rightMetric=metric(valueRight);
hit(left,'播放');tick(100);await settle();
assert.equal(read(valueLeft),'12.5');
const staleFrame=pending.values().next().value;
assert.equal(first.state.set('显示前图',false),true);await settle();
assert.equal(wrap(left),undefined);
assert.equal(read(valueLeft),'—','removed source must not display old nonzero or fake initial zero');
assert.equal(read(valueRight),'88');
oldSlider({target:{valueAsNumber:4}});await settle();
assert.equal(read(valueLeft),'—','detached source closure cannot republish');
tick(100);await settle();assert.equal(read(valueRight),'89');
assert.equal(metric(valueRight),rightMetric);
hit(right,'暂停');assert.equal(pending.size,0);
staleFrame(now+2000);await settle();assert.equal(read(valueRight),'89','old shared frame callback cannot resurrect either player');

const prevRight=wrap(right), rightTick=time(right);
const broken=compile(panel('div(1;0)'));
active.value=broken;await settle();
assert.equal(read(valueLeft),'—','new source with blank formula cannot reuse an older source value');
assert.equal(read(valueRight),'89','same-value projection reaches the new sink on morph');
assert.equal(wrap(right),prevRight);assert.equal(time(right),rightTick);
assert.equal(first.session.destroyed,true);
assert.equal(broken.state.viewFor(broken.doc.root.children[0].children[1]).get(amount),0);
const restored=compile(panel('add(50;mul(5;$scene_time))'));
active.value=restored;await settle();
assert.equal(read(valueLeft),'50');
assert.equal(read(valueRight),'89');
assert.equal(read('第三房初始值'),'0');
assert.equal(restored.state.viewFor(restored.doc.root.children[0].children[1]).get(amount),0);
assert.ok(!JSON.stringify(restored.state.snapshot()).includes('89'));
assert.ok(calls.length===0&&errors.length===0);
app.unmount();await settle();assert.equal(pending.size,0);assert.equal(root.children.length,0);
console.log('PASS M5 real Vue: sibling clocks with same alias, distinct scopes, third-room denial, source removal and dormant callbacks, honest blank, preserved scene identity and renewed sink after morph, no host effect.');

