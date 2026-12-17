// L3: production message kernel and real Vue host with test-only native nodes.
import assert from 'node:assert/strict';
import { createRenderer, h, nextTick } from 'vue';
import { GenuiMessageStream, parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { COMPOSITION_LIMITS } from '../src/wanshi/genui/schema/composition.ts';

const el = (tag, text = '') => ({ tag, text, props: {}, children: [], parent: null });
function remove(n) {
 if (!n.parent) return;
 const i = n.parent.children.indexOf(n); assert.ok(i >= 0);
 n.parent.children.splice(i, 1); n.parent = null;
}
const vue = createRenderer({
 createElement: tag => ({ ...el(tag), ownerDocument: { defaultView: null }, addEventListener() {}, removeEventListener() {} }), createText: t => el('#text', t), createComment: t => el('#comment', t),
 setText: (n, t) => { n.text = t; },
 setElementText: (n, t) => { for (const c of n.children) c.parent = null; n.children = []; n.text = t; },
 patchProp: (n, k, _, v) => { n.props[k] = v; },
 insert: (n, p, anchor) => {
  remove(n); const i = anchor ? p.children.indexOf(anchor) : p.children.length; assert.ok(i >= 0);
  p.children.splice(i, 0, n); n.parent = p;
 },
 remove, parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
});
const all = (n, filter) => [...(filter(n) ? [n] : []), ...n.children.flatMap(c => all(c, filter))];
const only = (n, filter, clue = 'host element') => { const nodes = all(n, filter); assert.equal(nodes.length, 1, clue); return nodes[0]; };
const text = n => n.tag === '#comment' ? '' : n.text + n.children.map(text).join('');
const cls = (n, c) => (Array.isArray(n.props.class) ? n.props.class : String(n.props.class ?? '').split(/\s+/)).includes(c);
const tagged = (n, tag) => all(n, v => v.tag === tag);
const styled = (n, klass) => all(n, v => cls(v, klass));

import { lifeSubmissionSnapshot } from '../src/wanshi/genui/renderer/submission.ts';
import { newGameState } from '../src/wanshi/types.ts';
globalThis.fetch=()=>{throw Error('No network in this gate');};
globalThis.__RUST_GENUI_ENABLED__=false;
const ref=ref=>({ref}), lit=literal=>({literal}), eq=(key,value)=>({op:'eq',args:[ref(key),lit(value)]});
const textNode=(text,when)=>({type:'Text',props:{text},...(when?{when}:{})});
const row=(label,...values)=>({label,values});
function graph({pairs=[row('北岸',1),row('南岸',2)],bind=true,selected='choice',disabled,kind='network',labels=['北岸>南岸']}={}){
 return {type:'FChart',id:'graph',props:{kind,label:'观测节点',data:pairs,labels,...(typeof disabled==='boolean'?{disabled}:{})},
  ...((bind||disabled==='toggle')?{bind:{...(bind?{value:{state:selected}}:{}),...(disabled==='toggle'?{disabled:{state:'locked'}}:{})}}:{})};
}
const doc=(state,...children)=>({schema:'wanshi-composition',version:1,state,root:{type:'Column',children}});
function fixture(value,{mode='live',phase='life',permit=()=>true,stream=false}={}){
 const content=['\x60\x60\x60wanshi-ui',JSON.stringify(value),'\x60\x60\x60',''].join('\n');
 const state=newGameState('wuxia'); state.phase=phase; state.messages=[{role:'assistant',protocol:2,wireFraming:2,wireNormalization:1,
  content,compositions:[{validated:true,at:1}]}];
 const before=JSON.stringify(state), intents=[], cache=new Map(), ctx=newCtx(state);
 let part;
 const runtime={save:{id:'network-gate',state},genre:'wuxia',messageId:'0',mode,isVisible:permit,
  storage:{getItem:k=>cache.get(k)??null,setItem:(k,v)=>cache.set(k,String(v)),removeItem:k=>cache.delete(k)},
  onIntent:intent=>intents.push([intent,{...lifeSubmissionSnapshot(part.spec,part.state)}])};
 let parsed;
 if(stream){
  const p=new GenuiMessageStream(ctx,runtime);
  for(let i=0;i<content.length;i+=17)p.push(content.slice(i,i+17));
  p.push('',true);parsed={failed:p.fenceFailed,compositions:p.compositions};
 } else parsed=parseAssistantV2Compositions(content,ctx,runtime);
 assert.equal(parsed.failed,false,JSON.stringify(parsed.compositions.map(p=>p.errors)));
 assert.equal(parsed.compositions.length,1);
 [part]=parsed.compositions;
 assert.equal(part.kind,'composition');
 const root=el('root'), app=vue.createApp({render:()=>h('main',[part.vnode])});app.mount(root);
 return {part,root,intents,close(){app.unmount();assert.equal(JSON.stringify(state),before);}};
}
const byRole=(n,role)=>all(n,c=>c.props.role===role);
const radio=(n,label)=>only(n,c=>c.props.role==='radio'&&c.props['aria-label']===label,label);
const select=n=>only(n,c=>c.tag==='select','native text selection');
const key=(n,k)=>{let consumed=false;n.props.onKeydown({key:k,preventDefault(){consumed=true;}});assert.equal(consumed,true,k);};
const confirm=(label,value)=>({type:'Button',props:{label,action:{type:'submitIntent',value:'确认行动',set:{key:'行动',value}}},
 when:{op:'neq',args:[ref('choice'),lit('')]}});
for(const stream of [false,true]){
 let visible=true;
 const c=fixture(doc({choice:'',locked:false,行动:''},graph({disabled:'toggle'}),
  textNode('北岸：12 组已清点',eq('choice','北岸')),textNode('南岸：8 组待采样',eq('choice','南岸')),
  {type:'Metric',props:{label:'当前对象'},bind:{value:{expression:ref('choice')}}},
  {type:'Button',props:{label:'本地切换',action:{type:'updateLocalState',key:'choice',value:'南岸'}}},
  confirm('确认选中项目','按选定地点继续观测')),{permit:id=>id!=='graph'||visible,stream});
 const {root,part}=c;
 assert.equal(part.state.get('choice'),'');
 assert.equal(byRole(root,'radio').length,2);
 assert.equal(all(root,n=>n.tag==='button'&&text(n)==='确认选中项目').length,0,'no confirmation until a choice');
 const first=radio(root,'北岸'); const oldClick=first.props.onClick;
 oldClick();await nextTick();
 assert.equal(part.state.get('choice'),'北岸');assert.match(text(root),/北岸：12 组已清点/);assert.doesNotMatch(text(root),/南岸：8 组待采样/);
 assert.deepEqual(c.intents,[]);assert.equal(part.state.get('行动'),'');
 assert.equal(radio(root,'北岸').props['aria-checked'],'true');
 key(radio(root,'北岸'),'ArrowRight');await nextTick();
 assert.equal(part.state.get('choice'),'南岸');assert.match(text(root),/南岸：8 组待采样/);
 assert.equal(radio(root,'南岸').props.tabindex,0);
 const change=select(root).props.onChange;
 change({target:{value:'不存在'}});await nextTick();assert.equal(part.state.get('choice'),'南岸');
 change({target:{value:'北岸'}});await nextTick();assert.equal(part.state.get('choice'),'北岸');
 assert.equal(select(root).props.value,'北岸');
 assert.deepEqual(c.intents,[]);assert.equal(part.state.get('行动'),'');
 const other=radio(root,'南岸').props.onClick;
 visible=false;other();await nextTick();assert.equal(part.state.get('choice'),'北岸','detached event');
 visible=true;assert.equal(part.state.set('locked',true),true);other();await nextTick();
 assert.equal(part.state.get('choice'),'北岸');assert.equal(select(root).props.disabled,true);assert.equal(byRole(root,'radio').length,0);
 assert.deepEqual(c.intents,[]);
 assert.equal(part.state.set('locked',false),true);await nextTick();
 radio(root,'南岸').props.onClick();await nextTick();
 assert.deepEqual(c.intents,[]);assert.equal(part.state.get('行动'),'');
 only(root,n=>n.tag==='button'&&text(n)==='确认选中项目').props.onClick();
 assert.deepEqual(c.intents,[['确认行动',{行动:'按选定地点继续观测'}]]);
 const stale=radio(root,'北岸').props.onClick;
 c.close();stale();assert.equal(part.state.get('choice'),'南岸','unmounted surface');
}

for(const [label,value,mode] of [
 ['no binding',doc({choice:''},graph({bind:false})),'live'],
 ['undefined key',doc({},graph()),'live'],
 ['action is not an observation field',doc({行动:''},graph({selected:'行动'})),'live'],
 ['shared formal input does not gain chart writes',doc({choice:''},graph(),{type:'Input',props:{name:'choice'},bind:{value:{state:'choice'}}}),'live'],
 ['prefilled not a player choice',doc({choice:'北岸'},graph()),'live'],
 ['kind not network',doc({choice:''},graph({kind:'units'})),'live'],
 ['duplicate labels',doc({choice:''},graph({pairs:[row('北岸',0),row('北岸',1)]})),'live'],
 ['empty label',doc({choice:''},graph({pairs:[row('北岸',0),row('',1)]})),'live'],
 ['view-only replay',doc({choice:''},graph()),'replay'],
]){
 const c=fixture(value,{mode});
 assert.equal(byRole(c.root,'radio').length,0,label);
 assert.equal(all(c.root,n=>n.tag==='select'&&!!n.props.onChange).length,0,label);
 assert.deepEqual(c.intents,[]);
 if(label==='undefined key') assert.equal(c.part.state.has('choice'),false,label);
 if(label.startsWith('shared formal input')) {
  only(c.root,n=>n.tag==='input'&&n.props.name==='choice').props.onInput({target:{value:'手填'}});
  await nextTick();assert.equal(c.part.state.get('choice'),'手填',label);
 }
 if (label==='no binding') {
  assert.equal(all(c.root,n=>n.tag==='circle').length,2,'static graph has no added hit targets');
  assert.equal(all(c.root,n=>n.tag==='select').length,0,'static graph has no added selector');
 }
 c.close();
}
{
 const c=fixture(doc({choice:'',denominator:1},graph({pairs:[row('北岸',1),row('南岸',{op:'divide',args:[lit(7),ref('denominator')]})]})));
 const choose=radio(c.root,'南岸').props.onClick;
 c.part.state.set('denominator',0);choose();await nextTick();
 assert.equal(c.part.state.get('choice'),'');assert.equal(byRole(c.root,'radio').length,0);
 assert.match(text(c.root),/暂无可计算的图形/);
 c.part.state.set('denominator',2);await nextTick();
 radio(c.root,'南岸').props.onClick();await nextTick();
 assert.equal(c.part.state.get('choice'),'南岸');assert.deepEqual(c.intents,[]);c.close();
}
{
 const n=Math.min(48,COMPOSITION_LIMITS.maxSeries);
 const names=Array.from({length:n},(_,i)=>'第'+(i+1)+'号长名称观测对象');
 const c=fixture(doc({choice:''},graph({pairs:names.map((name,i)=>row(name,i)),labels:[]})));
 assert.equal(byRole(c.root,'radio').length,n);
 assert.equal(all(c.root,x=>x.tag==='option').length,n+1);
 assert.deepEqual(byRole(c.root,'radio').map(r=>r.children.filter(x=>x.tag==='text').map(text).join('')),names.map((_,i)=>String(i+1)));
 key(radio(c.root,names[0]),'End');await nextTick();
 assert.equal(c.part.state.get('choice'),names.at(-1));assert.deepEqual(c.intents,[]);c.close();
}
{
 const c=fixture(doc({choice:''},graph()),{phase:'character'});
 assert.equal(all(c.root,n=>n.tag==='circle').length,2,'create keeps the original static chart');
 assert.equal(byRole(c.root,'radio').length,0);assert.equal(all(c.root,n=>n.tag==='select').length,0);
 c.close();
}
console.log('PASS L3 network selection: one declared local value, native and SVG pointer/keyboard selection, readout and confirm coherence, denied stale/hidden/disabled/replay controls, dense labels, no network.');

