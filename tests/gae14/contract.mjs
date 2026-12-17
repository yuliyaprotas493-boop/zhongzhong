import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseAssistantV2Compositions,GenuiMessageStream} from '../../src/wanshi/genui/messageKernel.ts';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {newCtx} from '../../src/wanshi/protocol/parser.ts';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {EXPRESSION_AUTHORITY} from '../../src/wanshi/text/expressionIntent.ts';
import {CORE_CONTRACT} from '../../src/wanshi/text/coreContract.ts';
import {OPENING_CONTRACT,BARE_RETRY_CONTRACT,FALLBACK_PROMPT} from '../../src/wanshi/text/fallbackPrompt.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {readBinding} from '../../src/wanshi/genui/binding/index.ts';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
// Report page 13. PDF line wrapping removed; not a byte-for-byte API recording.
const source=readFileSync(new URL('./report-case2.json.txt',import.meta.url),'utf8').trim();
const reconstructed=JSON.parse(readFileSync(new URL('./report-case2-syntax-reconstructed.json',import.meta.url),'utf8'));
const fence=body=>'前文。\n```wanshi-ui\n'+body+'\n```\n后文。';
function run(body,step=0){const raw=fence(body),state={phase:'life',genre:'xianxia',step:1,character:{姓名:'陆青'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,content:raw}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}},before=JSON.stringify(state),ctx=newCtx(state,0);let writes=0,actions=0;const host={save:{id:'report-case2',state},genre:'xianxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};let r;if(step){const s=new GenuiMessageStream(ctx,host);for(let i=0;i<raw.length;i+=step)s.push(raw.slice(i,i+step));s.push('',true);r={blocks:ctx.blocks,compositions:s.compositions,failed:s.fenceFailed};}else r=parseAssistantV2Compositions(raw,ctx,host,true);assert.equal(JSON.stringify(state),before);assert.equal(writes,0);assert.equal(actions,0);return r;}
const nodes=n=>[n,...(n.children??[]).flatMap(nodes)];
const original=run(source);assert.equal(original.failed,true);assert.equal(original.compositions.filter(p=>p.kind==='composition'&&!p.isolatedRecovery).length,0);assert.ok(original.blocks.some(b=>b.text.includes('后文')));assert.ok(original.compositions.some(p=>p.kind==='text'&&p.errors.some(e=>e.includes('invalid JSON'))));
for(const step of [1,7,71,1000]){const r=run(source,step);assert.equal(r.failed,true);assert.equal(r.compositions.filter(p=>p.kind==='composition'&&!p.isolatedRecovery).length,0);assert.ok(r.blocks.some(b=>b.text.includes('后文')));}
const fixed=run(JSON.stringify(reconstructed));console.log('manual reconstruction (not model output)',fixed.failed,fixed.compositions.map(c=>c.kind==='text'?c.errors:nodes(c.spec.root).map(n=>n.type)));
assert.equal(fixed.failed,false);const spec=fixed.compositions.find(p=>p.kind==='composition')?.spec;assert.ok(spec);const all=nodes(spec.root);assert.equal(all.filter(n=>n.type==='Slider').length,6);assert.equal(all.filter(n=>n.type==='Metric').length,4);const inputCount=all.filter(n=>n.type==='Input').length; console.log('numeric blank input count:',inputCount); assert.equal(inputCount,1,'Report case2 numeric blank Input must survive normalization');
for(const step of [1,7,71,1000]){const r=run(JSON.stringify(reconstructed),step);assert.equal(r.failed,false);assert.deepEqual(r.compositions.filter(p=>p.kind==='composition').map(p=>p.spec),fixed.compositions.filter(p=>p.kind==='composition').map(p=>p.spec));}
const index=indexComposition(spec);const state=createRoomState(index,{persist:false});validateCompositionFrame(spec,{mode:'live'},state,index);const metrics=all.filter(n=>n.type==='Metric');assert.ok(state.set('修炼',20));assert.ok(state.set('谋生',10));assert.ok(state.set('月灵石',4));console.log('metric bindings',metrics.map(n=>[n.props.label,readBinding(n.bind.value,state.viewFor(n))]));assert.equal(readBinding(metrics[1].bind.value,state.viewFor(metrics[1])),144);
for(const p of [CORE_CONTRACT,OPENING_CONTRACT,BARE_RETRY_CONTRACT,FALLBACK_PROMPT]){assert.ok(p.includes('本轮'));assert.ok(!p.includes('允许 1800–2400'));assert.ok(!p.includes('策略地图、摘要或事件档案不能替代完整小说正文'));}
// The life/recovery grammar and CORE_CONTRACT travel together. Audit the original
// instruction in the same complete pair, once only; keep checking executable grammar
// atoms against the EGI block itself. The full request is captured in expressive-history-send-audit.
for(const p of [egiProtocolFor('life'),egiSlimProtocolFor()]){
 const supplied = CORE_CONTRACT+'\n'+p;
 assert.ok(supplied.includes('实际交付所需的可用表达'));
 assert.equal(supplied.split(EXPRESSION_AUTHORITY).length-1,1);
 assert.equal(p.includes(EXPRESSION_AUTHORITY),false);
 // The current prompt teaches independent actions, bindings and formulas instead of a fixed node pair.
 // Read its actual JSON atoms, reconstruct equivalent controls by signature, then test the old 3→6
 // behavior alongside the newly advertised +1, condition and observer syntax.
 assert.match(p,/^Slider\(.*value~:n/m);
 assert.match(p,/^Metric\(.*value\*:s\/n/m);
 assert.ok(p.includes('Slider 写数。Metric.bind.value.expression'));
 const bind=JSON.parse(p.match(/Radio\/Select\.bind=(\{.*?\})，条件栏/)[1]);
 const when=JSON.parse(p.match(/条件栏 when=(\{.*?\})。Slider/)[1]);
 assert.deepEqual(when,{op:'eq',args:[{ref:bind.value.state},{literal:'甲'}]});
 const observe=JSON.parse(p.match(/边表。bind=(\{.*?\})，观察键/)[1]);
 assert.deepEqual(observe,{value:{state:'观察对象'}});
 const batch=JSON.parse(p.match(/批量试算 (\{.*?\})。set 限/)[1]);
 assert.equal(batch.type,'updateLocalState');assert.equal(batch.set.length,1);
 const [{key,expression}]=batch.set;
 assert.deepEqual(expression,{op:'add',args:[{ref:key},{literal:1}]});
 const slider={type:'Slider',props:{name:'a',label:'变量',min:0,max:10,step:1},bind:{value:{...bind.value,state:'a'}}};
 const metric={type:'Metric',props:{label:'两倍'},bind:{value:{expression:{op:'multiply',args:[{ref:'a'},{literal:2}]}}}};
 const plus={type:'Metric',props:{label:'累计'},bind:{value:{expression}}};
 const doc={schema:'wanshi-composition',version:1,state:{a:0,[key]:0},root:{type:'Column',children:[slider,metric,plus]}};
 const idx=indexComposition(doc);const room=createRoomState(idx,{persist:false});
 validateCompositionFrame(doc,{mode:'live'},room,idx);
 assert.ok(room.set('a',3));assert.equal(readBinding(metric.bind.value,room.viewFor(metric)),6);
 assert.ok(room.set(key,3));assert.equal(readBinding(plus.bind.value,room.viewFor(plus)),4);
}
// A missing guard ref previously could be auto-declared by a preceding display.
const guarded=normalizeCompositionSpec({schema:'wanshi-composition',version:1,root:{type:'Column',children:[{type:'Metric',props:{label:'读数'},bind:{value:{expression:{ref:'missing'}}}},{type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}},bind:{disabled:{expression:{op:'gt',args:[{ref:'missing'},{literal:0}]}}}}]}});
assert.equal(nodes(guarded.root).filter(n=>n.type==='Button'&&n.props?.disabled!==true).length,0);
console.log('PASS GAE14 report failure preserved, manual syntax reconstruction live/stream, actual room-bound metrics, prompt atoms, synthetic guard reference blocked. Offline TS/mock Vue; no external model or production approval.');
