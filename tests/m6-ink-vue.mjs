// Production Scene + renderer with real Vue scheduling and a deterministic DOM
// adapter. Browser touch scrolling and platform pointer capture need browser proof.
import assert from 'node:assert/strict';
import {createRenderer,h,nextTick,ref,shallowRef} from 'vue';
import {previewSurface,renderComposition} from '../src/wanshi/genui/renderer/index.ts';

const el=(tag,text='')=>({tag,text,props:{},children:[],parent:null,capture:new Set(),
 get isConnected(){let node=this;while(node.parent)node=node.parent;return node.tag==='root';},
 getScreenCTM:()=>({inverse:()=>({a:.4,b:0,c:0,d:.4,e:0,f:0})}),closest:()=>null,
 setPointerCapture(id){this.capture.add(id);},hasPointerCapture(id){return this.capture.has(id);},releasePointerCapture(id){this.capture.delete(id);}
});
const rm=n=>{if(!n.parent)return;const i=n.parent.children.indexOf(n);assert.ok(i>=0);n.parent.children.splice(i,1);n.parent=null;};
const vue=createRenderer({createElement:tag=>el(tag),createText:t=>el('#text',t),createComment:t=>el('#comment',t),setText:(n,t)=>{n.text=t;},
 setElementText:(n,t)=>{for(const c of n.children)c.parent=null;n.children=[];n.text=t;},patchProp:(n,k,_,v)=>{n.props[k]=v;},
 insert:(n,p,a)=>{rm(n);const i=a?p.children.indexOf(a):p.children.length;assert.ok(i>=0);p.children.splice(i,0,n);n.parent=p;},
 remove:rm,parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]??null});
const ROOT=el('root'), all=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>all(c,p))];
const cls=(n,c)=>String(n.props.class??'').split(/[\s,]+/).includes(c);
const txt=n=>n.tag==='#comment'?'':n.text+n.children.map(txt).join('');
const where=(c,root=ROOT)=>all(root,n=>cls(n,c));
const target=(root=ROOT)=>where('g-ink-target',root)[0];
const marks=(root=ROOT)=>where('g-ink-stroke',root);
const button=(label,root=ROOT)=>all(root,n=>n.tag==='button'&&(txt(n)===label||n.props['aria-label']===label))[0];
const press=(label,root=ROOT)=>{const v=button(label,root);assert.ok(v,'button '+label);assert.notEqual(v.props.disabled,true,label);v.props.onClick();};
const penOn=()=>press('标注');
const mustClean=(m=0)=>{assert.equal(marks().length,m);assert.equal(queue.size,0);assert.equal(docEvents.size+winEvents.size,0);};
const settle=async()=>{for(let i=0;i<3;i++)await nextTick();};
const errors=[], issues=[], intents=[], queue=new Map(), docEvents=new Map(), winEvents=new Map();
const listen=(into,name,fn)=>{const set=into.get(name)??new Set();set.add(fn);into.set(name,set);};
const stop=(into,name,fn)=>{const set=into.get(name);set?.delete(fn);if(!set?.size)into.delete(name);};
const fire=(from,name)=>{for(const fn of [...(from.get(name)??[])])fn({type:name});};
globalThis.document={hidden:false,addEventListener:listen.bind(null,docEvents),removeEventListener:stop.bind(null,docEvents)};
globalThis.window={matchMedia:()=>({matches:false}),addEventListener:listen.bind(null,winEvents),removeEventListener:stop.bind(null,winEvents)};
globalThis.fetch=()=>{throw Error('annotation attempted outbound request');};
let raf=0;
globalThis.requestAnimationFrame=fn=>{queue.set(++raf,fn);return raf;};
globalThis.cancelAnimationFrame=id=>queue.delete(id);
const figure='circle,add(20;mul(10;$input1)),40,3,p1';
const grant=ref(true), runtime={mode:'live',morphKeys:new Map(),isVisible:()=>grant.value,allowedIntents:[],onIntent:i=>intents.push(i)};
function spec(ink,shape=figure){
 return {schema:'wanshi-composition',version:1,state:{跨度:1},root:{type:'Column',id:'panel',children:[{
  type:'Scene',id:'scene',props:{objects:[shape],label:'临时图',params:['位置=2:0:6:1:位置'],
   tracks:['duration=4','clock=on'],...(ink===undefined?{}:{ink})},bind:{input1:{state:'跨度'}}}]}};
}
function compile(ink,shape=figure,host=runtime){const doc=spec(ink,shape);const r=renderComposition(doc,'故事原文',host);assert.ok(r.ok,r.errors?.join(';'));return {...r,doc};}
const active=shallowRef(compile(true));
const app=vue.createApp({render:()=>h('main',[active.value.vnode])});app.config.errorHandler=e=>errors.push(String(e));app.mount(ROOT);await settle();
assert.ok(button('标注'));assert.equal(target(),undefined,'unopened Ink has no hit target or touch interception');assert.equal(marks().length,0);
const initDoc=JSON.stringify(active.value.doc);
const ev=(node,type,id=1,x=12,y=12,more={})=>({type,pointerId:id,clientX:x,clientY:y,isPrimary:true,button:0,currentTarget:node,
 stopPropagation(){},preventDefault(){},...more});
const down=(r,id=1,x=12,y=12)=>r.props.onPointerdown(ev(r,'pointerdown',id,x,y));
const move=(r,id=1,x=30,y=16)=>r.props.onPointermove(ev(r,'pointermove',id,x,y));
const end=(r,id=1,x=30,y=16)=>r.props.onPointerup(ev(r,'pointerup',id,x,y));
const on=(label='标注')=>press(label);
const dot=async()=>{const r=target();down(r,1,20,20);end(r,1,20,20);await settle();};
const open=async()=>{penOn();await settle();assert.ok(target());assert.equal(target().props.style.touchAction,'none');};
const off=async()=>{penOn();await settle();assert.equal(target(),undefined);};
function strokePoints(n){return (n.children[0].props.d.match(/[MQL]/g)||[]).length;}
async function heavy(){
 const r=target();down(r,1,0,0);
 for(let i=1;i<1450;i++)move(r,1,2*(i%60),2*Math.floor(i/60));
 assert.equal(queue.size,1,'lots of input must reserve only one preview RAF');
 end(r,1,120,50);await settle();return strokePoints(marks().at(-1));
}
await open();
for(const [name,kill] of [
 ['pointercancel',r=>r.props.onPointercancel(ev(r,'pointercancel'))],
 ['lostpointercapture',r=>r.props.onLostpointercapture(ev(r,'lostpointercapture'))],
 ['blur',()=>fire(winEvents,'blur')],
 ['visibilitychange',()=>fire(docEvents,'visibilitychange')],
 ['pagehide',()=>fire(winEvents,'pagehide')],
]){
 const r=target();down(r);move(r);assert.ok(r.capture.size);assert.equal(queue.size,1);await settle();
 assert.equal(marks().length,1,'in-progress preview '+name);
 kill(r);await settle();mustClean();
 assert.equal(r.capture.size,0,'pointer capture released on '+name);
}
await dot();await dot();mustClean(2);
press('撤回');await settle();mustClean(1);
press('清空');await settle();mustClean(0);
press('撤回');await settle();mustClean(1);
const savedInk=marks()[0].children[0].props.d;
assert.equal(active.value.state.set('跨度',2),true);await settle();
assert.equal(marks()[0].children[0].props.d,savedInk,'bound parameter change in same coordinates must not erase ink');
const local=all(ROOT,n=>n.tag==='input'&&n.props['aria-label']==='位置')[0];
local.props.onInput({target:{valueAsNumber:4}});await settle();
assert.equal(marks()[0].children[0].props.d,savedInk,'local parameter change must not erase ink');
assert.equal(JSON.stringify(active.value.doc),initDoc,'drawing must not alter model wire');
press('复原');await settle();assert.equal(target(),undefined);mustClean();
await open();
for(let i=0;i<4;i++)assert.equal(await heavy(),1024,'per-stroke budget');
assert.equal(marks().reduce((n,m)=>n+strokePoints(m),0),4096,'sample budget');
const limit=target();down(limit);await settle();assert.equal(marks().length,4);assert.equal(limit.capture.size,0);
assert.match(txt(where('g-ink-tools')[0]),/已满/);
press('清空');await settle();press('撤回');await settle();mustClean(4);
press('清空');await settle();
for(let i=0;i<40;i++)await dot();
mustClean(40);
const limitByStroke=target();down(limitByStroke);end(limitByStroke);await settle();mustClean(40);
press('撤回');await settle();mustClean(39);
await dot();mustClean(40);

// Replace actual authored geometry while preserving the Scene host key.
const held=target();down(held);move(held);const staleRaf=queue.values().next().value;
active.value=compile(true,'circle,40,40,3,p1');await settle();mustClean();
assert.equal(target(),undefined);
staleRaf?.();end(held);await settle();mustClean();
await open();await dot();
const prevGrant=target();down(prevGrant);move(prevGrant);grant.value=false;await settle();
assert.equal(button('标注'),undefined);
assert.equal(target(),undefined);mustClean();
grant.value=true;await settle();assert.equal(target(),undefined);
await open();down(target());end(prevGrant);await settle();
const newAfterGrant=target();
assert.equal(marks().length,1);assert.equal(queue.size,0);
assert.equal(newAfterGrant.capture.size,1,'retired surface cannot interfere with reauthorized draft');
move(newAfterGrant);end(newAfterGrant,1,35,25);await settle();mustClean(1);

// Physically closing and reopening the tool rebuilds its hit rect. A
// late event delivered to the detached rect cannot finish the new stroke.
const oldRect=target();down(oldRect);move(oldRect);
await off();mustClean(1);
await open();const newRect=target();assert.notEqual(newRect,oldRect);
down(newRect);move(newRect,1,38,26);await settle();
end(oldRect,1,83,44);await settle();
if(!newRect.capture.size)issues.push('late pointerup on detached rect with a reused pointer id ended the fresh stroke');
end(newRect,1,40,20);await settle();
press('复原');await settle();mustClean();

// Temporarily moving current geometry outside the viewport leaves the same
// Scene mounted. Browser dispatch of lostpointercapture may target document.
active.value=compile(true);await settle();await open();
const detached=target();down(detached);move(detached);assert.equal(queue.size,1);
assert.equal(active.value.state.set('跨度',30),true);await settle();
assert.equal(detached.isConnected,false);
if(queue.size||detached.capture.size||docEvents.size||winEvents.size)
 issues.push('temporary non-painted Layer detaches but leaves the pending ink RAF/capture/listeners');
assert.equal(active.value.state.set('跨度',1),true);await settle();
const revived=target();
if(revived){
 down(revived);await settle();
 if(!revived.capture.size)issues.push('same-scene Layer returned but cannot accept a fresh pointerdown after detached capture');
}
const staleAfterUnmount=queue.values().next().value;
app.unmount();await settle();mustClean();
staleAfterUnmount?.();if(revived){move(revived);end(revived);}await settle();mustClean();
assert.equal(ROOT.children.length,0);
assert.deepEqual(errors,[]);assert.deepEqual(intents,[]);

for(const [mode,enabled,permission] of [['live',undefined,true],['live',false,true],['live',true,false],['replay',true,true],['preview',true,true]]){
 const slot=el('root'), state=spec(enabled);
 const result=mode==='preview'?previewSurface()(state):compile(enabled,figure,{mode,isVisible:()=>permission});
 assert.ok(result.ok);
 const sub=vue.createApp({render:()=>result.vnode});sub.mount(slot);await settle();
 assert.equal(button('标注',slot),undefined,mode+' permission');
 assert.equal(target(slot),undefined);
 sub.unmount();await settle();
}
console.log('PASS baseline: explicit opt-in/mode/grant, transient drafts, undo/clear restore, framing/parameter/reset boundaries, 40/4096/1024 budgets, stable source replacement, off/on and unsubscribe cleanup.');
if(issues.length){console.error(JSON.stringify({m6LifecycleIssues:issues},null,2));process.exitCode=1;}

