import assert from 'node:assert/strict';
import { persistColdSplit, loadColdFromStore } from '../src/wanshi/core/mind/coldStore.ts';
import { createMindColdIdbStore } from '../src/wanshi/core/mind/coldIdb.ts';
import { setV2BackendForTests } from '../src/wanshi/core/saveIdb.ts';
import { createReplaySnapshotFactory } from '../src/wanshi/core/replaySnapshot.ts';
import { safeClone } from '../src/wanshi/core/safeClone.ts';
import { newGameState } from '../src/wanshi/types.ts';
const input = { mind: {version:1, turn:1000, ledger:{facts:[], beliefs:Array.from({length:450},(_,i)=>({id:'b'+i,holder:'p',text:'belief '+i,conf:.1,turn:1}))}}};
const before = structuredClone(input), opts={triggerBytes:1};
const map=new Map();let deletes=0;
const store={put:async s=>{map.set(s.id,structuredClone(s))},get:async id=>structuredClone(map.get(id)),delete:async id=>{deletes++;map.delete(id)}};
const good=await persistColdSplit(input,store,opts);assert(good.ok&&good.split);assert.equal(good.segments,3);assert.deepEqual(input,before);
const merged=await loadColdFromStore(good.state,store);assert.equal(merged.mode,'full');assert.deepEqual(merged.state.mind.ledger, input.mind.ledger);console.log('PASS cold split / full merge: 450 beliefs, three segments, input unchanged');
// Existing deterministic segments may already be referenced by a successful commit.
let writes=0;const failStore={...store,put:async seg=>{if(++writes===2)throw Error('injected write failure');await store.put(seg)}};
let fail=await persistColdSplit(input,failStore,opts);assert(!fail.ok&&!fail.split);assert.equal(fail.state,input);assert.equal(deletes,0);assert.equal((await loadColdFromStore(good.state,store)).mode,'full');console.log('PASS failed concurrent split does not delete a successful manifest’s segments');
// Same id, checksum field and record counts, but changed payload.
const corruptStore={...store,get:async id=>{const back=await store.get(id);if(back)back.beliefs[0].text+=' corrupted';return back}};
fail=await persistColdSplit(input,corruptStore,opts);assert(!fail.ok&&!fail.split);assert.equal(fail.state,input);assert.equal(deletes,0);console.log('PASS reject corrupt payload even when checksum field and counts match');
// Actual production immutable insert through injected transaction adapter.
const kv=new Map();let putCount=0;
setV2BackendForTests({async runTransaction(names,mode,fn){assert.deepEqual(names,['kv']);assert.equal(mode,'readwrite');const staged=structuredClone(kv);await fn({get:async(n,k)=>structuredClone(staged.get(k)),put:async(n,v,k)=>{putCount++;staged.set(k,structuredClone(v))},delete:async()=>{throw Error('unexpected delete')},getAll:async()=>[]});for(const [k,v] of staged)kv.set(k,v)}});
const real=createMindColdIdbStore('slot-a');const seg=map.values().next().value;
await real.put(seg);await real.put(structuredClone(seg));await real.put(Object.fromEntries(Object.entries(seg).reverse()));assert.equal(putCount,1);const conflicting=structuredClone(seg);conflicting.beliefs[0].text+=' changed';await assert.rejects(real.put(conflicting),/immutable key conflict/);assert.deepEqual(kv.values().next().value,seg);setV2BackendForTests(null);console.log('PASS production cold insert is idempotent and refuses same-key different content');
// Replay copy isolation, not a real Vue/parser benchmark.
const s=newGameState();s.phase='life';s.messages=[{role:'assistant',content:'hello',compositions:[{validated:true,at:1,state:{a:{x:'old'}}}]}];s.character={name:'before'};
const make=createReplaySnapshotFactory(s);const a=make();a.character.name='private';s.character.name='live migration';const b=make();assert.equal(b.character.name,'live migration');assert.equal(a.character.name,'private');assert.equal(a.messages,b.messages);assert.notEqual(a.messages,s.messages);assert.throws(()=>{a.messages[0].compositions[0].state.a.x='mutation'},TypeError);assert.equal(s.messages[0].compositions[0].state.a.x,'old');console.log('PASS one shared frozen transcript, private per-message state and current legacy fields');
// Explicitly count cloned message objects, plus wall time for isolated clone work.
const big=newGameState();big.phase='life';big.messages=Array.from({length:10000},(_,i)=>({role:i%2?'assistant':'user',content:`${i} `+'正文'.repeat(70)}));
const n=25;let start=performance.now();for(let i=0;i<n;i++)safeClone(big);const oldMs=performance.now()-start;
start=performance.now();const factory=createReplaySnapshotFactory(big);let first;for(let i=0;i<n;i++){const p=factory();if(i===0)first=p.messages;else assert.equal(p.messages,first)}const newMs=performance.now()-start;
console.log(JSON.stringify({scenario:'10000 messages, 25 replay contexts',oldClonedMessages:big.messages.length*n,newClonedMessages:big.messages.length,oldMs:Math.round(oldMs),newMs:Math.round(newMs),scope:'isolated clone workload; not full feed, browser or mobile latency'}));
