import assert from 'node:assert/strict';
import {parseAssistantV2Compositions,GenuiMessageStream} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {recoverReadable,READABLE_RECOVERY_HEADING} from '../src/wanshi/genui/fallback/recoverReadable.ts';
import {expandHostData} from '../src/wanshi/genui/hostData.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const spec=(root,state)=>({schema:'wanshi-composition',version:1,root,...(state?{state}:{})});
const text=t=>({type:'Text',props:{text:t}});
const col=(...children)=>({type:'Column',children});
const button=(extra={})=>({type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}},...extra});
const fence=v=>'```wanshi-ui\n'+JSON.stringify(v)+'\n```';
const mk=(raw,phase='life',version=2)=>({phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:version,content:raw}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
let writes=0,actions=0;
function run(raw,phase='life',version=2,mode='live',stream=false){const state=mk(raw,phase,version),before=JSON.stringify(state),ctx=newCtx(state,0),host={save:{id:'r705',state},genre:'wuxia',messageId:'0',mode,storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};let r;if(stream){const s=new GenuiMessageStream(ctx,host);for(let i=0;i<raw.length;i+=7)s.push(raw.slice(i,i+7));s.push('',true);r={blocks:ctx.blocks,compositions:s.compositions,failed:s.fenceFailed};}else r=parseAssistantV2Compositions(raw,ctx,host,true);assert.equal(JSON.stringify(state),before);return r;}
const guarded=[button({bind:{disabled:{state:'missing'}}}),button({props:{...button().props,disabled:{state:'missing'}}}),button({bind:{disabled:{data:'stats.missing'}}}),button({bind:{disabled:{expression:{op:'eq',args:[{data:'stats.missing'},{literal:0}]}}}}),button({bind:{when:{state:'missing'}}}),{...button(),repeat:{unknown:'missing'}},button({bind:{disabled:{state:'x'}}})];
// 节点级修剪新语义：坏 guard 只处置按钮自己，兄弟原文保留；但任何情况下
// guard 按钮都不许以可点 Button 挂载（fail-closed 到节点）。
const walk=(n,out=[])=>{if(!n||typeof n!=='object')return out;out.push(n);for(const c of n.children??[])walk(c,out);return out;};
const mountedNodes=r=>r.compositions.filter(p=>p.kind==='composition').flatMap(p=>walk(p.spec?.root));
const clickableButtons=r=>mountedNodes(r).filter(n=>n.type==='Button'&&n.props?.disabled!==true);
for(let i=0;i<guarded.length;i++){
 const raw=fence(spec(col(text('可靠原文'),guarded[i]),i===6?{x:{a:1,b:2}}:undefined));const r=run(raw);
 assert.equal(clickableButtons(r).length,0,`guard ${i} mounted clickable Button`);
 if(i===2||i===5){ // 宿主 data guard / 未知 repeat 仍整树失败，只留可读摘录
  assert.equal(r.failed,true,`guard ${i}`);assert.equal(r.compositions.filter(p=>p.kind==='composition').length,0,`guard ${i} mounted`);
  assert.ok(r.blocks.some(x=>x.text.includes('可靠原文')),`guard ${i} lost text`);
 }else{
  assert.equal(r.failed,false,`guard ${i}`);assert.equal(r.compositions.filter(p=>p.kind==='composition').length,1,`guard ${i} sibling tree lost`);
  assert.ok(JSON.stringify(r.compositions[0].spec).includes('可靠原文'),`guard ${i} lost sibling text`);
  if(i===0||i===1||i===6){const btns=mountedNodes(r).filter(n=>n.type==='Button');assert.equal(btns.length,1,`guard ${i}`);assert.equal(btns[0].props.disabled,true,`guard ${i} not fail-closed disabled`);}
  if(i===3)assert.ok(mountedNodes(r).some(n=>n.type==='Caption'&&n.props?.text?.includes('暂不可用')),`guard ${i} no placeholder`);
  if(i===4)assert.equal(mountedNodes(r).filter(n=>n.type==='Button').length,0,`guard ${i} branch not pruned`);
 }
}
const hidden=[{...text('条件私文'),when:{literal:false}}, {type:'Overlay',props:{title:'密件'},children:[text('弹层私文')]},{type:'Disclosure',props:{label:'隐藏'},children:[text('折叠私文')]},{type:'Unknown',children:[text('未知私文')]},{...text('重复私文'),repeat:'dash.items'},{type:'Column',props:{hidden:true},children:[text('未知标记私文')]}, {type:'Text',bind:{text:{state:'secret'}},props:{text:'绑定私文'}}];
const choice={type:'Radio',props:{name:'行程',options:[{value:'a',label:'去渡口'},{value:'b',label:'留守',disabled:true}]},bind:{value:{state:'行程'}}};
const bad={type:'Button',props:{label:'坏操作',action:{type:'unknown'}}};
const broken=fence(spec(col(text('第一段'),...hidden,choice,bad,text('第二段')),{行程:'',secret:'绝密状态'}));
const snippets=recoverReadable(broken);assert.deepEqual(snippets,[READABLE_RECOVERY_HEADING,'第一段','行程（仅供阅读）','· 去渡口','· 留守（原标记：禁用）','第二段']);
assert.deepEqual(recoverReadable(broken.replace('"version":1','"version":2')),[]);assert.deepEqual(recoverReadable(broken.slice(0,-3)),[]);assert.deepEqual(recoverReadable(fence(spec(text('<script>')))),[]);
const mixed='前文。\n'+broken+'\n中间。\n'+fence(spec(text('完整后作')))+'\n尾文。';
const r=run(mixed);assert.equal(r.failed,true);
// 坏围栏仍整树失败，但完好 Radio 以隔离恢复岛挂载，后作独立挂载：共 2 个 composition。
assert.equal(r.compositions.filter(p=>p.kind==='composition').length,2);
assert.equal(r.compositions.filter(p=>p.isolatedRecovery).length,1);
assert.equal(clickableButtons(r).length,0,'mixed mounted clickable Button');
assert.match(r.blocks.map(x=>x.text).join('\n'),/第一段[\s\S]*去渡口[\s\S]*第二段/);
assert.ok(!/私文|绝密状态|坏操作/.test(r.blocks.map(x=>x.text).join('\n')+JSON.stringify(r.compositions.map(p=>p.spec))),'private/secret leaked into blocks or mounted specs');
assert.ok(r.blocks.some(x=>x.text.includes('尾文')));assert.equal(run(broken,'life',1).blocks[0].text,'界面内容无法显示。');
const character=run(broken,'character');assert.equal(character.blocks.length,0);
assert.ok(character.compositions.filter(p=>p.kind==='composition').every(p=>p.isolatedRecovery),'character mounted non-isolated composition');
assert.equal(clickableButtons(character).length,0);
assert.ok(!/私文|绝密状态|坏操作/.test(JSON.stringify(character.compositions.map(p=>p.spec))),'character private/secret leaked');
const stream=run(broken,'life',2,'live',true);assert.deepEqual(stream.blocks.map(x=>x.text),run(broken).blocks.map(x=>x.text));
assert.ok(!/私文|绝密状态|坏操作/.test(stream.blocks.map(x=>x.text).join('\n')+JSON.stringify(stream.compositions.map(p=>p.spec))),'stream private/secret leaked');
const replay=run(broken,'life',2,'replay');
assert.ok(replay.compositions.filter(p=>p.kind==='composition').every(p=>p.isolatedRecovery),'replay mounted non-isolated composition');
assert.equal(clickableButtons(replay).length,0);
assert.ok(!/私文|绝密状态|坏操作/.test(replay.blocks.map(x=>x.text).join('\n')+JSON.stringify(replay.compositions.map(p=>p.spec))),'replay private/secret leaked');
assert.equal(writes,0);assert.equal(actions,0);
// A 64-character collision previously had an infinite loop: suffix was truncated away.
const key='a'.repeat(64);const renamed=normalizeCompositionSpec(spec({type:'Column',state:{[key]:2},children:[text('ok')]},{[key]:1}));assert.equal(Object.keys(renamed.root.state)[0],key.slice(0,62)+'-2');assert.equal(renamed.state[key],1);
const normal=spec(button({bind:{disabled:{data:'flags.disabled'}}}));assert.throws(()=>expandHostData(structuredClone(normal),{},true),/unresolved disabled data/);assert.equal(expandHostData(structuredClone(normal),{flags:{disabled:false}},true).root.props.disabled,false);
const safe=run(fence(spec(button({bind:{disabled:{state:'disabled'}}}),{disabled:true})));assert.equal(safe.failed,false);assert.equal(safe.compositions.filter(p=>p.kind==='composition').length,1);
// Missing critical properties: node degrades to a visible placeholder instead of
// silently removing a known operation/observation or killing the sibling tree.
for (const child of [{type:'Radio',props:{name:'choose'}},{type:'Select',props:{name:'choose'}},{type:'Checkbox',props:{name:'choose'}},{type:'Scene'},{type:'DataGrid'},{type:'Media'},{type:'Image'}]) {
 const r=run(fence(spec(col(text('有效说明'),child))));
 assert.equal(r.failed,false,child.type);assert.equal(r.compositions.filter(p=>p.kind==='composition').length,1,child.type);
 assert.ok(JSON.stringify(r.compositions[0].spec).includes('有效说明'),`${child.type} lost sibling text`);
 assert.equal(mountedNodes(r).filter(n=>n.type===child.type).length,0,`${child.type} mounted without critical properties`);
 assert.ok(mountedNodes(r).some(n=>n.type==='Caption'&&n.props?.text?.includes('暂不可用')),`${child.type} no visible placeholder`);
 assert.equal(clickableButtons(r).length,0,child.type);
}
// A normal action discriminator is not a component type. The provisional observer
// should advance past it, rather than freezing the previous accepted prefix.
const previewRaw=fence(spec(col(text('预览前缀'),button(),text('预览后缀'))));
const previewCtx=newCtx(mk(previewRaw),0), preview=new GenuiMessageStream(previewCtx,undefined,false,true,true,true);
preview.push(previewRaw.slice(0,-3));
assert.ok(preview.compositions.some(p=>p.kind==='composition' && JSON.stringify(p.spec).includes('预览后缀')), 'action discriminator blocked preview');
assert.ok(preview.compositions.every(p=>p.kind!=='composition'||p.partial?.committed===false));
assert.equal(writes,0);assert.equal(actions,0);
console.log('PASS R7.05: node-pruned guard cases (no clickable guard Button), long-key collision, read-only recovery, hidden-data/receipt isolation and live/stream parity (mock Vue).');
