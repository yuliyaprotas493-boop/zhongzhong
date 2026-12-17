import assert from 'node:assert/strict';
import {ChatFrameCursor, decodeChatPacket, checkChatCompletion} from '../src/wanshi/core/kernel/chatWire.ts';
import {ToolCallAccumulator} from '../src/wanshi/core/kernel/stream.ts';
import {createReplayModel} from '../src/wanshi/core/replay/replayAdapter.ts';
const enc=new TextEncoder();
const choice=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
const line=(p)=>'data: '+JSON.stringify(p);
const data=[choice({reasoning:'思考🐉'}),choice({content:[{type:'text',text:'甲🐲'},{type:'output_text',text:'乙'}]}),choice({content:'\n正文。'}),choice({},'stop'),{choices:[],usage:{completion_tokens:10}}];
function run(chunks){const c=new ChatFrameCursor(),events=[],frames=[],acc=new ToolCallAccumulator();let done=false,reason='',wrote=false;
 for(const bytes of [...chunks,undefined]){for(const f of c.push(bytes,bytes===undefined)){frames.push(f.line);if(f.packet===null){done=true;break;}const d=decodeChatPacket(f.packet);if(reason&&(d.events.length||d.finishReason&&d.finishReason!==reason))throw Error('late delta');for(const ev of d.events){if(ev.kind==='reasoning-delta'&&wrote)continue;if(ev.kind==='text-delta')wrote=true;if(ev.kind==='tool-arg-delta')acc.add(ev);events.push(ev);}reason ||= d.finishReason??'';}if(done)break;}
 checkChatCompletion(reason,done,acc.hasCalls);acc.finish();events.push({kind:'completed',endTurn:reason==='stop',finishReason:reason||null});return{events,frames};}
const expected=[{kind:'reasoning-delta',text:'思考🐉'},{kind:'text-delta',text:'甲🐲乙'},{kind:'text-delta',text:'\n正文。'},{kind:'completed',endTurn:true,finishReason:'stop'}];
let cuts=0,random=0;
for(const sep of ['\n','\r\n','\r']) for(const multiline of [false,true]){
 const wire='\ufeff: keepalive'+sep+sep+data.map(p=>multiline?JSON.stringify(p,null,2).split('\n').map(x=>'data: '+x).join(sep):line(p)).join(sep+sep)+sep+sep+'data: [DONE]'+sep+sep;
 const bytes=enc.encode(wire);
 for(let i=0;i<=bytes.length;i++){const result=run([bytes.slice(0,i),bytes.slice(i)]);assert.deepEqual(result.events,expected);cuts++;}
 assert.deepEqual(run(Array.from(bytes,b=>Uint8Array.of(b))).events,expected);
 let seed=31337;
 for(let j=0;j<100;j++){const chunks=[];for(let i=0;i<bytes.length;){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const n=seed%37+1;chunks.push(bytes.slice(i,i+n));i+=n;}assert.deepEqual(run(chunks).events,expected);random++;}
 const r=run([bytes]);const replay=createReplayModel({fixtureId:'offline',generation:{r0Frames:r.frames,r1Events:[],rawText:''}});const replayed=[];for await(const e of replay.generate())replayed.push(e);assert.deepEqual(replayed,expected);
}
const legacy=data.map(line).join('\n')+'\ndata: [DONE]\n';assert.deepEqual(run([enc.encode(legacy)]).events,expected);
const fixtures=[
 'data: {bad\n\n', 'data: {\ndata: [DONE]\n', 'data: {\n', 'data: '+JSON.stringify(choice({content:'甲'})),
 line(choice({content:'甲'}))+'\n\n', line(choice({content:'甲'},'length'))+'\n\n',
 line(choice({content:'甲'},'content_filter'))+'\n\n', line(choice({content:'甲'},'error'))+'\n\n',
 line(choice({content:[{type:'reasoning',text:'私文'}]},'stop'))+'\n\n',line(choice({refusal:'no',content:'拒绝'},'stop'))+'\n\n',
 line({choices:[{index:1,delta:{content:'另一个候选'},finish_reason:'stop'}]})+'\n\n',
 line({choices:[{index:0,delta:{}},{index:0,delta:{}}]})+'\n\n',line({choices:{}})+'\n\n',line(choice({tool_calls:{}}))+'\n\n',
 line(choice({tool_calls:[{index:0,function:{name:'write',arguments:'{}'}}]}))+'\ndata: [DONE]\n',
 line(choice({},'tool_calls'))+'\n\n',line(choice({},'stop'))+'\n'+line(choice({content:'晚到正文'}))+'\n',
 'data: '+' '.repeat(2*1024*1024)+'x\n', 'data: {\n'+'data: x\n'.repeat(130), 'data: null\n',
 line({error:{message:'gateway error'}})+'\n',line({choices:[{index:0,message:{content:'不是流'},finish_reason:'stop'}]})+'\n',
 line(choice({content:3}))+'\n',line(choice({tool_calls:[{function:{name:'a'}},{function:{name:'b'}}]}))+'\n',
 line(choice({content:'可见'}))+'\n'+line({prompt_filter_results:[{content_filter_results:{hate:{filtered:true}}}]})+'\n',
];
for(const f of fixtures)assert.throws(()=>run([enc.encode(f)]),undefined,f.slice(0,100));
assert.throws(()=>run([Uint8Array.of(0xc3,0x28)]));
// Explicit primary choice, not array order. No duplicated reasoning aliases.
assert.deepEqual(decodeChatPacket({choices:[{index:1,delta:{content:'别的'}},{index:0,delta:{reasoning_content:'甲',reasoning:'乙',content:'正文'}}]}).events,[{kind:'reasoning-delta',text:'甲'},{kind:'text-delta',text:'正文'}]);
const tool=choice({tool_calls:[{index:0,id:'one',type:'function',function:{name:'read',arguments:'{}'}}]},'tool_calls');assert.equal(run([enc.encode(line(tool)+'\n')]).events[0].id,'one');
console.log(`PASS R7.06: ${cuts} byte cut points, ${random} random segmentations, 6 byte-by-byte streams, ${fixtures.length+1} negative fixtures, R0/live parity; mocked gateway, no real API.`);
