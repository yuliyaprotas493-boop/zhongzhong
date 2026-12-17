import assert from 'node:assert/strict';
import { modelHistoryText, requestHistoryText } from '../src/wanshi/core/kernel/proseFraming.ts';
const f = String.fromCharCode(96).repeat(3);
const panel = '{"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Text","props":{"text":"可见作品私下不自动引用"}}}';
const opening = '桥边水退了一尺。\n';
const continuing = '有人循着水纹往前走。\n';
const completeFact = '[账]只有已结束的旧账行按原语义传递\n';
const danglingFact = '[账]未结束的虚拟账行';
const ordinaryCode = f+'json\r\n{"scene":"不是交互协议"}\r\n'+f+'\r\n';
const interrupted = {role:'assistant',silent:true,protocol:2,wireFraming:2};
const seen = (content, flags = {}) => modelHistoryText({...interrupted,...flags,content});
const block = (tag,body,close=true)=>f+tag+'\n'+body+(close?'\n'+f+'\n':'');
const stopped = opening+block('wanshi-ui',panel)+continuing+completeFact;
const tail = block('wanshi-ui','未闭合草稿不自动外送',false);
assert.equal(seen(stopped+tail), opening+continuing+completeFact);
assert.equal(seen(stopped+danglingFact), opening+continuing+completeFact);
assert.equal(seen(rescueWithAnotherBlock()), opening+continuing+completeFact);
function rescueWithAnotherBlock() {
 return opening+tail+'\n'+block('wanshi-composition',panel)+continuing+completeFact;
}
assert.equal(seen(opening+block('genui',panel)+ordinaryCode+continuing),opening+ordinaryCode+continuing);
assert.equal(seen(opening+block('json',panel)+ordinaryCode+continuing),opening+ordinaryCode+continuing);
assert.equal(seen(opening+panel+'\n'+continuing),opening+continuing);
assert.equal(seen(opening+f+'text\n不是协议，含字样 wanshi-ui\n'+f+'\n'+continuing),
 opening+f+'text\n不是协议，含字样 wanshi-ui\n'+f+'\n'+continuing);
assert.equal(seen(stopped,{silent:false}),stopped);
assert.equal(seen(stopped,{wireFraming:1}),stopped);
assert.equal(seen(stopped,{planning:true}),stopped);
assert.equal(seen(stopped,{turnKind:'meta'}),stopped);
assert.equal(seen(stopped,{role:'user'}),stopped);
assert.equal(seen(panel), '');
assert.equal(requestHistoryText({...interrupted,content:'\n'+panel}), '【程序说明】上一条回复已中断，无可续用正文。');
assert.equal(requestHistoryText({...interrupted,content:stopped+tail}), opening+continuing+completeFact);
assert.equal(requestHistoryText({...interrupted,silent:false,content:panel}),panel);
console.log('Interrupted model history: known envelopes/unclosed tail excluded; exact prose, completed facts, normal code, original data, unaffected modes held');
