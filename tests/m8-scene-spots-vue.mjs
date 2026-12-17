// Production renderer and real Vue scheduler, no network/model, with a deterministic host.
import assert from 'node:assert/strict';
import {createRenderer,h,nextTick,shallowRef} from 'vue';
import {previewSurface,renderComposition} from '../src/wanshi/genui/renderer/index.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
import {parseAssistantV2Compositions} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';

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

const where=(n,c)=>all(n,x=>cls(x,c));
const dots=()=>where(root,'g-scene-spot');
const labels=()=>where(root,'g-scene-spot-button');
const metric=()=>text(where(root,'g-metric-value')[0]);
const slider=(name='位移')=>all(root,n=>n.tag==='input'&&n.props['aria-label']===name)[0];
const geom=()=>all(root,n=>n.tag==='circle'&&n.props.cx!==undefined)[0].props.cx;
const button=(label)=>all(root,n=>n.tag==='button'&&(text(n)===label||n.props['aria-label']===label))[0];
const settle=async()=>{for(let i=0;i<3;i++)await nextTick();};
const local=['位移=.25:-.25:2:.5:位移','另一维=3:0:6:1:另一维','input1=0:0:4:1:伪输入','scene_time=0:0:4:1:伪时间'];
const good=['位移,-.25,0,0,左端','位移,.75,50,40,中段','位移,1.75,100,80,右端'];
const letters='观察量';
function panel(rows,options={},env={}){
 const {ink=true,...other}=options;
 const props={objects:['circle,add(25;mul(10;$位移)),40,3,p1'],label:'无业务领域的观察图',
   params:local,ink,readouts:['当下|$位移'],signals:[letters+'|位移'],...other,
   ...(rows===undefined?{}:{spots:rows})};
 const doc={schema:'wanshi-composition',version:1,state:{[letters]:0,独立输入:4},
  root:{type:'Column',id:'panel',children:[
   {type:'Scene',id:'spot-source',props,bind:{input1:{state:'独立输入'}}},
   {type:'Metric',id:'spot-metric',props:{label:'信号不是存档'},bind:{value:{state:letters}}}
  ]}};
 const compiled=renderComposition(doc,'不改原文', {...runtime,...env});
 assert.ok(compiled.ok,compiled.errors?.join(';'));
 return {...compiled,doc};
}
const calls=[],errors=[],work=new Map();
const runtime={mode:'live',sceneExploration:true,morphKeys:new Map(),isVisible:()=>true,allowedIntents:[],onIntent:x=>calls.push(x)};
globalThis.__RUST_GENUI_ENABLED__=false;
globalThis.fetch=()=>{throw Error('spot sent an outbound request');};
globalThis.document={hidden:false,addEventListener(){},removeEventListener(){}};
globalThis.window={matchMedia:()=>({matches:false}),addEventListener(){},removeEventListener(){}};
let ticks=0;
globalThis.requestAnimationFrame=f=>{work.set(++ticks,f);return ticks;};
globalThis.cancelAnimationFrame=i=>work.delete(i);
const active=shallowRef(panel(good));
const app=vue.createApp({render:()=>h('main',[active.value.vnode])});
app.config.errorHandler=e=>errors.push(String(e));app.mount(root);
await settle();
assert.equal(labels().length,3);assert.equal(dots().length,3);
assert.equal(slider().props.value,.25);assert.equal(metric(),'0.25');
assert.equal(geom(),27.5);
assert.deepEqual(dots().map(x=>[x.props['aria-label'],x.props['aria-pressed'],x.props.transform]),[
 ['左端',false,'translate(0 0) scale(1)'],['中段',false,'translate(50 40) scale(1)'],['右端',false,'translate(100 80) scale(1)']
]);
const check=(n,i)=>{
 assert.equal(slider().props.value,n);assert.equal(metric(),String(n));assert.equal(geom(),25+10*n);
 for(const family of [dots(),labels()]) assert.deepEqual(family.map(x=>x.props['aria-pressed']),[0,1,2].map(j=>j===i));
 const s=active.value;
 assert.equal(s.state.viewFor(s.doc.root.children[1]).get(letters),0);
 assert.equal(s.state.get('独立输入'),4);
};
const original=JSON.stringify(active.value.doc), saved=JSON.stringify(active.value.state.snapshot());
dots()[1].props.onClick();await settle();check(.75,1);
labels()[2].props.onClick();await settle();check(1.75,2);
let keyCancelled=0;const key=(s,key)=>s.props.onKeydown({key,preventDefault(){keyCancelled++;},stopPropagation(){}});
key(dots()[0],'ArrowLeft');await settle();check(1.75,2);assert.equal(keyCancelled,0);
key(dots()[0],'Enter');await settle();check(-.25,0);assert.equal(keyCancelled,1);
key(dots()[2],' ');await settle();check(1.75,2);assert.equal(keyCancelled,2);
slider().props.onInput({target:{valueAsNumber:.25}});await settle();check(.25,-1);
assert.equal(JSON.stringify(active.value.doc),original);
assert.equal(JSON.stringify(active.value.state.snapshot()),saved);

// A previously retained handler cannot bypass armed ink, and the alternative
// slider is still usable. Closing it restores both presentation surfaces.
const oldDot=dots()[0].props.onClick, oldButton=labels()[2].props.onClick;
button('标注').props.onClick();await settle();
assert.equal(dots().length,0);assert.equal(labels().length,3);assert.ok(labels().every(x=>x.props.disabled===true));
oldDot();oldButton();await settle();assert.equal(metric(),'0.25');
slider().props.onInput({target:{valueAsNumber:.75}});await settle();assert.equal(metric(),'0.75');
button('标注').props.onClick();await settle();check(.75,1);
button('复原').props.onClick();await settle();check(.25,-1);
const denied=[
 ['absent',undefined],['empty',[]],['range',good.slice(0,1).concat('位移,5,50,40,超界')],
 ['non-grid',good.slice(0,1).concat('位移,.7,50,40,歧义')],['non-grid max',['位移,2,50,40,端点是假格点']],
 ['unknown',['未声明,.75,50,40,未知']],['alternate key',[good[0],'另一维,4,50,40,不同轴']],
 ['external',['input1,3,50,40,伪输入']],['system clock',['scene_time,3,50,40,伪时间']],
 ['tracked',good,{tracks:['位移:0=.25,2=1.75']}],['dragged',good,{handles:['位移|另一维|双轴移动']}],
 ['duplicate value',[good[0],'位移,-.250,50,40,同值']],['duplicate position',[good[0],'位移,.75,0,0,同点']],
 ['duplicate label',[good[0],'位移,.75,50,40,左端']],
 ['duplicate normalized label',['位移,-.25,0,0,点A','位移,.75,50,40,点Ａ']],
 ['non-number',['位移,Infinity,0,0,无穷']],['hex',['位移,.75,0x10,40,非十进制']],
 ['outside',['位移,.75,100.01,40,界外']],['Y outside',['位移,.75,50,-.01,界外']],
 ['empty label',['位移,.75,50,40, ']],['too long',['位移,.75,50,40,'+'长'.repeat(49)]],
 ['format label',['位移,.75,50,40,位\u202e置']],
 ['excess',Array.from({length:9},(_,i)=>'位移,1,'+i+',0,点'+i)],
 ['wrong shape',['位移,.75,50,40']],['misplaced extra',[good[0],'位移,.75,50,40,标签,歧义']],
];
for(const [what,rows,options] of denied){
 const stale=dots()[0]?.props.onClick;
 active.value=panel(rows,options);await settle();
 assert.equal(dots().length,0,what);assert.equal(labels().length,0,what);
 assert.ok(slider('另一维'),what+' retains the normal slider fallback');
 const before=metric();stale?.();await settle();assert.equal(metric(),before,what+' stale choice');
}
active.value=panel(good,{ink:false});await settle();assert.equal(dots().length,3);assert.equal(labels().length,3);

// Positive boundary of the registry budget, all eight unique choices.
active.value=panel(Array.from({length:8},(_,i)=>'位移,'+i+','+(i*12)+',30,地点'+i),{params:['位移=0:0:7:1:位移']});
await settle();assert.equal(dots().length,8);assert.equal(labels().length,8);
labels()[7].props.onClick();await settle();assert.equal(metric(),'7');
const callback=dots()[1].props.onClick;
// This checked fixture uses the same host-only boundary that the application
// supplies from the actual story phase. Raw Scene props cannot unlock it.
for(const [reason, env] of [
 ['creation or diagnostic host',{sceneExploration:undefined}],
 ['replay host',{mode:'replay'}],
 ['not visible',{isVisible:()=>false}],
]){
 active.value=panel(good,{},env);await settle();
 assert.equal(dots().length+labels().length,0,reason);assert.ok(slider());
 callback();await settle();assert.equal(dots().length+labels().length,0,reason+' stale event');
}
const wireDoc=panel(good).doc;
const fakeGrant = structuredClone(wireDoc);
fakeGrant.root.children[0].props.sceneExploration=true;
const forged = renderComposition(fakeGrant,'伪造授权',{...runtime,sceneExploration:undefined});
if(forged.ok){active.value=forged;await settle();assert.equal(dots().length+labels().length,0,'model props cannot grant host capabilities');}
let storageWrites=0;
const store={getItem:()=>null,setItem:()=>storageWrites++,removeItem:()=>storageWrites++};
for(const [phase,mode,silent,expected] of [
 ['life','live',false,3],['character','live',false,0],['life','replay',false,0],['life','live',true,0],
]){
 const raw='\x60\x60\x60wanshi-ui\n'+JSON.stringify(wireDoc)+'\n\x60\x60\x60';
 const st={phase,genre:'xianxia',step:1,character:{姓名:'陆青'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},
   messages:[{role:'assistant',protocol:2,wireFraming:2,content:raw,...(silent?{silent:true}:{})}],
   decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const baseline=JSON.stringify(st);
 const parsed=parseAssistantV2Compositions(raw,newCtx(st,0),{save:{id:'spot-gate',state:st},
  genre:'xianxia',messageId:'0',mode,storage:store,isVisible:()=>true,onIntent:x=>calls.push(x)},true);
 const pane=parsed.compositions.find(p=>p.kind==='composition');
 assert.ok(pane,phase+' '+mode+' '+silent+' must retain the valid Scene');
 active.value=pane;await settle();
 assert.equal(dots().length,expected,phase+' '+mode+' '+silent);
 assert.equal(labels().length,expected);
 if(expected){ dots()[1].props.onClick();await settle();assert.equal(slider().props.value,.75); }
 assert.equal(baseline,JSON.stringify(st));assert.equal(storageWrites,0);
}
const preview=previewSurface()(panel(good).doc);
assert.ok(preview.ok,preview.errors?.join(';'));
active.value=preview;await settle();assert.equal(dots().length+labels().length,0,'provisional inspection');
active.value={vnode:renderScene(panel(good).doc.root.children[0].props)};await settle();
assert.equal(dots().length+labels().length,0,'passive Scene renderer');
assert.equal(calls.length+errors.length+work.size,0,errors.join(';'));
app.unmount();callback();await settle();assert.equal(root.children.length,0);assert.equal(calls.length,0);
console.log('PASS M8 real Vue spots: two surfaces share one discrete value, synchronized geometry/native slider/projection, '+denied.length+
 ' invalid/absent groups, 8-item boundary, live ink inhibition, denied hidden/preview/replay/creation/static, preserved original and local authority, zero dispatched actions.');
