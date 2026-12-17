import assert from 'node:assert/strict';
import {recoverIslands,matchesRecoveryFence} from '../src/wanshi/genui/fallback/recoverIslands.ts';
import {parseAssistantV2Compositions,GenuiMessageStream} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const env=(root,state)=>({schema:'wanshi-composition',version:1,root,...(state?{state}:{})});
const fence=(root,state)=>'```wanshi-ui\n'+JSON.stringify(env(root,state))+'\n```';
const col=(...children)=>({type:'Column',children});
const text=t=>({type:'Text',props:{text:t}});
const broken={type:'Unknown',props:{secret:'不展示'}};
const slider=(key='q')=>({type:'Slider',props:{name:'数量',min:0,max:10,step:1},bind:{value:{state:key}}});
const metric=(key='q')=>({type:'Metric',props:{label:'实时数量'},bind:{value:{expression:{op:'multiply',args:[{ref:key},{literal:2}]}}}});
const local=(q)=>({...col(slider(),metric(),{type:'Button',props:{label:'复原',action:{type:'updateLocalState',key:'q',value:q}}}),state:{q}});
const radio={type:'Radio',state:{choice:'a'},props:{name:'选择',options:[{value:'a',label:'甲'},{value:'b',label:'乙',disabled:true},{value:'c',label:'丙'}]},bind:{value:{state:'choice'}}};
const submit={type:'Button',props:{label:'提交',action:{type:'submitIntent',value:'确认行动'}}};
const scene={type:'Scene',props:{label:'局部示意',params:['r=3:1:8:1:半径'],objects:['circle,50,40,$r,p0']}};
const context={allowUnlistedRanges:true,allowedIntents:['确认行动']};
let visible=true;
const raw=fence(col(local(3),broken,local(7),submit,radio,scene,slider('shared')),{shared:4});
const get=raw=>recoverIslands(raw,context,()=>visible,'live');
// Node-level pruning: the external-state slider now survives as a degraded
// placeholder island (5th), instead of sinking the whole recovery.
const result=get(raw);assert.ok(result);assert.equal(result.count,5);assert.equal(result.spec.root.children.length,5);
// Mount the actual renderer's wrapper setup in the Vue test double. Events
// invoke production dispatchBindingUpdate / dispatchAction / local room state.
const draws=result.vnode.children.slice(1).map(v=>v.children.default()[0].type.setup());
const visit=(node,predicate)=>{if(!node||typeof node!=='object')return; if(predicate(node))return node;const children=Array.isArray(node.children)?node.children:node.children?.default?.()??[];for(const c of children){const match=visit(c,predicate);if(match)return match;}};
const find=(draw,name)=>{const v=visit(draw(),n=>n.type?.name===`Genui${name}`);assert.ok(v,name);return v;};
const emit=(node,component,value,prop='value',userInitiated=true)=>node.props.onAction({component,prop,value,userInitiated});
// Expand mock-Vue vnode slots: security assertions check what actually mounts.
const drawnText=(node,out=[],depth=0)=>{if(!node||typeof node!=='object'||depth>30)return out;if(Array.isArray(node)){node.forEach(n=>drawnText(n,out,depth+1));return out;}const name=typeof node.type==='string'?node.type:node.type?.name;if(name)out.push(name);if(node.props)for(const k of ['text','label','caption','value'])if(typeof node.props[k]==='string'||typeof node.props[k]==='number')out.push(`${k}=${node.props[k]}`);const ch=node.children;if(Array.isArray(ch))ch.forEach(c=>drawnText(c,out,depth+1));else if(typeof ch==='string')out.push(ch);else if(ch&&typeof ch.default==='function')drawnText(ch.default(),out,depth+1);return out;};
const islandDrawn=r=>r.vnode.children.slice(1).map(v=>drawnText(v.children.default()[0].type.setup()()).join('\n'));
assert.equal(find(draws[0],'Metric').props.value,6);assert.equal(find(draws[1],'Metric').props.value,14);
emit(find(draws[0],'Slider'),'Slider',5);assert.equal(find(draws[0],'Metric').props.value,10);assert.equal(find(draws[1],'Metric').props.value,14);
emit(find(draws[0],'Slider'),'Slider',11);assert.equal(find(draws[0],'Metric').props.value,10);
emit(find(draws[0],'Slider'),'Slider',4,'value',false);assert.equal(find(draws[0],'Metric').props.value,10);
emit(find(draws[0],'Button'),'Button',null,'action');assert.equal(find(draws[0],'Metric').props.value,6);
emit(find(draws[2],'Radio'),'Radio','b');assert.equal(find(draws[2],'Radio').props.value,'a');
emit(find(draws[2],'Radio'),'Radio','c');assert.equal(find(draws[2],'Radio').props.value,'c');
visible=false;emit(find(draws[0],'Slider'),'Slider',8);assert.equal(find(draws[0],'Metric').props.value,6);visible=true;
assert.ok(!JSON.stringify(result.spec).includes('submitIntent'));
assert.ok(!JSON.stringify(result.spec).includes('不展示')&&!JSON.stringify(result.spec).includes('secret'));
// The 5th island is only a placeholder caption: no slider/button mounts for
// the external-state control, and the submit button mounts nowhere.
{const drawn=islandDrawn(result);assert.equal(drawn.length,5);
 assert.match(drawn[4],/数量（暂不可用）/);assert.ok(!/GenuiSlider|GenuiButton/.test(drawn[4]),drawn[4]);
 assert.ok(!drawn.join('\n').includes('不展示')&&!drawn.join('\n').includes('label=提交'),drawn.join('\n')); }
// Exact original dependency, ancestor, identity, external data and layout guards.
// New semantics: a bad branch prunes/degrades only itself (placeholder or empty
// island) instead of sinking recovery — but a guard branch's button/control
// must never mount, secret content must never appear, and authority/identity
// violations (data bind, duplicate id, unbound radio, root when) still yield
// no island at all. [root, expectedCount|undefined, forbiddenDrawn, requiredDrawn]
for(const [root,count,forbidden,required] of [
 [col(slider('missing'),broken),1,/GenuiSlider|GenuiButton/,/数量（暂不可用）/],
 [{...col(local(3),broken),when:{literal:false}},undefined],
 [{...col(local(3),broken),props:{hidden:true}},1,/GenuiButton|GenuiSlider|GenuiMetric|复原|实时数量/],
 [col({...local(3),when:{literal:false}},broken),1,/GenuiButton|GenuiSlider|GenuiMetric|复原|实时数量/],
 [col({...local(3),state:{q:3},children:[slider('shared')]},broken),1,/GenuiSlider|GenuiButton/,/数量（暂不可用）/],
 [col({...local(3),id:'same'},{...broken,id:'same'}),undefined],
 [col({...local(3),children:[slider(),submit]},broken),1,/GenuiButton|submitIntent|label=提交/,/暂不可用/],
 [col({...slider(),bind:{value:{data:'stats.health'}}},broken),undefined],
 [col({...radio,bind:undefined,state:undefined},broken),undefined],
 // Disclosure is no longer opaque: it renders inline and its local room works.
 [col({type:'Disclosure',props:{label:'隐'},children:[local(3)]},broken),1,null,/GenuiDisclosure[\s\S]*GenuiButton[\s\S]*label=复原/],
 [col({type:'Scene',props:{objects:[]},bind:{input1:{state:'shared'}}},broken),1,/GenuiScene|GenuiButton/,/数据暂不可用/],
]){
 const r=get(fence(structuredClone(root),{shared:2}));
 if(count===undefined){assert.equal(r,undefined,JSON.stringify(root));continue;}
 assert.ok(r,JSON.stringify(root));assert.equal(r.count,count,JSON.stringify(root));
 assert.ok(!JSON.stringify(r.spec).includes('不展示')&&!JSON.stringify(r.spec).includes('submitIntent'),JSON.stringify(root));
 const drawn=islandDrawn(r).join('\n');
 assert.ok(!drawn.includes('不展示'),drawn);
 if(forbidden)assert.ok(!forbidden.test(drawn),drawn);
 if(required)assert.match(drawn,required);
}
assert.equal(get(fence(col(local(3),broken),{q:9})),undefined);
assert.equal(get(fence(col(local(3),broken)).slice(0,-3)),undefined);
assert.equal(get(fence(col({...local(3),state:{q:3},children:[slider(),{type:'Metric',id:'fact',props:{label:'事实',value:1}}]},broken)).replace('"version":1','"version":2')),undefined);
const conflict=fence(col({...local(3),children:[slider(),{type:'Metric',id:'fact',props:{label:'事实',value:1}}]},broken));
{const factR=recoverIslands(conflict,{...context,facts:{fact:{value:9}}},()=>true,'live');
 // Fact conflict degrades only that metric to a placeholder showing the
 // original literal, never the host fact value as a live metric.
 assert.ok(factR);assert.equal(factR.count,1);
 const drawn=islandDrawn(factR).join('\n');
 assert.match(drawn,/事实：1（数据暂不可用）/);assert.ok(!drawn.includes('GenuiMetric')&&!drawn.includes('事实：9'),drawn);}
const capped=get(fence(col(...Array.from({length:10},()=>local(1)),broken)));assert.equal(capped.count,8);
const hist=recoverIslands(raw,context,()=>true,'replay');assert.ok(hist);const hd=hist.vnode.children[1].children.default()[0].type.setup();assert.equal(find(hd,'Slider').props.onAction,undefined);assert.equal(find(hd,'Metric').props.value,6);
const tail=fence(text('正常后续作品'));const all='小说前文。\n'+raw+'\n'+tail+'\n小说尾文。';
assert.equal(matchesRecoveryFence(all,raw,0),true);assert.equal(matchesRecoveryFence(all,raw,1),false);assert.equal(matchesRecoveryFence(all,tail,1),true);assert.equal(matchesRecoveryFence('```txt\n'+raw+'\n```',raw,0),false);
let writes=0,actions=0;
function run({chunks,mode='live',prior,wire=2,phase='life',source=all,reopening=false,input=all}={}){
 const state={phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:wire,content:source,...(prior?{compositions:[prior]}:{})}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const before=JSON.stringify(state),ctx=newCtx(state,0),host={save:{id:'omega02',state},genre:'wuxia',messageId:'0',mode,reopening,storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};
 let r;if(chunks){const stream=new GenuiMessageStream(ctx,host);for(const c of chunks)stream.push(c);stream.push('',true);r={blocks:ctx.blocks,compositions:stream.compositions,failed:stream.fenceFailed};}else r=parseAssistantV2Compositions(input,ctx,host,true);
 assert.equal(JSON.stringify(state),before);return r;
}
// Main path: node-level pruning keeps fence 0 as a normal composition (the
// broken node is replaced by an inert caption, siblings retained), so no isolated recovery is
// needed and the fence does not fail. Secret content is pruned from the spec.
const live=run();assert.equal(live.failed,false);assert.ok(!live.compositions.some(p=>p.isolatedRecovery));
assert.equal(live.compositions.filter(p=>p.kind==='composition').length,2);
// Open mode retains an generic inert caption for an unknown leaf.
const mainChildren=live.compositions.find(p=>p.fenceIndex===0).spec.root.children;
assert.equal(mainChildren.length,7);
assert.equal(mainChildren[1].type,'Caption');
assert.equal(mainChildren[1].props.text,'部分界面暂不可用');
assert.ok(!JSON.stringify(mainChildren[1]).includes('secret'));
assert.ok(live.compositions.some(p=>p.kind==='composition'&&p.fenceIndex===1&&!p.isolatedRecovery));
assert.ok(!JSON.stringify(live.compositions.map(p=>p.spec)).includes('不展示'));
assert.match(live.blocks.map(b=>b.text).join('\n'),/小说前文。[\s\S]*小说尾文。/);
const ref=JSON.stringify(live.compositions.map(p=>[p.kind,p.fenceIndex,p.isolatedRecovery,p.spec]));
for(let i=0;i<=all.length;i++)assert.equal(JSON.stringify(run({chunks:[all.slice(0,i),all.slice(i)]}).compositions.map(p=>[p.kind,p.fenceIndex,p.isolatedRecovery,p.spec])),ref,`split ${i}`);
for(const args of [{mode:'replay',prior:{validated:false,at:0}},{reopening:true,prior:{validated:false,at:0}}]){
 const r=run(args),island=r.compositions.find(p=>p.isolatedRecovery);
 assert.ok(island);assert.equal(island.fenceIndex,0);assert.equal(island.state,undefined);assert.equal(island.receipt,undefined);
 assert.equal(island.spec.root.children.length,5);
 assert.ok(!JSON.stringify(island.spec).includes('submitIntent')&&!JSON.stringify(island.spec).includes('不展示'));
}
const originallyValid=fence(col(local(3),submit));
const reopened=run({reopening:true,prior:{validated:false,at:0},source:originallyValid,input:originallyValid});
assert.equal(reopened.compositions.filter(p=>p.kind==='composition').length,1);assert.ok(reopened.compositions.some(p=>p.isolatedRecovery));
const many=Array.from({length:10},()=>raw).join('\n');
const manyResult=run({source:many,input:many});
assert.equal(manyResult.failed,false);
assert.equal(manyResult.compositions.filter(p=>p.isolatedRecovery).length,0);
assert.equal(manyResult.compositions.filter(p=>p.kind==='composition').length,10);
assert.equal(writes,0); // Fresh/recovered paths never touch host persistence.
for(const prior of [{validated:true,at:1},{validated:false,at:0,submitted:'x'},{validated:false,at:0,stateHash:'x'}])assert.ok(!run({prior}).compositions.some(p=>p.isolatedRecovery));
assert.ok(!run({wire:1}).compositions.some(p=>p.isolatedRecovery));assert.ok(!run({phase:'character'}).compositions.some(p=>p.isolatedRecovery));assert.ok(!run({source:'普通正文'}).compositions.some(p=>p.isolatedRecovery));
assert.equal(actions,0); // Existing submitted-receipt cleanup is outside recovery.
console.log(`PASS Omega02: 5 islands (4 live + 1 placeholder), real local event dispatch and cross-island isolation, guard branches never mount a clickable Button, secret never exposed, main path prunes instead of failing, ${all.length+1} split points, zero host writes/actions (mock Vue).`);
