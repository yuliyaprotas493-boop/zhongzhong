import assert from 'node:assert/strict';
import {captureApiRoute,invalidateApiRoute} from '../src/wanshi/core/routeGeneration.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {prunedOf} from '../src/wanshi/genui/pruneComposition.ts';
import {recoverReadable} from '../src/wanshi/genui/fallback/recoverReadable.ts';
import {parseAssistantV2Compositions,GenuiMessageStream} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../src/wanshi/protocol/parser.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
let model='A';const identity=()=>model;
for(let i=0;i<1000;i++){
 const old=captureApiRoute(identity);assert.equal(old(),true);
 model='B';invalidateApiRoute();assert.equal(old(),false);
 const middle=captureApiRoute(identity);assert.equal(middle(),true);
 model='A';invalidateApiRoute();assert.equal(old(),false);assert.equal(middle(),false);
 assert.equal(captureApiRoute(identity)(),true);
}
const direct=captureApiRoute(identity);model='B';assert.equal(direct(),false);model='A';
const envelope=(root,state)=>({schema:'wanshi-composition',version:1,root,...(state?{state}:{})});
const text=t=>({type:'Text',props:{text:t}});
const column=(...children)=>({type:'Column',children});
const button={type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}}};
const radio=(options)=>({type:'Radio',props:{name:'数量',options},bind:{value:{state:'quantity'}}});
const opts=[1,2,3].map(n=>({value:String(n),label:String(n)}));
// Expand mock-Vue vnode slots and collect component names + visible text props,
// so security assertions check what actually mounts, not just the spec tree.
const drawnText=(node,out=[],depth=0)=>{if(!node||typeof node!=='object'||depth>30)return out;if(Array.isArray(node)){node.forEach(n=>drawnText(n,out,depth+1));return out;}const name=typeof node.type==='string'?node.type:node.type?.name;if(name)out.push(name);if(node.props)for(const k of ['text','label','caption','value'])if(typeof node.props[k]==='string'||typeof node.props[k]==='number')out.push(`${k}=${node.props[k]}`);if(name==='GenuiDataGrid') {
 // Inspect the actual projected rows in addition to the label: cell
 // expressions are now accepted, but cannot reveal arbitrary raw strings.
 assert.deepEqual(node.props.rows,[{name:'粮食',n:0},{name:'药品',n:3},{name:'可见文字',n:'—'}]);
 out.push(...node.props.rows.flatMap(row=>Object.values(row).map(String)));
}const ch=node.children;if(Array.isArray(ch))ch.forEach(c=>drawnText(c,out,depth+1));else if(typeof ch==='string')out.push(ch);else if(ch&&typeof ch.default==='function')drawnText(ch.default(),out,depth+1);return out;};
for(const options of [[opts[0],{...opts[1],disabled:true},opts[2]],[opts[0],{...opts[1],label:'两人留守'},opts[2]],[opts[2],opts[1],opts[0]]]){
 const n=normalizeCompositionSpec(envelope(radio(structuredClone(options)),{quantity:1}));assert.equal(n.root.type,'Radio');assert.deepEqual(n.root.props.options,options);
}
const good=normalizeCompositionSpec(envelope(radio(structuredClone(opts)),{quantity:1}));assert.equal(good.root.type,'Slider');
const empty=normalizeCompositionSpec(envelope(radio(structuredClone(opts)),{quantity:''}));assert.equal(empty.root.type,'Radio');assert.equal(empty.state.quantity,'');
const unknown={type:'Unknown',children:[text('隐藏未知内容')]};
// Node-level pruning: an unknown wrapper is unwrapped and its plain-text child
// (reliable original content) is retained; historical replay keeps the old drop.
const unwrapped=normalizeCompositionSpec(envelope(column(text('保留'),structuredClone(unknown))));
assert.equal(unwrapped.root.children.length,2);assert.equal(unwrapped.root.children[1].type,'Text');assert.equal(unwrapped.root.children[1].props.text,'隐藏未知内容');
assert.ok(prunedOf(unwrapped).some(d=>/unknown type/.test(d.reason)&&d.action==='unwrapped'));
assert.equal(normalizeCompositionSpec(envelope(column(text('保留'),structuredClone(unknown))),true).root.children.length,1);
// Guard aliases (hidden/when/bind.hidden/disabled) prune the WHOLE branch
// fail-closed: no clickable Button survives anywhere in the spec, a pruned
// diagnostic names the guard, and a good sibling is retained untouched.
for(const root of [{...column(structuredClone(button)),props:{hidden:true}}, {...column(structuredClone(button)),props:{when:{literal:false}}}, {...column(structuredClone(button)),bind:{hidden:{state:'x'}}}, {...column(structuredClone(button)),disabled:true}]){
 const alone=normalizeCompositionSpec(envelope(structuredClone(root)));
 assert.deepEqual(alone.root.children,[],JSON.stringify(root));
 assert.ok(!JSON.stringify(alone).includes('Button')&&!JSON.stringify(alone).includes('submitIntent')&&!JSON.stringify(alone).includes('确认'),JSON.stringify(root));
 assert.ok(prunedOf(alone).some(d=>/unresolved guard/.test(d.reason)&&d.action==='pruned'),JSON.stringify(prunedOf(alone)));
 const withSibling=normalizeCompositionSpec(envelope(column(text('保留原文'),structuredClone(root))));
 assert.equal(withSibling.root.children.length,1);assert.equal(withSibling.root.children[0].props.text,'保留原文');
 assert.ok(!JSON.stringify(withSibling).includes('submitIntent'),JSON.stringify(root));
}
assert.throws(()=>normalizeCompositionSpec({...envelope(button),when:{literal:false}}),/guard/);
const relation=envelope({type:'Metric',props:{label:'计算'},bind:{value:{expression:{op:'add',args:[{ref:'x'},{literal:1}]}}}},{x:{a:4,b:9}});
// An unresolved composite relation degrades only that node to a placeholder
// caption; it does not throw away the tree and invents no value.
const degraded=normalizeCompositionSpec(structuredClone(relation));
assert.equal(degraded.root.type,'Caption');assert.match(degraded.root.props.text,/计算/);assert.match(degraded.root.props.text,/数据暂不可用/);
assert.ok(prunedOf(degraded).some(d=>d.action==='degraded'),JSON.stringify(prunedOf(degraded)));
const degradedSibling=normalizeCompositionSpec(envelope(column(text('保留原文'),structuredClone(relation.root)),{x:{a:4,b:9}}));
assert.equal(degradedSibling.root.children[0].props.text,'保留原文');assert.equal(degradedSibling.root.children[1].type,'Caption');
const table={type:'DataGrid',props:{caption:'行囊清单',columns:[{key:'name',label:'物品'},{key:'n',label:'数量'}],rows:[{name:'粮食',n:0},{name:'药品',n:3},{name:'可见文字',n:{ref:'secret'}}]}};
const gauge={type:'Gauge',props:{label:'储量',value:0,max:20,unit:'袋'}};
const secret={...text('条件隐藏'),when:{literal:false}};
const raw='```wanshi-ui\n'+JSON.stringify(envelope(column(text('前置说明'),{type:'Sequence',children:[table,gauge,{type:'Mark',props:{label:'待核对',status:'unknown'}},unknown,secret]},text('后置说明'),{type:'Button',props:{label:'坏操作',action:{type:'unknown'}}}),{secret:'机密状态'}))+'\n```';
const recovered=recoverReadable(raw).join('\n');
for(const v of ['前置说明','行囊清单','物品：粮食；数量：0','物品：药品；数量：3','物品：可见文字','储量：0 / 20 袋','待核对','后置说明'])assert.ok(recovered.includes(v),v);
for(const v of ['隐藏未知内容','条件隐藏','机密状态','坏操作','secret'])assert.ok(!recovered.includes(v),v);
const tail='```wanshi-ui\n'+JSON.stringify(envelope(text('完整后作')))+'\n```';
const all='小说前文。\n'+raw+'\n'+tail+'\n小说后文。';
let writes=0,actions=0;
function run(chunks){const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,content:all}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};const before=JSON.stringify(state);const ctx=newCtx(state,0),host={save:{id:'omega01',state},genre:'wuxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};let r;if(chunks){const stream=new GenuiMessageStream(ctx,host);for(const ch of chunks)stream.push(ch);stream.push('',true);r={blocks:ctx.blocks,compositions:stream.compositions,failed:stream.fenceFailed};}else r=parseAssistantV2Compositions(all,ctx,host,true);assert.equal(JSON.stringify(state),before);assert.equal(r.failed,false);assert.equal(r.compositions.filter(p=>p.kind==='composition').length,2);assert.ok(!r.compositions.some(p=>p.isolatedRecovery));return r.blocks.map(b=>b.text).join('\n')+'\n'+JSON.stringify(r.compositions.map(p=>p.spec));}
const ref=run();assert.match(ref,/小说前文。/);assert.match(ref,/小说后文。/);
// What actually mounts: reliable originals retained (incl. valid rows and
// an empty readout in place of unpublished text), the when:false branch and secret state never render,
// and the bad-action button mounts only as a non-clickable caption.
{
 const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,content:all}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const ctx=newCtx(state,0),host={save:{id:'omega01',state},genre:'wuxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};
 const live=parseAssistantV2Compositions(all,ctx,host,true);
 const drawn=live.compositions.map(p=>drawnText(p.vnode.type.setup()()).join('\n')).join('\n');
 for(const v of ['前置说明','后置说明','完整后作','行囊清单','GenuiDataGrid','粮食','药品','可见文字','坏操作（暂不可用）'])assert.ok(drawn.includes(v),v+'\n'+drawn);
 for(const v of ['条件隐藏','机密状态','secret','GenuiButton'])assert.ok(!drawn.includes(v),v+'\n'+drawn);
 assert.ok(!JSON.stringify(live.compositions.map(p=>p.spec)).includes('"type":"Button"'));
}
for(let i=0;i<=all.length;i++)assert.equal(run([all.slice(0,i),all.slice(i)]),ref,i);
assert.equal(writes,0);assert.equal(actions,0);
console.log(`PASS Omega01: 1000 ABA generations, guard branches pruned fail-closed with no clickable Button, degraded placeholders, secret/hidden never rendered, reliable originals retained, same-work literal recovery, ${all.length+1} stream split points, zero writes/actions (mock Vue).`);
