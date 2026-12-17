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
 tag,text,parent:null,children:[],props:{},style:{},dataset:{},ownerDocument:{defaultView:view,addEventListener(){},removeEventListener(){}},
 get isConnected(){return this.tag==='root'||!!this.parent?.isConnected;},
 get disabled(){return this.props.disabled===true;},
 get valueAsNumber(){return this.value;},set valueAsNumber(v){this.value=v;},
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
const props={brush:'x,y,r,b',params:['x=10:0:100:1:左','y=20:0:80:1:上','r=70:0:100:1:右','b=60:0:80:1:下'],objects:['rect,0,0,100,80,p1'],readouts:['面积|mul(sub($r;$x);sub($b;$y))']};
const scene=(p={})=>({type:'Scene',id:'region',props:{...props,...p}});
const data=doc(scene());
const box=n=>pick(by(n,'g-scene-brush-box'),'region box').props;
const edges=n=>['左','上','右','下'].map(k=>slider(n,k).props.value);
const tool=n=>by(n,'g-brush-tools');
const shown=async c=>{await show(c.part);return pick(wraps(),'one scene');};
const shape=n=>{const a=box(n);return [a.x,a.y,a.width,a.height];};
await test('production live constraints, region and numeric readout',async()=>{
 const c=compile(data), n=await shown(c);assert.equal(tool(n).length,1);
 assert.deepEqual(edges(n),[10,20,70,60]);assert.deepEqual(shape(n),[10,20,60,40]);assert.equal(out(n),'2400');
 await input(slider(n,'左'),30);assert.deepEqual(edges(n),[30,20,70,60]);assert.deepEqual(shape(n),[30,20,40,40]);assert.equal(out(n),'1600');
 await input(slider(n,'右'),25);assert.ok(edges(n)[2]>edges(n)[0]);c.unchanged();
});
for(const [label,options] of [['creation',{phase:'character'}],['history',{mode:'replay'}],['hidden',{visible:false}],['silent',{message:{silent:true}}]])await test(label,async()=>{
 const c=compile(data,options),n=await shown(c);assert.equal(tool(n).length,0);
 assert.deepEqual(shape(n),[10,20,60,40]);await input(slider(n,'左'),30);assert.deepEqual(shape(n),[10,20,60,40]);c.unchanged();
});
await test('canonical close grants; repaired close remains static',async()=>{
 const wire=raw(data), body=JSON.stringify(data);
 const w=state(), p=new GenuiMessageStream(newCtx(w,0),undefined,false,true,true,true);p.enableLocalEdits(()=>true);
 p.push(wire.slice(0,-5),false,true);p.flushPreview();const partial=p.compositions.find(x=>x.kind==='composition');assert.ok(partial);await show(partial);assert.equal(by(root,'g-brush-tools').length,0);
 p.push(wire.slice(-5),false,true);p.flushPreview();await show(p.compositions.find(x=>x.kind==='composition'));assert.equal(by(root,'g-brush-tools').length,1);
 const repaired=wire.replace(body,body.slice(0,-1)+',}'), c=compile(repaired), n=await shown(c);
 assert.equal(tool(n).length,0);assert.deepEqual(shape(n),[10,20,60,40]);c.unchanged();
});
for(const [name,over] of [['duplicate axis',{brush:'x,y,x,b'}],['handle reservation',{handles:['x|y|独占']}],['point reservation',{spots:['x,10,30,20,点']}],['track reservation',{tracks:['x:0=10,2=50']}],['external',{brush:'input1,y,r,b',params:[...props.params,'input1=10:0:100:1:外参']}]])await test(name,async()=>{
 const c=compile(doc(scene(over))), n=await shown(c);assert.equal(by(n,'g-scene-brush-box').length,0);assert.equal(tool(n).length,0);c.unchanged();
});
await test('queued drag publication is undone by cancellation',async()=>{
 const d=compile(data),n=await shown(d);
 pick(nodes(tool(n)[0],x=>x.tag==='button'),'arm').props.onClick({});
 await flush();
 const hit=pick(by(n,'g-scene-brush-target'),'armed hit');
 const e=(x,y,t)=>({...ev(hit,x,y),timeStamp:t,stopPropagation(){}});
 hit.props.onPointerdown(e(25,26,1));hit.props.onPointermove(e(80,75,2));
 for(const [id,f] of [...deferred]){deferred.delete(id);f(16);}
 await flush();assert.deepEqual(edges(n),[25,26,80,75]);
 hit.props.onPointercancel(e(80,75,3));await flush();assert.deepEqual(edges(n),[10,20,70,60]);
 hit.props.onPointerup(e(88,79,4));await flush();assert.deepEqual(edges(n),[10,20,70,60]);d.unchanged();
});
for(const isBrush of [false,true])await test(isBrush?'solver brush lawful or repaired static':'solver wipe lawful or repaired static',async()=>{
for(const canonical of [true,false]){
 
 const d=doc(isBrush?scene({params:[...props.params,'dummy=0:0:1:1:辅助'],relations:['solve|x,dummy|求解|eq($x;30)']}):plan('solve','对照',35,{params:['cut=35:0:100:5:对照比例','dummy=0:0:1:1:辅助'],relations:['solve|cut,dummy|求解|eq($cut;60)']}));
 const wire=raw(d), c=compile(canonical?wire:wire.replace(JSON.stringify(d),JSON.stringify(d).slice(0,-1)+',}'));
 const n=await shown(c), control=()=>slider(n,isBrush?'左':'对照比例').props.value;
 const btn=k=>nodes(n,x=>x.tag==='button'&&str(x)===k)[0];
 const initial=control();assert.ok(btn('求解'));btn('求解').props.onClick();
 for(let i=0;i<80&&!btn('预演');i++){for(const [id,f] of [...deferred]){deferred.delete(id);f(performance.now());}await new Promise(r=>setTimeout(r,5));await flush();}
 const p=btn('预演');assert.ok(p,str(n)); const disabled=p.props.disabled===true;
 if(!disabled)p.props.onClick();
 await flush();
 const after=control(), mask=by(n,isBrush?'g-scene-brush-box':'g-scene-wipe-left')[0];
 console.log(JSON.stringify({canonical,isBrush,initial,disabled,after,geometry:isBrush?mask.props.x:rectFor(n,'left').width,writes,requests,intents:intents.length}));
 c.unchanged();
 const wanted=canonical?(isBrush?30:60):(isBrush?10:35);
 assert.equal(initial,isBrush?10:35);assert.equal(after,wanted);
 assert.equal(isBrush?mask.props.x:rectFor(n,'left').width,wanted);
 assert.equal(disabled,!canonical);
 if(!canonical){
  p.props.onClick();await flush();assert.equal(control(),wanted,'retained/forged callback cannot write');
 }
}
});
app.unmount();await flush();
assert.equal(intents.length+writes+errors.length+deferred.size+requests,0,JSON.stringify({errors,writes,requests}));
console.log(JSON.stringify({tests:asserts,warnings,requests,intents:intents.length,writes}));
assert.deepEqual(asserts.filter(x=>!x[1]),[]);
