// This suite requires the REAL compiled Rust WASM. No substitute is accepted.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRustCompute, installEgiCompute } from '../src/wanshi/core/rust/backend.ts';
import { testBinary } from '../scripts/egi-rust-proof.mjs';
import { measureText, budgetRequest } from '../src/wanshi/core/requestBudget.ts';
import { assembleContext } from '../src/wanshi/core/kernel/context.ts';
const binary=testBinary();
const rust=await createRustCompute(Uint8Array.from(binary));
const stub='（此回执超出本轮上下文预算；必要时按更窄范围重查，不将缺失视为事实。）',sl=JSON.stringify(stub).length;
const expectedMeasure=s=>({bytes:new TextEncoder().encode(s).length,ascii:[...s].filter(c=>c.charCodeAt(0)<128).length});
function expectedFit(s,remaining){const diff=JSON.stringify(s).length-sl;if(diff<=remaining)return {content:s,cost:diff,full:true};let content=stub,cost=0;for(const line of s.split('\n')){const n=JSON.stringify(line).length;if(n>remaining-cost)break;cost+=n;content+='\n'+line}return {content,cost,full:false}}
let seed=0x61873;const rnd=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
const glyphs=['a','中','é','😀','\ud800','\udfff','\n','\r','\t','\x00','"','\\','\u2028','\u007f','\u0800',''];
const gen=n=>Array.from({length:n},()=>glyphs[rnd(glyphs.length)]).join('');
const samples=['','\n','\n\n','a\n','\ud800\udc00\ud800','a'.repeat(32767)+'😀\ud800','\ud800'.repeat(32769),'x'.repeat(2_000_000),'a\n'.repeat(500000),'\x00'.repeat(200000),...Array.from({length:2000},()=>gen(rnd(512)))];
let fitCases=0;for(const s of samples){assert.deepEqual(rust.measure(s),expectedMeasure(s));for(const b of [0,1,2,3,9,31,64,256,1000,35000]){assert.deepEqual(rust.fit(s,b,stub,sl),expectedFit(s,b));fitCases++;}}
console.log(`Rust differential: ${samples.length} meters, ${fitCases} receipts`);
const inputs=Array.from({length:500},(_,i)=>{const required={contract:'规则',genui:'原始表达段',contractFinal:'最终授权'};return {sections:Object.entries(required).map(([name,text],order)=>({name,text,order})),context:{required,tiers:[{key:'notes',heading:'资料',lines:[gen(10),gen(200)]}]},base:{model:'fixture',tools:[]},history:[{role:'assistant',content:gen(rnd(1000))},{role:'user',content:gen(50)}],rounds:[{call:{role:'assistant',content:'',tool_calls:[{id:'a'}]},replies:[{role:'tool',tool_call_id:'a',content:gen(rnd(1500))}]}],limit:[35000,50000,1200,240,500,7000][i%6]}});
const run=i=>{try{return {a:assembleContext(i)}}catch(e){return {error:e.message}}};
const baseline=inputs.map(run);
const timingArgs=[['short','普通资料\n'.repeat(30)],['large-line','甲'.repeat(2_000_000)],['large-lines','短行。\n'.repeat(180000)]].map(([name,s])=>({name,args:[{model:'test'},{required:{contract:'规则'},tiers:[]},[{role:'user',content:'继续'}],[{call:{role:'assistant',content:'',tool_calls:[{id:'r'}]},replies:[{role:'tool',tool_call_id:'r',content:s}]}],35000]}));
function bench(args){for(let i=0;i<10;i++)budgetRequest(...args);const samples=[];for(let i=0;i<31;i++){const t=performance.now();budgetRequest(...args);samples.push(performance.now()-t)}samples.sort((a,b)=>a-b);return {p50:samples[15],p95:samples[29]}}
const before=timingArgs.map(({args})=>({output:budgetRequest(...args),timing:bench(args)}));
installEgiCompute(rust);for(let i=0;i<inputs.length;i++)assert.deepEqual(run(inputs[i]),baseline[i]);
const benchmarks=timingArgs.map(({name,args},i)=>{assert.deepEqual(budgetRequest(...args),before[i].output);return {name,typescript:before[i].timing,rustWasm:bench(args)}});
const result={status:'WASM_DIFFERENTIAL_PASS',binarySha256:createHash('sha256').update(binary).digest('hex'),bytes:binary.length,meters:samples.length,fitCases,fullRequests:inputs.length,benchmarks,modelCalls:0,notes:'Node microbench includes transfer costs; not browser or whole-turn speed. No performance claim without target device measurement.'};
mkdirSync('release/egi-r3-evidence',{recursive:true});writeFileSync('release/egi-r3-evidence/a06-rust-wasm.json',JSON.stringify(result,null,2)+'\n');console.log(result);
