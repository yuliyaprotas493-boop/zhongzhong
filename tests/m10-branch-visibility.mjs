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
// Exercise real Vue components and the real submit collector, including handlers
// retained by a stale page. The browser gate further checks serialized requests.
const field=(id,key=id)=>({type:'Input',id,props:{name:key,placeholder:key,label:key},bind:{value:{state:key}}});
const submit=(id,label)=>({id,type:'Button',props:{label,action:{type:'submitIntent',value:'确认行动',set:{key:'行动',value:'作出决定'}}}});
const page=(id,...children)=>({id,type:'Column',children});
const results=[];
for(const type of ['Switcher','Levels']){
 for(const bound of [false,true])for(const stream of [false,true]) {
  const test=doc({loc:0,x:'',y:'',common:'',行动:''},
    {id:'view',type,props:{labels:['左侧','右侧']},...(bound?{bind:{index:{state:'loc'}}}:{}),children:[
      page('one',field('private','x'),field('shared1','common'),submit('stale','旧面送出')),
      page('two',field('visible','y'),field('shared2','common'))]},
    submit('current','当前送出'));
  const c=fixture(test,{stream});
  const input=k=>only(c.root,n=>n.tag==='input'&&n.props.name===k,k);
  const button=k=>only(c.root,n=>n.tag==='button'&&text(n)===k,k);
  const typeIn=async (key,value)=>{input(key).props.onInput({target:{value}});await nextTick()};
  const click=async label=>{button(label).props.onClick();await nextTick()};
  await typeIn('x','只留在左侧');await typeIn('common','两面都显示');
  const oldSubmit=button('旧面送出').props.onClick, oldInput=input('x').props.onInput;
  await click('右侧');
  assert.equal(input('common').props.value,'两面都显示');
  oldInput({target:{value:'过期写入'}});oldSubmit();await nextTick();
  assert.equal(c.intents.length,0,'A hidden page cannot submit');
  await typeIn('y','留这句话');await click('左侧');
  assert.equal(input('x').props.value,'只留在左侧');
  await click('右侧');assert.equal(input('y').props.value,'留这句话');
  await click('当前送出');
  assert.deepEqual(c.intents,[['确认行动',{y:'留这句话',common:'两面都显示',行动:'作出决定'}]]);
  c.close();results.push(type+'-'+(stream?'stream':'complete')+'-'+(bound?'bound':'local'));
 }
}
console.log(JSON.stringify({cases:results,network:0,worldWrites:0}));
