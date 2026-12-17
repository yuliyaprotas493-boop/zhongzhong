import assert from 'node:assert/strict';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {tryEvaluateExpression} from '../src/wanshi/genui/binding/index.ts';
import {parseAssistantV2Compositions,GenuiMessageStream,stampProtocol} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const env=(root,state)=>({schema:'wanshi-composition',version:1,root,...(state===undefined?{}:{state})});
const col=(...children)=>({type:'Column',children});
const text=t=>({type:'Text',props:{text:t}});
const metric=(expression)=>({type:'Metric',props:{label:'读数'},bind:{value:{expression}}});
const lit=literal=>({literal}); const op=(op,...args)=>({op,args});
const slider=(key='q')=>({type:'Slider',props:{name:'数量',min:0,max:10,step:2},bind:{value:{state:key}}});
const radio=(props={},bind={value:{state:'choice'}})=>({type:'Radio',props:{name:'选择',...props},bind});
const button=(action={type:'submitIntent',value:'确认行动'})=>({type:'Button',props:{label:'确认',action}});
const table=(rows)=>({type:'DataGrid',props:{columns:['item','number'],rows}});
const graph=(stateKey='series')=>({type:'FChart',props:{kind:'stack',label:'物资',labels:['甲','乙','丙']},bind:{data:{state:stateKey}}});
const island={...col({...slider(),props:{...slider().props,step:1}},metric(op('multiply',{ref:'q'},lit(2)))),state:{q:3}};
const fence=v=>'```wanshi-ui\n'+JSON.stringify(v)+'\n```';
const empty={has:()=>false,get:()=>undefined};
const n=(spec,old=false)=>normalizeCompositionSpec(structuredClone(spec),old);
// IEEE-754 is not associative; nested arithmetic must retain its original result.
const calc=op('add',lit(1e16),op('add',lit(-1e16),lit(1)));
assert.deepEqual(tryEvaluateExpression(calc,empty),{ok:true,value:0});
assert.deepEqual(tryEvaluateExpression(n(env(metric(calc))).root.bind.value.expression,empty),{ok:true,value:0});
assert.deepEqual(tryEvaluateExpression(n(env(metric(calc)),true).root.bind.value.expression,empty),{ok:true,value:1});
const overflow=op('multiply',lit(0),op('multiply',lit(1e308),lit(1e308)));
assert.equal(tryEvaluateExpression(overflow,empty).ok,false);
// 节点级修剪：溢出表达式的 Metric 降级为可见占位，不再整树失败、也不留坏绑定。
const overflowPruned=n(env(metric(overflow)));
assert.equal(overflowPruned.root.type,'Caption');assert.ok(overflowPruned.root.props.text.includes('读数'));assert.ok(overflowPruned.root.props.text.includes('暂不可用'));assert.equal(overflowPruned.root.bind,undefined);
const not=op('not',op('not',lit('selected')));
assert.deepEqual(tryEvaluateExpression(n(env({...text('隐私'),when:not})).root.when,empty),{ok:true,value:true});
const shorthand=env({...radio(),children:[text('甲'),{type:'Column',children:[text('乙')]}]},{choice:''});
assert.deepEqual(n(shorthand).root.props.options,[{label:'甲',value:'甲'},{label:'乙',value:'乙'}]);
let writes=0,actions=0;
function run(raw,{mode='live',chunks,old=false,receipt,reopening=false}={}){
 const msg={role:'assistant',content:raw}; stampProtocol(msg); if(old)delete msg.wireNormalization; if(receipt)msg.compositions=receipt;
 const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[msg],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const before=JSON.stringify(state),ctx=newCtx(state,0),host={save:{id:'omega04',state},genre:'wuxia',messageId:'0',mode,reopening,storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};
 let r;if(chunks){const stream=new GenuiMessageStream(ctx,host);for(const c of chunks)stream.push(c);stream.push('',true);r={blocks:ctx.blocks,compositions:stream.compositions,failed:stream.fenceFailed};}else r=parseAssistantV2Compositions(raw,ctx,host,true);
 assert.equal(JSON.stringify(state),before);return r;
}
const good=r=>r.compositions.filter(p=>p.kind==='composition'&&!p.isolatedRecovery);
const snapshots=r=>JSON.stringify([r.failed,r.blocks.map(b=>b.text),r.compositions.map(p=>[p.kind,p.fenceIndex,p.isolatedRecovery,p.spec])]);
const valid=[env(metric(calc)),shorthand,env(slider(),{q:4}),env(table([['药',0],['米',3]])),env(graph(),{series:[{label:'库存',values:[0,3,5]}]}),env(radio({options:['甲','乙']}, {value:{state:'choice'}}),{choice:''}),env(button(),[{key:'q',value:3}])];
for(const [i,v] of valid.entries()) {const r=run(fence(v));assert.equal(r.failed,false,`valid ${i}: ${JSON.stringify(r.compositions)}`);assert.equal(good(r).length,1);}
const live=run(fence(valid[0]));const receipt=[{validated:true,at:1}];
for(const mode of [{mode:'replay',receipt},{mode:'live',reopening:true,receipt}]) {const r=run(fence(valid[0]),mode);assert.equal(r.failed,false);assert.deepEqual(good(r)[0].spec,good(live)[0].spec);}
assert.equal(tryEvaluateExpression(good(run(fence(valid[0]),{mode:'replay',old:true,receipt}))[0].spec.root.bind.value.expression,empty).value,1);
const faults=[
 ['missing metric state',{type:'Metric',props:{label:'余额',value:123},bind:{value:{state:'missing'}}}],
 ['missing slider state',slider('missing')],
 ['out-of-range slider',slider(),{q:15}],
 ['off-grid slider',slider(),{q:3}],
 ['missing slider bounds',{type:'Slider',props:{name:'数量',step:1},bind:{value:{state:'q'}}},{q:2}],
 ['guarded choice child',{...radio(),children:[text('甲'),{...text('乙'),when:lit(false)}]},{choice:''}],
 ['ambiguous duplicate choice',{...radio(),children:[text('甲'),text('甲')]},{choice:''}],
 ['hidden choice via child props',{...radio(),children:[text('甲'),{type:'Column',props:{hidden:true},children:[text('乙')]}]},{choice:''}],
 ['missing chart point',graph(),{series:[{label:'库存',values:[0,'未知',5]}]}],
 ['missing series values',graph(),{series:[{label:'库存'}]}],
 ['duplicate state',slider(),[{key:'q',value:2},{key:'q',value:4}]],
 ['bad action',button({type:'updateLocalState',key:'q',value:{unknown:3}}),{q:4}],
 ['unknown action guard',{...button(),props:{...button().props,disabled:'maybe'}}],
 ['conflicting guard',{...button(),disabled:true,props:{...button().props,disabled:false}}],
 ['conflicting binding guard',{...button(),props:{...button().props,disabled:true},bind:{disabled:{state:'guard'}}},{guard:false}],
 ['conflicting when',{...button(),when:lit(true),bind:{when:{expression:lit(false)}}}],
 ['invalid row width',table([['药',0,4]])],
 ['unresolved table cell',table([{item:'药',number:{ref:'missing'}}])],
 ['missing row data',{type:'DataGrid',props:{columns:['item']}}],
 ['missing expression ref',{type:'Metric',props:{label:'余额',value:123},bind:{value:{expression:{ref:'missing'}}}}],
 ['invalid leaf child',{...text('有效'),children:[button()]}],
 ['unknown option guard',radio({}, {value:{state:'choice'},options:{state:'options'}}),{choice:'',options:[{value:'甲',label:'甲'},{value:'乙',label:'乙',disabled:'true'}]}],
 ['malformed expression arity',metric(op('add',lit(2)))],
];
// 节点级修剪新语义：坏节点只剪自己/降级占位，完好兄弟保留，整树不再陪葬；
// 只有重复 state 声明与冲突绑定 guard 仍整树失败并留可读摘录。
// 安全底线不变：guard/坏动作按钮不许以可点 Button 挂载，隐藏内容不许泄露。
const walk=(node,out=[])=>{if(!node||typeof node!=='object')return out;out.push(node);for(const c of node.children??[])walk(c,out);return out;};
const mountedNodes=r=>r.compositions.filter(p=>p.kind==='composition').flatMap(p=>walk(p.spec?.root));
const stillFailed=new Set(['duplicate state','conflicting binding guard']);
// out-of-range/off-grid slider 初值是模型预填，live 清回最小档后滑杆合法挂载（2026-12-15 预填清零），不再算坏节点。
const absentType={'missing metric state':'Metric','missing slider state':'Slider','missing slider bounds':'Slider','guarded choice child':'Radio','ambiguous duplicate choice':'Radio','hidden choice via child props':'Radio','missing chart point':'FChart','missing series values':'FChart','bad action':'Button','conflicting guard':'Button','conflicting when':'Button','invalid row width':'DataGrid','unresolved table cell':'DataGrid','missing row data':'DataGrid','missing expression ref':'Metric','unknown option guard':'Radio','malformed expression arity':'Metric'};
const noPlaceholder=new Set(['conflicting guard','conflicting when','invalid leaf child','unknown action guard','out-of-range slider','off-grid slider']);
for(const [name,bad,state] of faults){
 const r=run(fence(env(col(text('原始正文片段'),bad),state)));
 const clickable=mountedNodes(r).filter(x=>x.type==='Button'&&x.props?.disabled!==true);
 if(stillFailed.has(name)){
  assert.equal(r.failed,true,name);assert.equal(good(r).length,0,name);
  assert.equal(r.compositions.filter(p=>p.kind==='composition').length,0,name);
  assert.ok(r.blocks.some(b=>b.text.includes('原始正文片段')),`${name}: readable excerpt lost`);
  assert.equal(clickable.length,0,`${name}: clickable Button mounted`);
  continue;
 }
 assert.equal(r.failed,false,name);assert.equal(good(r).length,1,name);
 assert.ok(JSON.stringify(good(r)[0].spec).includes('原始正文片段'),`${name}: sibling text lost`);
 if(absentType[name])assert.equal(mountedNodes(r).filter(x=>x.type===absentType[name]).length,0,`${name}: bad ${absentType[name]} mounted`);
 if(!noPlaceholder.has(name))assert.ok(mountedNodes(r).some(x=>x.type==='Caption'&&x.props?.text?.includes('暂不可用')),`${name}: no visible placeholder`);
 // 叶子子节点提升是唯一允许出现可点 Button 的情形（动作本身合法）；
 // 其余故障尤其 guard 类，按钮必须被剪/禁用/占位，绝不许 fail-open。
 assert.equal(clickable.length,name==='invalid leaf child'?1:0,`${name}: guard/bad-action Button mounted clickable`);
 if(name==='hidden choice via child props')assert.ok(!JSON.stringify(good(r)[0].spec).includes('乙'),`${name}: hidden content leaked`);
 if(name==='guarded choice child'){const guardedText=mountedNodes(r).find(x=>x.type==='Text'&&x.props?.text==='乙');assert.deepEqual(guardedText?.when,{literal:false},`${name}: when guard dropped, hidden text would show`);}
 if(name==='missing metric state')assert.ok(!JSON.stringify(good(r)[0].spec).includes('123'),`${name}: stale metric value leaked`);
 if(name==='invalid leaf child')assert.ok(JSON.stringify(good(r)[0].spec).includes('有效'),`${name}: leaf text lost`);
}
// 隔离坏选项时不能把隐藏文字、动作或歧义状态提升到兄弟；正当本地别名不受影响。
{
 const ambiguous={...radio(),children:[text('甲'),button(),{...text('在场'),when:lit(true)},
    {...text('不可见'),when:{ref:'缺失条件'}},{type:'Column',props:{hidden:true},children:[text('密文')]}]};
 const goodLocal=structuredClone(island);
 const raw=fence(env(col(ambiguous,goodLocal,slider(),text('后文')),{choice:''}));
 const full=run(raw), news=mountedNodes(full);
 assert.equal(full.failed,false);
 assert.deepEqual(news.filter(n=>n.type==='Slider').map(n=>n.bind.value.state),['q']);
 assert.equal(news.some(n=>n.type==='Button'||n.type==='Radio'),false);
 assert.deepEqual(news.find(n=>n.props?.text==='在场')?.when,{literal:true});
 assert.doesNotMatch(JSON.stringify(good(full)[0].spec),/不可见|密文/);
 assert.deepEqual(good(full)[0].spec.state,{choice:''});
 assert.equal(snapshots(run(raw,{chunks:Array.from(raw)})),snapshots(full));
}
// 只读公式不能隐式取得输入权。单一 ref 等价于直绑，仍受同一个状态声明门约束。
{
 const control = expression => ({...slider(),bind:{value:{expression}}});
 const block = env(col(
  control(op('add',{ref:'q'},lit(1))), control(lit(8)), control({ref:'未声明'}),
  metric(op('multiply',{ref:'q'},lit(2))),
 ),{q:4});
 const result = run(fence(block));
 assert.equal(result.failed,false);
 assert.equal(mountedNodes(result).some(n=>n.type==='Slider'),false);
 assert.equal(mountedNodes(result).some(n=>n.type==='Metric'),true);
 assert.deepEqual(good(result)[0].spec.state,{q:4});
 const declared = run(fence(env(control({ref:'q'}),{q:4})));
 assert.deepEqual(good(declared)[0].spec.root.bind,{value:{state:'q'}});
}
// repeat 是展开前提，误放在 props / bind 时绝不能把模板当成单个可操作实例。
for (const slot of ['props', 'bind']) {
 for (const guard of ['repeat', 'hidden', 'enabled', 'visible']) {
  const malformed={...col(text('不展示模板'),button()),[slot]:{[guard]:guard==='repeat'?'dash.items':guard==='hidden'}};
  const raw=fence(env(col(text('先前'),malformed,text('后续原文'))));
  const whole=run(raw);
  assert.equal(whole.failed,false);
  const ns=mountedNodes(whole);
  assert.equal(ns.some(n=>n.type==='Button'),false);
  assert.doesNotMatch(JSON.stringify(good(whole)[0].spec),/不展示模板|dash\.items/);
  assert.deepEqual(ns.filter(n=>n.type==='Text').map(n=>n.props.text),['先前','后续原文']);
  assert.equal(snapshots(run(raw,{chunks:Array.from(raw)})),snapshots(whole));
 }
}
// Fixed-seed combinations: two to four independent faults per work, plus a
// valid local subtree and a subsequent independent work. Faults prune in place,
// so the work itself mounts (no recovery island, no fake live grant).
let seed=0x784cf21;const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
const stateless=faults.filter(f=>f.length===2);
let runs=0;
for(let i=0;i<240;i++){
 const list=Array.from({length:2+rng()%3},()=>structuredClone(stateless[rng()%stateless.length][1]));
 const raw='小说前文。\n'+fence(env(col(text('保留说明'),island,...list)))+'\n'+fence(env(text('独立后作')))+'\n小说尾文。';
 const full=run(raw);assert.equal(full.failed,false);assert.equal(good(full).length,2);assert.deepEqual(good(full).map(p=>p.fenceIndex),[0,1]);assert.equal(full.compositions.filter(p=>p.isolatedRecovery).length,0);
 const firstSpec=JSON.stringify(good(full)[0].spec);assert.ok(firstSpec.includes('保留说明')&&firstSpec.includes('"Slider"')&&firstSpec.includes('"Metric"'),'combination lost sibling/local subtree');
 assert.match(full.blocks.map(b=>b.text).join('\n'),/小说前文。[\s\S]*小说尾文。/);
 const chunks=[];for(let j=0;j<raw.length;){const k=1+rng()%47;chunks.push(raw.slice(j,j+k));j+=k;}
 assert.equal(snapshots(run(raw,{chunks})),snapshots(full),`random ${i}`);runs++;
}
const raw='前文。\n'+fence(env(col(text('保留说明'),island,stateless[0][1],stateless[1][1])))+'\n'+fence(env(text('后作')))+'\n尾文。';
const expected=snapshots(run(raw));for(let i=0;i<=raw.length;i++)assert.equal(snapshots(run(raw,{chunks:[raw.slice(0,i),raw.slice(i)]})),expected,`cut ${i}`);
assert.equal(writes,0);assert.equal(actions,0);
console.log(`PASS Omega04: ${valid.length} valid, ${faults.length} semantic faults node-pruned (no clickable guard Button, sibling text retained), ${runs} deterministic combinations with randomized chunking, ${raw.length+1} exhaustive split points, exact arithmetic, stamped replay parity, zero host writes/actions (mock Vue).`);
