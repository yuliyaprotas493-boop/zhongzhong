// Offline cross-layer gate: production wire, R0 replay, settled composition and streaming message parser.
// No model or application mounting; use the scene test loader for Vue VNode plumbing only.
import assert from 'node:assert/strict';
import {ChatFrameCursor,decodeChatPacket,checkChatCompletion} from '../../src/wanshi/core/kernel/chatWire.ts';
import {ToolCallAccumulator} from '../../src/wanshi/core/kernel/stream.ts';
import {createReplayModel,replayFixtureChunks} from '../../src/wanshi/core/replay/replayAdapter.ts';
import {GenuiMessageStream,parseAssistantV2Compositions} from '../../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../../src/wanshi/protocol/parser.ts';
import {scene} from '../gae12/fixture.mjs';
globalThis.__RUST_GENUI_ENABLED__=false;
const encoder=new TextEncoder(), packet=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
const body='账房说：“请看。”🐲\n```wanshi-ui\n'+JSON.stringify(scene())+'\n```\n门外传来脚步声。';
const rows=[packet({reasoning_content:'不可见思考'}),...Array.from(body.matchAll(/[\s\S]{1,43}/gu),m=>packet({content:m[0]})),packet({},'stop'),{choices:[],usage:{completion_tokens:100}}];
const serialize=(rows,framing,sep='\n')=>rows.map(p=>framing==='sse'?'data: '+JSON.stringify(p):JSON.stringify(p)).join(framing==='sse'?sep+sep:sep)+sep+(framing==='sse'?sep+'data: [DONE]':'[DONE]')+sep;
function receive(chunks){const cursor=new ChatFrameCursor(),events=[],frames=[],acc=new ToolCallAccumulator();let done=false,reason='',wrote=false;for(const bytes of [...chunks,undefined]){for(const f of cursor.push(bytes,bytes===undefined)){frames.push(f.line);if(f.packet===null){done=true;break;}const d=decodeChatPacket(f.packet);if(reason&&(d.events.length||d.finishReason&&d.finishReason!==reason))throw Error('late delta');for(const e of d.events){if(e.kind==='reasoning-delta'&&wrote)continue;if(e.kind==='text-delta')wrote=true;if(e.kind==='tool-arg-delta')acc.add(e);events.push(e);}reason ||= d.finishReason??'';}if(done)break;}checkChatCompletion(reason,done,acc.hasCalls);events.push(...acc.finish(),{kind:'completed',endTurn:reason==='stop',finishReason:reason||null});return {events,frames};}
const fixture=frames=>({fixtureId:'gae13',generation:{r0Frames:frames,r1Events:[],rawText:''}});
const collect=async frames=>{const out=[];for await(const e of createReplayModel(fixture(frames)).generate())out.push(e);return out;};
const mk=()=>({phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,content:body}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
function presentation(chunks,stream){const state=mk(),before=JSON.stringify(state),ctx=newCtx(state,0);let writes=0,actions=0;const host={save:{id:'gae13',state},genre:'wuxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};let r;if(stream){const s=new GenuiMessageStream(ctx,host);for(const c of chunks)s.push(c);s.push('',true);r={blocks:ctx.blocks,compositions:s.compositions,failed:s.fenceFailed};}else r=parseAssistantV2Compositions(chunks.join(''),ctx,host,true);assert.equal(JSON.stringify(state),before);assert.equal(writes,0);assert.equal(actions,0);assert.equal(r.failed,false);return {blocks:r.blocks.map(x=>x.text),specs:r.compositions.filter(x=>x.kind==='composition').map(x=>x.spec)};}
const expected=presentation([body],false);assert.equal(expected.specs.length,1);assert.ok(JSON.stringify(expected.specs).includes('两白银'));
let cuts=0,renderChecks=0;
for(const framing of ['sse','ndjson'])for(const sep of ['\n','\r\n','\r']){const bytes=encoder.encode(serialize(rows,framing,sep));const reference=receive([bytes]);const text=reference.events.filter(e=>e.kind==='text-delta').map(e=>e.text);assert.equal(text.join(''),body);assert.deepEqual(await collect(reference.frames),reference.events);assert.deepEqual(replayFixtureChunks(fixture(reference.frames)),text);assert.deepEqual(presentation(text,true),expected);renderChecks++;
 for(let i=0;i<=bytes.length;i++){assert.deepEqual(receive([bytes.slice(0,i),bytes.slice(i)]),reference);cuts++;}
 const bytewise=receive(Array.from(bytes,b=>Uint8Array.of(b)));assert.deepEqual(bytewise,reference);assert.deepEqual(presentation(bytewise.events.filter(e=>e.kind==='text-delta').map(e=>e.text),true),expected);renderChecks++;
}
const toolRows=[packet({tool_calls:[{index:0,id:'a',function:{name:'read_',arguments:'{"x":'}},{index:1,id:'b',function:{name:'read_b',arguments:'{}'}}]}),packet({tool_calls:[{index:0,function:{name:'a',arguments:'1}'}}]},'tool_calls')];
for(const framing of ['sse','ndjson']){const r=receive([encoder.encode(serialize(toolRows,framing))]);assert.deepEqual(await collect(r.frames),r.events);assert.equal(r.events.filter(e=>e.kind==='tool-call-done').length,2);assert.equal(r.events.find(e=>e.kind==='tool-call-done').args,'{"x":1}');}
const l=p=>'data: '+JSON.stringify(p), bad=[
 [l(packet({content:'甲'})),l(packet({tool_calls:[{index:0,id:'a',function:{arguments:'{}'}}]},'tool_calls'))],
 [l(packet({content:'甲'})),l(packet({tool_calls:[{index:0,id:'a',function:{name:'x'}},{index:1,id:'a',function:{name:'y'}}]},'tool_calls'))],
 [l(packet({content:'甲'})),l({type:'error'}),l(packet({},'stop'))],
 [l(packet({content:'甲'})),l({type:'response.failed'}),l(packet({},'stop'))],
 [l(packet({content:'甲'}))],
];
for(const frames of bad){assert.throws(()=>createReplayModel(fixture(frames)));assert.throws(()=>replayFixtureChunks(fixture(frames)));assert.equal(replayFixtureChunks(fixture(frames),{allowPartial:true}).join(''),'甲');}
for(const wire of [JSON.stringify(packet({content:'甲'}))+'\n{bad\n'+JSON.stringify(packet({},'stop'))+'\n',l(packet({content:'甲'}))+'\n'+JSON.stringify(packet({},'stop'))+'\n',JSON.stringify(packet({content:'甲'}))+'\n'+l(packet({},'stop'))+'\n',JSON.stringify(packet({content:'甲'}))+'\nnot-json\n'+JSON.stringify(packet({},'stop'))+'\n',l(packet({content:'甲'}))+'\n'+l({type:'response.incomplete'})+'\n'+l(packet({},'stop'))+'\n'])assert.throws(()=>receive([encoder.encode(wire)]));
console.log(`PASS GAE13: ${cuts} two-chunk byte cuts, 6 bytewise streams, ${renderChecks} streaming/settled presentation comparisons, 2 tool-replay comparisons, 10 negative fixtures; offline TS/mock Vue, no actual Engine request.`);
