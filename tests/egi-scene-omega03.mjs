import assert from 'node:assert/strict';
import {recoverIslands} from '../src/wanshi/genui/fallback/recoverIslands.ts';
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
const submit={type:'Button',props:{label:'提交',action:{type:'submitIntent',value:'确认行动'}}};
const context={allowUnlistedRanges:true,allowedIntents:['确认行动']};
const get=(root,state,mode='live',limit)=>recoverIslands(fence(root,state),context,()=>true,mode,limit);
const parent=(type,props,children,id)=>({type,props,children,...(id?{id}:{})});
const deep=col(parent('Container',{surface:'paper'},[parent('Row',{wrap:true},[broken,parent('Container',{padding:1},[local(3),broken],'panel')]),local(7),submit]),text('原始文字保留'));
const result=get(deep);assert.ok(result);assert.equal(result.count,2);
assert.equal(result.spec.root.children[0].type,'Container');assert.equal(result.spec.root.children[0].children[0].type,'Row');assert.equal(result.spec.root.children[0].children[0].children[0].id,'panel');
assert.ok(!JSON.stringify(result.spec).includes('submitIntent'));
assert.ok(!JSON.stringify(result.spec).includes('不展示')&&!JSON.stringify(result.spec).includes('secret'));
const draws=result.vnode.children.slice(1).map(v=>v.children.default()[0].type.setup());
function visit(node,predicate){if(!node||typeof node!=='object')return;if(predicate(node))return node;for(const c of Array.isArray(node.children)?node.children:node.children?.default?.()??[]){const match=visit(c,predicate);if(match)return match;}}
const find=(draw,name)=>{const v=visit(draw(),n=>n.type?.name===`Genui${name}`);assert.ok(v,name);return v;};
const emit=(node,value)=>node.props.onAction({component:'Slider',prop:'value',value,userInitiated:true});
// Expand mock-Vue vnode slots: security assertions check what actually mounts.
const drawnText=(node,out=[],depth=0)=>{if(!node||typeof node!=='object'||depth>30)return out;if(Array.isArray(node)){node.forEach(n=>drawnText(n,out,depth+1));return out;}const name=typeof node.type==='string'?node.type:node.type?.name;if(name)out.push(name);if(node.props)for(const k of ['text','label','caption','value'])if(typeof node.props[k]==='string'||typeof node.props[k]==='number')out.push(`${k}=${node.props[k]}`);const ch=node.children;if(Array.isArray(ch))ch.forEach(c=>drawnText(c,out,depth+1));else if(typeof ch==='string')out.push(ch);else if(ch&&typeof ch.default==='function')drawnText(ch.default(),out,depth+1);return out;};
const islandDrawn=r=>r.vnode.children.slice(1).map(v=>drawnText(v.children.default()[0].type.setup()()).join('\n'));
assert.equal(find(draws[0],'Metric').props.value,6);assert.equal(find(draws[1],'Metric').props.value,14);
emit(find(draws[0],'Slider'),5);assert.equal(find(draws[0],'Metric').props.value,10);assert.equal(find(draws[1],'Metric').props.value,14);
assert.equal(get(deep,undefined,'live',1).count,1);assert.equal(get(deep,undefined,'live',0),undefined);
assert.equal(find(get(deep,undefined,'replay').vnode.children[1].children.default()[0].type.setup(),'Slider').props.onAction,undefined);
// A valid closed subtree should remain ONE island; its siblings can share its own local room.
const intact=col(parent('Container',{surface:'paper'},[local(4)]),broken);assert.equal(get(intact).count,1);
// No inferred authority, no guard removal, no duplicate ancestor IDs and no state imports.
const hidden=[
 {...col(local(3),broken),when:{literal:false}},
 {...col(local(3),broken),repeat:'facts.items'},
 {...col(local(3),broken),props:{hidden:true}},
 {type:'Popup',props:{title:'隐藏'},children:[col(local(3),broken)]},
 {type:'Unknown',children:[col(local(3),broken)]},
 {...col(local(3),broken),state:{q:1}},
 {...col(local(3),broken),state:{'bad key':1}},
 {...col(local(3),broken),bind:{gap:{state:'x'}}},
 {...col(local(3),broken),derived:{x:{literal:1}}},
 {...col(slider('outer'),broken),state:{outer:3}},
];
// New semantics per case: most guarded/authority wrappers still yield no
// island; a hidden-alias branch yields only an EMPTY island (its button and
// controls never mount), and an outer-state slider degrades to a placeholder
// caption. In every case the safe sibling local(8) is the ONLY clickable
// button that mounts, and secret content never appears.
const aloneCounts=[undefined,undefined,1,undefined,undefined,undefined,undefined,undefined,undefined,1];
const safeCounts=[1,1,2,1,1,1,1,1,1,2];
hidden.forEach((h,i)=>{
 const alone=get(col(structuredClone(h),broken));
 if(aloneCounts[i]===undefined)assert.equal(alone,undefined,JSON.stringify(h));
 else{
  assert.ok(alone,JSON.stringify(h));assert.equal(alone.count,aloneCounts[i],JSON.stringify(h));
  const drawn=islandDrawn(alone).join('\n');
  assert.ok(!/GenuiButton|GenuiSlider|GenuiMetric|复原|实时数量|不展示/.test(drawn),drawn);
  if(i===9)assert.match(drawn,/数量（暂不可用）/);
 }
 const safe=get(col(structuredClone(h),broken,local(8)));
 assert.ok(safe,JSON.stringify(h));assert.equal(safe.count,safeCounts[i],JSON.stringify(h));
 assert.ok(!JSON.stringify(safe.spec).includes('不展示')&&!JSON.stringify(safe.spec).includes('submitIntent'),JSON.stringify(h));
 const drawn=islandDrawn(safe).join('\n');
 assert.equal((drawn.match(/GenuiButton/g)||[]).length,1,drawn);
 assert.match(drawn,/value=16/);assert.ok(!drawn.includes('不展示'),drawn);
});
assert.equal(get({...col(local(3),broken),id:'dup',children:[local(3),{...broken,id:'dup'}]}),undefined);
assert.equal(get(col({...col(local(3),broken),id:'dup'},{...broken,id:'dup'})),undefined);
{const grid=get(col(parent('Grid',{},[local(3),broken]),broken));
 // Grid columns are defaulted by pruning, not guessed content: the intact
 // local room inside is retained and works; the broken sibling is pruned.
 assert.ok(grid);assert.equal(grid.count,1);
 const drawn=islandDrawn(grid).join('\n');
 assert.match(drawn,/GenuiSlider[\s\S]*value=6[\s\S]*GenuiButton/);assert.ok(!drawn.includes('不展示'),drawn);}
assert.equal(get(col(col(local(3),broken),broken),{q:3}),undefined);
{const outer=get(col(col(slider('outer'),broken),broken),{outer:2});
 // External-state slider degrades to a placeholder caption only: no slider
 // or button mounts and the external value is not imported.
 assert.ok(outer);assert.equal(outer.count,1);
 const drawn=islandDrawn(outer).join('\n');
 assert.match(drawn,/数量（暂不可用）/);assert.ok(!/GenuiSlider|GenuiButton/.test(drawn),drawn);}
// Preserve valid recovery at the last original renderable depth, but never hoist a too-deep control.
let near=local(3);for(let i=0;i<7;i++)near=col(near,broken);assert.ok(get(near));
let far=local(3);for(let i=0;i<10;i++)far=col(far,broken);assert.equal(get(far),undefined);
// One pathological work has a bounded search budget, while normal following works remain independent.
const wide=col(...Array.from({length:55},()=>parent('Grid',{},[broken])),local(3));assert.equal(get(wide),undefined);
const raw=fence(deep),tail=fence(text('后续作品')),all='小说前文。\n'+raw+'\n'+tail+'\n小说尾文。';
let writes=0,actions=0;
function run({input=all,source=all,chunks,meta=false,mode='live'}={}){
 const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,content:source,...(meta?{turnKind:'meta'}:{})}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const before=JSON.stringify(state),ctx=newCtx(state,0),host={save:{id:'omega03',state},genre:'wuxia',messageId:'0',mode,storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};
 let r;if(chunks){const stream=new GenuiMessageStream(ctx,host);for(const c of chunks)stream.push(c);stream.push('',true);r={blocks:ctx.blocks,compositions:stream.compositions,failed:stream.fenceFailed};}else r=parseAssistantV2Compositions(input,ctx,host,true);
 assert.equal(JSON.stringify(state),before);return r;
}
// Main path: node-level pruning keeps fence 0 as a normal composition —
// broken nodes pruned, both local rooms and the reliable original text
// retained — so no isolated recovery is needed and the fence does not fail.
const live=run();assert.equal(live.failed,false);
assert.equal(live.compositions.filter(p=>p.isolatedRecovery).length,0);
assert.equal(live.compositions.filter(p=>p.kind==='composition').length,2);
assert.equal(live.compositions.find(p=>p.fenceIndex===0).spec.root.children.length,2);
assert.ok(live.compositions.some(p=>p.kind==='composition'&&p.fenceIndex===1&&!p.isolatedRecovery));
{const spec=JSON.stringify(live.compositions.map(p=>p.spec));
 assert.ok(spec.includes('原始文字保留'));assert.ok(!spec.includes('不展示')&&!spec.includes('secret'));}
const stable=r=>JSON.stringify([r.blocks.map(b=>b.text),r.compositions.map(p=>[p.kind,p.fenceIndex,p.isolatedRecovery,p.spec])]);
const reference=stable(live);for(let i=0;i<=all.length;i++)assert.equal(stable(run({chunks:[all.slice(0,i),all.slice(i)]})),reference,`split ${i}`);
// The raw substring can occur in an ordinary code block or at the wrong fence.
// No isolated recovery is authorized there; the main prune path still must
// not leak the broken node's secret into spec or prose blocks.
for(const args of [{source:'```txt\n'+all+'\n```'},{source:tail+'\n'+all},{meta:true}]){
 const r=run(args);assert.ok(!r.compositions.some(p=>p.isolatedRecovery));assert.ok(!r.blocks.map(b=>b.text).join('\n').includes('原始文字保留'));
 assert.ok(!JSON.stringify(r.compositions.map(p=>p.spec)).includes('不展示'));
 assert.ok(!r.blocks.map(b=>b.text).join('\n').includes('不展示'));
}
assert.equal(writes,0);assert.equal(actions,0);
console.log(`PASS Omega03: deep independent branches, maximal subtree retention, guarded ancestors prune fail-closed with only the safe sibling button mounting, secret never exposed, reliable original text retained on the main path, depth/work budget, isolated event dispatch, ${all.length+1} split points, zero host writes/actions (mock Vue).`);
