import assert from 'node:assert/strict';
import {feedRecords} from '../browser/records.mjs';
import {Host} from '../browser/host.mjs';
const enc=new TextEncoder();let checks=0;const pass=(x)=>{assert.ok(x);checks++};
async function* chunks(xs){yield* xs}
const records=Array.from({length:35},(_,i)=>JSON.stringify({seq:String(i),text:'雨🌙'}));const bytes=enc.encode(records.join('\n'));let batches=[];let n=await feedRecords(chunks([bytes]),async b=>batches.push(b));pass(n===35n);pass(batches.map(x=>x.length).join(',')==='16,16,2,1');pass(batches.flat().join('\n')===records.join('\n'));
for(let i=0;i<=bytes.length;i++){let lines=[];const count=await feedRecords(chunks([bytes.slice(0,i),bytes.slice(i)]),async b=>lines.push(...b));pass(count===35n&&lines.join('\n')===records.join('\n'));}
await assert.rejects(feedRecords(chunks([Uint8Array.of(0xff)]),async()=>{}));checks++;
await assert.rejects(feedRecords(chunks([enc.encode('雨'.repeat(8193))]),async()=>{}));checks++;
let controller=new AbortController();controller.abort();await assert.rejects(feedRecords(chunks([bytes]),async()=>{},{signal:controller.signal}));checks++;
globalThis.requestAnimationFrame=fn=>queueMicrotask(fn);const host=new Host({profile:()=>JSON.stringify({major:1,minor:0,features:15})},{},1n);host.onError=()=>{};host.wait=async()=>{};let calls=[],flushes=0;host._flush=async()=>{flushes++};host.bridge={model_records(g,s){calls.push(s);return JSON.stringify(calls.length===1?{ok:false,pressure:true,accepted:2}:{ok:true,pressure:false,accepted:s.split('\n').length})}};await host.submitRecords(1n,records.slice(0,5));pass(calls.length===2&&calls[1]===records.slice(2,5).join('\n'));pass(flushes===2);
host.bridge.model_records=()=>JSON.stringify({ok:false,pressure:false,accepted:1,error:'bad'});await assert.rejects(host.submitRecords(1n,records.slice(0,3)),/bad/);checks++;
host.bridge.model_records=()=>JSON.stringify({ok:true,pressure:false,accepted:0});await assert.rejects(host.submitRecords(1n,records.slice(0,3)),/invalid batch receipt/);checks++;
console.log(`${checks} assertions passed: actual JS framing/host, fake bridge receipts; no Rust execution. ${bytes.length+1} UTF-8 two-chunk split positions.`);
