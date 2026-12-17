import assert from 'node:assert/strict';
import {MAX_WIRE_FENCE_CHARS} from '../src/wanshi/genui/wireBudget.ts';
import {parseCompositionMessage} from '../src/wanshi/genui/parser/index.ts';
import {scanFences,countEnvelopeFences,changedFenceIdentity,bareEnvelope} from '../src/wanshi/genui/fenceAlias.ts';
import {GenuiMessageStream,parseAssistantV2Compositions,stampProtocol} from '../src/wanshi/genui/messageKernel.ts';
import {newCtx,readNarrativeBlocks} from '../src/wanshi/protocol/parser.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const spec=text=>({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text}}});
const json=JSON.stringify(spec('图形说明 🌱'));
const normal='```wanshi-ui\n'+json+'\n```';
const variants=[normal,normal.replace('wanshi-ui','WANSHI-COMPOSITION'),normal.replace('wanshi-ui','json'),normal.replace('wanshi-ui',''),normal.replace('\n```','```'),normal.replace('wanshi-ui','json').replace('\n```','```'),normal.replace(/\n/g,'\r\n')];
const state=(raw,phase='life')=>({phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:1,content:raw}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
const ctx=(raw,phase)=>newCtx(state(raw,phase),0);
const closed=(raw)=>[...scanFences(raw.split(/\r?\n/))].filter(x=>x.envelope);
const parsed=(raw,repair=true)=>parseCompositionMessage(raw,repair);
const compare=(raw,expected,failed=false)=>{
 const p=parsed(raw);assert.equal(p.failed,failed,raw);assert.equal(p.parts.filter(x=>x.kind==='composition').length,expected,raw);
 assert.equal(countEnvelopeFences(raw),p.parts.filter(x=>x.kind==='composition'||x.kind==='legacy'||x.errors).length,raw);
};
for(const v of variants){ compare(v,1); assert.deepEqual(parsed(v).parts[0].spec,spec('图形说明 🌱')); }
assert.equal(changedFenceIdentity(normal),false);
assert.equal(changedFenceIdentity(variants[5]),true);
assert.equal(changedFenceIdentity(variants[6]),false);
const lost='```wanshi-ui\n{"schema":"wanshi-composition",\n'+normal+'\n末尾正文。';
compare(lost,1,true);assert.equal(closed(lost).length,2);assert.equal(closed(lost)[0].closed,false);assert.equal(changedFenceIdentity(lost),true);
const ordinary='```js\nconst s = {"schema":"wanshi-composition"};\n```\n正文。\n'+normal;
compare(ordinary,1);assert.match(parsed(ordinary).parts[0].text,/const s/);
const ordinaryTail='```js\nconst a = {} ```\nstill ordinary\n```\n'+normal;
compare(ordinaryTail,1);assert.match(parsed(ordinaryTail).parts[0].text,/still ordinary/);
const inlineCode='```js\nordinary\n```wanshi-ui\n'+json+'\n```';compare(inlineCode,0);assert.equal(countEnvelopeFences(inlineCode),0);
const malformedBare='{"schema":"wanshi-composition", "root":';
assert.ok(parsed(malformedBare).failed);assert.ok(parsed(json,false).failed);assert.ok(bareEnvelope(json));compare(json,1);assert.deepEqual(readNarrativeBlocks(json),[]);
const mixed='前文。\n'+variants[5]+'\n中间正文。\n'+normal+'\n末尾。';compare(mixed,2);assert.equal(countEnvelopeFences(mixed),2);
assert.deepEqual(readNarrativeBlocks(mixed).map(x=>x.text),['前文。','中间正文。','末尾。']);
// Bare object followed by prose or a later independent fence stays inert;
// legitimate suffix and the next valid component survive.
const mixedBare=json+'\n尾部正文。\n'+normal;
compare(mixedBare,1,true);
assert.deepEqual(readNarrativeBlocks(mixedBare).map(x=>x.text),['尾部正文。']);
const brokenBare=malformedBare+'\n'+normal+'\n后续正文。';
compare(brokenBare,1,true);
assert.deepEqual(readNarrativeBlocks(brokenBare).map(x=>x.text),['后续正文。']);
const deep='{"schema":"wanshi-composition","version":1,"root":'+('{"type":"Column","children":[').repeat(1200)+JSON.stringify(spec('深层').root)+(']}').repeat(1200)+'}';
const huge='```wanshi-ui\n'+deep+'\n```\n保留正文。\n'+normal;
compare(huge,1,true);assert.match(parsed(huge).parts.find(x=>x.kind==='text'&&!x.errors).text,/保留正文/);
const oversized='```wanshi-ui\n'+JSON.stringify(spec('a'.repeat(MAX_WIRE_FENCE_CHARS - JSON.stringify(spec('')).length + 1)))+'\n```\n'+normal;
compare(oversized.replace('aaaaaaaa','aaaaaaa'),2,false);
compare(oversized,1,true);
const proto='```wanshi-ui\n'+json.replace('"version":1','"version":1,"__proto__":{"polluted":true}')+'\n```\n'+normal;
compare(proto,1,true);assert.equal({}.polluted,undefined);
let splits=0;
// The actual production stream, with an inert host and test-only Vue shim.
// Unknown tags and bare objects are deferred for complete parsing, not live-authorized.
for(const raw of [...variants,mixed,lost,json,malformedBare,mixedBare,brokenBare]){
 const ref=(()=>{const c=ctx(raw);const s=new GenuiMessageStream(c,undefined,false,true,false,true);s.push(raw,true);return {deferred:s.deferredComposition,failed:s.fenceFailed,blocks:c.blocks.map(x=>[x.type,x.text])}})();
 assert.ok(ref.deferred,raw);
 for(let i=0;i<=raw.length;i++){
  const c=ctx(raw);const s=new GenuiMessageStream(c,undefined,false,true,false,true);s.push(raw.slice(0,i));s.push(raw.slice(i),true);
  assert.deepEqual({deferred:s.deferredComposition,failed:s.fenceFailed,blocks:c.blocks.map(x=>[x.type,x.text])},ref,`split ${i}`);splits++;
 }
}
const bad=ctx(malformedBare);const s=new GenuiMessageStream(bad,undefined,false,true,false,true);s.push(malformedBare);s.finishPartial();assert.ok(s.deferredComposition);assert.ok(s.fenceFailed);assert.equal(s.compositions.length,0);assert.ok(!bad.blocks.some(x=>x.text?.includes('schema')));
const m={role:'assistant'};stampProtocol(m);assert.equal(m.wireFraming,2);assert.equal(m.protocol,2);
// Real host path, mock UI only: two recovered fences, old ambiguous receipt cannot be reused.
const raw=lost;for(const version of [undefined,1]){
 const st=state(raw);st.messages[0].wireFraming=version;st.messages[0].compositions=[{validated:true,at:1},{validated:true,at:1}];
 const c=newCtx(st,0);const result=parseAssistantV2Compositions(raw,c,{save:{id:'r703',state:st},genre:'wuxia',messageId:'0',mode:'replay',reopening:true});
 assert.equal(result.compositions.filter(x=>x.kind==='composition').length,version===1?1:0);
}
// Full host path on all valid encodings, including the actual final parsed spec.
for(const raw of [...variants,json,mixed]){
 const st=state(raw), c=newCtx(st,0);
 const result=parseAssistantV2Compositions(raw,c,{save:{id:'r703-live',state:st},genre:'wuxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},isVisible:()=>true});
 assert.equal(result.compositions.filter(x=>x.kind==='composition').length,countEnvelopeFences(raw));
 assert.equal(result.failed,false);
}
let previewRuns=0;
for(const raw of [...variants,mixed,lost,json,mixedBare,brokenBare])for(const size of [1,3,7,31,256]) {
 const c=ctx(raw), s=new GenuiMessageStream(c,undefined,false,true,true,true);
 for(let i=0;i<raw.length;i+=size)s.push(raw.slice(i,i+size));
 s.push('',true); assert.ok(s.deferredComposition); previewRuns++;
 // No host, no live submission grant in preview. Complete reconciliation is the authority.
 assert.ok(s.compositions.every(x=>x.kind!=='composition'||x.partial));
}
// A plain initial JSON-like object does not become a protocol envelope.
assert.equal(parsed('{"data":42}\n正文。').failed,false);
const oldNormal=state(normal);delete oldNormal.messages[0].wireFraming;oldNormal.messages[0].compositions=[{validated:true,at:1}];
assert.equal(parseAssistantV2Compositions(normal,newCtx(oldNormal,0),{save:{id:'old-normal',state:oldNormal},genre:'wuxia',messageId:'0',mode:'replay',reopening:true}).compositions.filter(x=>x.kind==='composition').length,1);
console.log(`PASS R7.03: ${splits} actual stream two-chunk splits and ${previewRuns} provisional stream runs; shared framing, alias/ordinary code, isolated lost-close recovery, bare staging, and old receipt protection (mock Vue only).`);
