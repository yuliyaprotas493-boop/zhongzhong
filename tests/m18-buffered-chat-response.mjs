import assert from 'node:assert/strict';
import { ChatFrameCursor, checkChatCompletion, decodeChatPacket, TerminalChatError } from '../src/wanshi/core/kernel/chatWire.ts';

const text = '窗纸轻轻响了一下。';
const hidden = '这个不是可显示的模型推理。';
const e = new TextEncoder();
const serialize = d => JSON.stringify(d);
const body = (content = text, reason = 'stop', extra = {}) => ({
  object: 'chat.completion', choices: [{ index: 0, finish_reason: reason, message: { role: 'assistant',content,...extra } }],
  usage: { prompt_tokens:9, completion_tokens:5 }
});
const delta = (v, k = null) => ({ object:'chat.completion.chunk', choices:[{index:0,delta:{content:v},finish_reason:k}] });
const decode = (c, raw) => [...c.push(e.encode(raw)), ...c.push(undefined,true)];
const resolved = JSON.stringify(body(undefined, undefined,{reasoning_content:hidden}),null,2);
const cursor = new ChatFrameCursor(' application/json; charset=UTF-8');
const b = e.encode('\ufeff ' + resolved);
for(let p=0;p<b.length;p++)
  assert.deepEqual([...cursor.push(b.subarray(p,p+1))],[], 'no prefix or fabricated frame may render before complete buffered EOF');
const [receipt] = cursor.push(undefined,true);
assert.equal(receipt.line,null);
assert.deepEqual(receipt.packet.usage,{prompt_tokens:9,completion_tokens:5});
assert.deepEqual(decodeChatPacket(receipt.packet),{events:[{kind:'text-delta',text}],finishReason:'stop'});
assert.doesNotThrow(()=>checkChatCompletion('stop',false,false));
assert.throws(()=>checkChatCompletion('length',false,false),/长度/);
assert.equal(decodeChatPacket(decode(new ChatFrameCursor('application/json'),serialize(body(text,'length')))[0].packet).finishReason,'length');

for (const wire of [
  'data: '+serialize(delta(text))+'\n\ndata: '+serialize(delta('','stop'))+'\n\ndata: [DONE]\n\n',
  serialize(delta(text))+'\r\n'+serialize(delta('','stop'))+'\r\n[DONE]\r\n',
  'data: '+serialize(delta(text))+'\r\n\r\ndata: '+serialize(delta('','stop'))+'\r\n\r\ndata: [DONE]\r\n\r\n',
]) {
  const chat=new ChatFrameCursor('application/json');
  const old=new ChatFrameCursor();
  // Verify byte-by-byte fidelity including split CR/LF and UTF-8; no loss or replay duplication.
  const actual=[],expected=[];
  const bytes=e.encode(wire);
  for (let p=0;p<bytes.length;p++) {const x=bytes.subarray(p,p+1);actual.push(...chat.push(x));expected.push(...old.push(x));}
  actual.push(...chat.push(undefined,true));expected.push(...old.push(undefined,true));
  assert.deepEqual(actual,expected);
  assert.ok(actual.every(i=>i.line!==null));
}

const refused=body(text,'stop',{refusal:'rather not'});
const multiple=body();multiple.choices.push({index:1,message:{role:'assistant',content:'bad'}});
const nativeAttempt=body(text,'stop',{tool_calls:[{id:'synthetic-untrusted'}]});
const otherRole=body(text,'stop',{role:'user'});
const filtered=body(text,'content_filter');
const hiddenOnly=body(null,'stop',{reasoning_content:hidden});
const cardAsText=body([{type:'reasoning',text:hidden}]);
for (const o of [refused,multiple,nativeAttempt,otherRole,filtered,hiddenOnly,cardAsText,body(text,'unknown'),[],{}, {choices:[{index:0,delta:{},message:{role:'assistant',content:text},finish_reason:'stop'}]}]) {
  assert.throws(()=>decode(new ChatFrameCursor('application/json'),serialize(o)),TerminalChatError);
}
assert.throws(()=>decode(new ChatFrameCursor('application/json'),'{\"choices\":['),TerminalChatError);
assert.throws(()=>decode(new ChatFrameCursor('application/json'),serialize(body('灯'.repeat(750000)))),TerminalChatError);
assert.throws(()=>[...new ChatFrameCursor('application/json').push(Uint8Array.from([0xff]),true)],TerminalChatError);
const arrayText=body([{type:'text',text:'灯影。'},{type:'output_text',text:'桂香。'}]);
assert.equal(decodeChatPacket(decode(new ChatFrameCursor('application/json'),serialize(arrayText))[0].packet).events[0].text,'灯影。桂香。');
const error = decode(new ChatFrameCursor('application/json'),serialize({error:{code:401,message:'upstream must not be shown'}}))[0];
assert.throws(()=>decodeChatPacket(error.packet),e=>e instanceof TerminalChatError && e.message==='接口返回 401');
const actualSse = new ChatFrameCursor('text/event-stream');
assert.throws(()=>decodeChatPacket(decode(actualSse,'data: '+serialize(body())+'\n\n')[0].packet),/非增量消息/);
assert.throws(()=>decode(new ChatFrameCursor('application/x-ndjson'),serialize(body())),/未结束/);
console.log('Buffered JSON: direct visibility + usage, no pseudo SSE; exact old SSE/NDJSON; 16 refusal/truncation/privilege boundaries.');
