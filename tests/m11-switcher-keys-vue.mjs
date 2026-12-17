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
for(const stream of [false,true])for(const bound of [false,true]) {
 const test=doc({page:0,私信:'',落款:'',行动:''},
  {type:'Switcher',id:'view',props:{labels:['侧面','中间','背面']},...(bound?{bind:{index:{state:'page'}}}:{}),children:[
    page('pa',field('letter','私信')),page('pb',textNode('后文')),page('pc',field('name','落款'))]},
  submit('go','只交当前页'));
 const c=fixture(test,{stream});
 const tabs=()=>styled(c.root,'g-switch-tab');
 const button=k=>only(c.root,e=>e.tag==='button'&&text(e)===k,k);
 const input=k=>only(c.root,n=>n.tag==='input'&&n.props.name===k,k);
 const current=()=>tabs().findIndex(t=>t.props['aria-pressed']==='true');
 const swipe=only(c.root,n=>cls(n,'g-switch-panel'));
 for(const key of ['start','move','end','cancel'])assert.equal(typeof swipe.props['onTouch'+key+'Passive'],'function',key);
 const docFocus={activeElement:null},called=[];
 let scrolled=false;
 for(const n of tabs())Object.assign(n,{isConnected:true,closest:()=>null,parentElement:{children:tabs()},ownerDocument:docFocus,
   getAttribute:key=>n.props[key],focus(opts){if(opts?.preventScroll!==true)scrolled=true;called.push(text(n));docFocus.activeElement=n;}});
 const press=async(key,extra={},blur=false)=>{
  const t=tabs()[current()];let prevented=0;
  docFocus.activeElement=t;
  t.props.onKeydown({currentTarget:t,key,preventDefault:()=>++prevented,...extra});
  if(blur)docFocus.activeElement=null;
  await nextTick();await Promise.resolve();
  return prevented;
 };
 input('私信').props.onInput({target:{value:'不交的内容'}});await nextTick();
 for(const mode of ['isComposing','defaultPrevented','metaKey','ctrlKey','shiftKey','altKey']){
  assert.equal(await press('ArrowRight',{[mode]:true}),0);assert.equal(current(),0);
 }
 assert.equal(await press('ArrowDown'),0);
 assert.equal(await press('ArrowLeft'),1);assert.equal(current(),0);
 assert.equal(await press('ArrowRight'),1);assert.equal(current(),1);assert.equal(docFocus.activeElement,tabs()[1]);
 assert.equal(await press('End'),1);assert.equal(current(),2);assert.equal(docFocus.activeElement,tabs()[2]);
 input('落款').props.onInput({target:{value:'一行'}});await nextTick();
 assert.equal(await press('Home',{},true),1);assert.equal(current(),0);assert.equal(docFocus.activeElement,null);
 assert.equal(input('私信').props.value,'不交的内容');
 button('背面').props.onClick();await nextTick();
 assert.equal(input('落款').props.value,'一行');
 assert.deepEqual(called,['中间','背面']);assert.equal(scrolled,false);assert.equal(c.intents.length,0);
 button('只交当前页').props.onClick();await nextTick();
 assert.deepEqual(c.intents,[['确认行动',{落款:'一行',行动:'作出决定'}]]);
 c.close();results.push({stream,bound});
}
for(const spec of [{type:'Levels'},{type:'Switcher',opaque:true},{type:'Switcher',labels:['一']}]) {
 const test=doc({}, {type:spec.type,props:{labels:spec.labels||['一','二']},children:[textNode('第一段。'),...(spec.labels?[]:[textNode('第二段。')])]});
 const c=fixture(test,{permit:()=>!spec.opaque});
 const region=only(c.root,n=>cls(n,'g-switch-panel'));
 assert.equal(region.props.onTouchstartPassive,undefined);
 for(const t of styled(c.root,'g-switch-tab'))assert.equal(t.props.onKeydown,undefined);
 c.close();
}
console.log(JSON.stringify({cases:results,noninteractive:3,network:0,worldWrites:0}));

