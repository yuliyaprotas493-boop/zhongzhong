// Negative reproduction against a separately extracted, unmodified R09 source.
// Usage: R09_SOURCE_ROOT=/absolute/r09 node --experimental-transform-types --experimental-loader ./tests/s01_plain_fixture_loader.mjs tests/r10_cold_baseline.mjs
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
if(!process.env.R09_SOURCE_ROOT)throw Error('Set R09_SOURCE_ROOT to the original R09 source directory');
const {persistColdSplit,loadColdFromStore}=await import(pathToFileURL(resolve(process.env.R09_SOURCE_ROOT,'src/wanshi/core/mind/coldStore.ts')));
const s={mind:{version:1,turn:1000,ledger:{facts:[],beliefs:Array.from({length:450},(_,i)=>({id:'b'+i,text:'b'+i,conf:.1,turn:1}))}}};
const map=new Map();const store={put:async seg=>{map.set(seg.id,structuredClone(seg))},get:async id=>structuredClone(map.get(id)),delete:async id=>{map.delete(id)}};
const opts={triggerBytes:1};const good=await persistColdSplit(s,store,opts);assert(good.split);
let n=0;const fail=await persistColdSplit(s,{...store,put:async seg=>{if(++n===2)throw Error('fail');await store.put(seg)}},opts);assert(!fail.split);
assert.equal((await loadColdFromStore(good.state,store)).mode,'degraded');console.log('R09 reproduced: failed split deletes a segment referenced by a prior manifest');
const corrupt=await persistColdSplit(s,{...store,get:async id=>{const seg=await store.get(id);seg.beliefs[0].text+='bad';return seg}},opts);assert(corrupt.split);console.log('R09 reproduced: changed payload with unchanged checksum field accepted');
