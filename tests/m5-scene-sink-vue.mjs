// Actual Vue scheduler and production Scene. Mock DOM only; no provider/storage.
import assert from 'node:assert/strict';
import {createRenderer,h,nextTick,ref,shallowRef} from 'vue';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';

const el=(tag,text='')=>({tag,text,props:{},children:[],parent:null});
function remove(n){if(!n.parent)return;const i=n.parent.children.indexOf(n);assert.ok(i>=0);n.parent.children.splice(i,1);n.parent=null;}
const vue=createRenderer({
 createElement:tag=>el(tag),createText:t=>el('#text',t),createComment:t=>el('#comment',t),setText:(n,t)=>{n.text=t;},
 setElementText:(n,t)=>{for(const c of n.children)c.parent=null;n.children=[];n.text=t;},patchProp:(n,k,_,v)=>{n.props[k]=v;},
 insert:(n,p,anchor)=>{remove(n);const i=anchor?p.children.indexOf(anchor):p.children.length;assert.ok(i>=0);p.children.splice(i,0,n);n.parent=p;},
 remove,parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]??null,
});
const root=el('root');
const list=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>list(c,p))];
const node=(tag,key,value)=>list(root,n=>n.tag===tag&&(key===undefined||n.props[key]===value))[0];
const seen=[],errors=[];
const shown=ref('—'), label=ref('开端'), input1=ref(2), visible=ref(true);
const validGeometry=['path,M 4 20|L 80 20,none,s=p1','circle,add(10;mul($tempo;$scene_time)),40,3,p2'];
const objects=shallowRef(validGeometry);
const from=(id)=>({publish(frame){
 if(frame) {
  assert.ok(Object.isFrozen(frame));
  assert.equal(Object.getPrototypeOf(frame),null);
  assert.throws(()=>{frame.tempo=99;},TypeError);
  const dot=node('circle');assert.ok(dot,'callback waits until actual Vue patch');
  assert.equal(dot.props.cx,10+frame.tempo*frame.scene_time,'screen geometry and signals share the frame');
 }
 seen.push([id,frame&&{...frame}]);
 shown.value=frame&&Object.hasOwn(frame,'score') ? String(frame.score) : '—';
}});
const a=from('old'),b=from('new'),sink=shallowRef(a);
const props={
 params:['tempo=4:0:10:1:调幅', 'constructor=5:0:9:1:构造器'],
 tracks:['duration=4','clock=on','step=.25'],
 relations:['let score=add($tempo;$scene_time)','let ratio=div(10;$input1)','let bad=div(1;0)','let constructor=7'],
 readouts:['值|$score','进度|mul(100;$scene_progress)|%','未知|$bad'],
};
const app=vue.createApp({render:()=>h('main',[
 visible.value?h(Scene,{...props,label:label.value,objects:objects.value,input1:input1.value,input2:NaN,sceneSink:sink.value}):null,
 h('output',{id:'sibling'},shown.value),
])});
app.config.errorHandler=(e)=>errors.push(String(e));
app.mount(root);
const settle=async()=>{for(let i=0;i<3;i++)await nextTick();};
const changes=(id)=>seen.filter(e=>e[0]===id).map(e=>e[1]);
const snapshot=()=>seen.at(-1)[1];
const input=(aria,value)=>node('input','aria-label',aria).props.onInput({target:{valueAsNumber:value}});
await settle();
assert.equal(seen.length,1);
assert.deepEqual(snapshot(),{tempo:4,input1:2,scene_time:0,scene_progress:0,ratio:5,score:4});
assert.equal(node('output','id','sibling').text,'4');
assert.ok(!Object.hasOwn(node('figure').props,'sceneSink'));
assert.ok(!Object.hasOwn(node('div').props,'sceneSink'));
assert.deepEqual(list(root,n=>n.tag==='dd').map(n=>n.text),['4','0 %','无法计算']);

input('调幅',6);input('时间',1.25);await settle();
assert.equal(seen.length,2,'coalesced Vue update publishes one coherent frame');
assert.equal(node('output','id','sibling').text,'7.25');
assert.deepEqual(snapshot(),{tempo:6,input1:2,scene_time:1.25,scene_progress:.3125,ratio:5,score:7.25});
assert.deepEqual(errors,[]);
label.value='改名不改数';await settle();
assert.equal(seen.length,2,'visual-only render cannot republish unchanged numbers');

sink.value=b;await settle();
assert.deepEqual(seen.slice(-2),[['old',undefined],['new',{tempo:6,input1:2,scene_time:1.25,scene_progress:.3125,ratio:5,score:7.25}]]);
assert.equal(node('input','aria-label','时间').props.value,1.25);
assert.equal(node('input','aria-label','调幅').props.value,6);
input1.value=0;await settle();
assert.equal(snapshot().ratio,undefined);
assert.equal(snapshot().score,7.25);
input1.value=4;await settle();
assert.equal(snapshot().ratio,2.5);
objects.value=['unknown-shape,10,20'];await settle();
assert.equal(snapshot(),undefined,'invalid whole frame clears prior exported values');
assert.equal(node('output','id','sibling').text,'—');
objects.value=validGeometry;await settle();
assert.equal(snapshot().scene_time,1.25,'geometry failure or sink replacement does not rewind');
assert.equal(snapshot().score,7.25);

sink.value=undefined;await settle();
assert.equal(changes('new').at(-1),undefined);
const count=seen.length;
input('时间',2);await settle();
assert.equal(seen.length,count,'Scene without sink does not schedule publication');
assert.equal(node('circle').props.cx,22);
const badObserver={publish(){throw Error('isolated host observer');}};
sink.value=badObserver;await settle();
assert.deepEqual(errors,[]);
sink.value=b;await settle();
assert.equal(snapshot().scene_time,2);
assert.equal(snapshot().score,8);
const prior=seen.length;
input('时间',3);app.unmount();await settle();
assert.equal(seen.length,prior+1);
assert.deepEqual(seen.at(-1),['new',undefined]);
assert.equal(root.children.length,0);
assert.deepEqual(errors,[]);

// The direct primitive receives exactly its own once-computed vars, or no callback.
const data={...props,objects:validGeometry,input1:2};
assert.ok(renderScene(data));
let raw,observed=0;
const figure=renderScene(data,{time:2,observeFrame:value=>{raw=value;observed++;}});
assert.ok(figure);assert.equal(observed,1);
assert.equal(raw.scene_time,2);
assert.equal(raw.score,6);
assert.ok(!Object.hasOwn(raw,'bad')&&!Object.hasOwn(raw,'constructor'));
console.log('PASS M5 Scene sink: real Vue single-frame publication, finite immutable snapshot, same-value dedup, sink exchange without resetting controls, invalid-field/full-frame cleanup, absent sink, and no late publication after unmount.');

