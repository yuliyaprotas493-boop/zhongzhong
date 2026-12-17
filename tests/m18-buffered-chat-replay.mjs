/** A delivered buffered reply has semantic text, not invented raw SSE evidence. */
import assert from 'node:assert/strict';
import { ChatFrameCursor, decodeChatPacket } from '../src/wanshi/core/kernel/chatWire.ts';
import { ReplayRecorder } from '../src/wanshi/core/replay/recorder.ts';
import { buildFixture, validateFixture } from '../src/wanshi/core/replay/fixture.ts';
import { ReplaySampleMissingError, replayFixtureChunks } from '../src/wanshi/core/replay/replayAdapter.ts';

const answer='窗纸轻轻响了一下。';
const fakeMemory=new Map();
const memory={getItem:k=>fakeMemory.get(k)??null,setItem:(k,v)=>fakeMemory.set(k,v),removeItem:k=>fakeMemory.delete(k)};
function record(finish){
 const rec=new ReplayRecorder({enabled:true,phases:['life'],maxFixtures:5},memory);
 assert.equal(rec.beginGeneration({requestId:'P',turnId:'P',generationId:'P:0',phase:'life',model:'fixture',ablation:null,isE13:false}),true);
 rec.recordRequest('{"model":"fixture","stream":true}');
 const payload={object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:answer,reasoning_content:'不是输出'},finish_reason:finish}]};
 const c=new ChatFrameCursor('application/json');
 const packets=[...c.push(new TextEncoder().encode(JSON.stringify(payload))),...c.push(undefined,true)];
 for(const f of packets){
  if(f.line!==null)rec.recordSseFrame(f.line);
  for(const v of decodeChatPacket(f.packet).events)rec.recordStreamEvent(v);
 }
 if(finish==='stop')rec.recordStreamEvent({kind:'completed',endTurn:true,finishReason:finish});
 return rec.finishGeneration({rawText:answer,finishReason:finish,outcome:finish==='stop'?'ok':'length'});
}
const make = g=>buildFixture({fixtureId:'buffered-fictional-fixture',source:'mock',generation:g,initialState:{genre:'xianxia',mechanism:null,phase:'life',messageCount:0,hasCharacter:true}});
const live=record('stop');
assert.deepEqual(live.r0Frames,[]);
assert.equal(live.r1Events.length,2);
assert.equal(JSON.stringify(live.r1Events).includes('不是输出'),false);
const fixture=make(live);
assert.equal(validateFixture(fixture).ok,true);
assert.deepEqual(replayFixtureChunks(fixture),[answer]);
const length=make(record('length'));
assert.throws(()=>replayFixtureChunks(length),ReplaySampleMissingError);
assert.deepEqual(replayFixtureChunks(length,{allowPartial:true}),[answer]);
console.log('Buffered reply replays from real semantic events; no invented SSE. Length preview not accepted as a finished answer.');
