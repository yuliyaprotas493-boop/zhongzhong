// Real gate by default. --host-only deliberately uses a JS lexical test double;
// neither this mode nor the frozen v164 P0 reference proves Rust execution.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { setOpenOutputOverride } from '../src/wanshi/core/openOutputConfig.ts';
import { LiveEnvelope as Old } from './fixtures/egi-rs02/p0-liveEnvelope.ts';
import { LiveEnvelope } from '../src/wanshi/genui/liveEnvelope.ts';
import { createRustCompute, installEgiCompute } from '../src/wanshi/core/rust/backend.ts';
import { testBinary } from '../scripts/egi-rust-proof.mjs';
const hostOnly=process.argv.includes('--host-only');
// Independent executable ABI oracle, only for host wiring or direct differential.
import { lex } from './fixtures/egi-rs04/lex-oracle.mjs';
import { makeStreamDouble } from './fixtures/egi-rs04/stream-double.mjs';
// This frozen oracle models the original strict 120-node, 262144-unit limits.
setOpenOutputOverride(false);
let backend, calls=0, binarySha256;
let double;
if(hostOnly){double=makeStreamDouble();backend=await double.create(createRustCompute);}
else{
  const binary=testBinary();
  binarySha256=createHash('sha256').update(binary).digest('hex');
  backend=await createRustCompute(Uint8Array.from(binary));
}
let seed=0x8a732;const rnd=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
const atoms=['','中文','😀','\ud800','\udfff','\\','"','\n','\x00','\u2028','null',true,false,1e25,-0.04,null];
const doc=children=>JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Column',children}});
const leaf=text=>({type:'Text',props:{text}});
const inputs=[doc([leaf('甲'),leaf('乙')]),...atoms.map(x=>doc([leaf(x)])),
 '{"root":{"type":"Column","children":[{"type":"Text"},{"type":"Text","props":{"text":"半截',
 '{"a":true\u00a0}', '{"a":true\u2028}', '{"a":true\v}', '{"a":true\t}', '{"a":truefalse}', '{"a":1e}', '{"a":1e-4}', '{"a":01}', '{"a":1,"a":2}', '{"__proto__":1}', '{"a":1,}', '{"a":[1,]}', '{"a":"\\q"}', '{"a":"\\uD800"}', '{"a":"\x00"}', '{"a":false}  {', '{"a":false} "', 'true', '"x"', '[]', '{"a":'+ '1'.repeat(12002)+'}', '{"a":"'+'a'.repeat(12004)+'"}', '{"a":"'+'😀'.repeat(6001)+'"}', '{"a":'+ '['.repeat(65)+'0'+']'.repeat(65)+'}', doc(Array.from({length:121},()=>leaf('x'))), ' '.repeat(262144)+'{}', ' '.repeat(32767)+'😀', ' '.repeat(32766)+'{"a":"😀"}'];
for(const name of readdirSync('tests/fixtures/egi-r3').filter(x=>x.endsWith('.json'))){try{const v=JSON.parse(readFileSync('tests/fixtures/egi-r3/'+name,'utf8'));if(v.root)inputs.push(JSON.stringify(v));}catch{}}
for(let i=0;i<160;i++){const s=doc(Array.from({length:1+rnd(9)},()=>leaf(atoms[rnd(atoms.length)])));inputs.push(s);const pos=rnd(s.length);inputs.push(s.slice(0,pos)+['','?',']','\\','\ufeff','"'][rnd(6)]+s.slice(pos+1));inputs.push(s.slice(0,rnd(s.length)));}
// Verify direct lexical boundary results before installing the backend.
let direct=0;
for(const input of inputs){let state={mode:0,tokenLength:0,scanned:0};for(let at=0;at<input.length;){const end=Math.min(input.length,at+1+rnd(31)),s=input.slice(at,end),expect=lex(s,state),got=backend.scanStream(s,state);assert.deepEqual(got,expect,`lex ${direct}`);direct++;if(got.invalid)break;state=got.state;at=end;}}
// Explicitly challenge the new tight workspace bound at full ABI size,
// including a bare token carried in from the previous batch.
const maxCases=[['1,'.repeat(16384),0],[',1'.repeat(16384),1],['😀'.repeat(16384),0],['"'+'a'.repeat(32766)+'"',0],[',',1]];
for(const [text,mode] of maxCases){const state={mode,tokenLength:mode?1:0,scanned:0};assert.deepEqual(backend.scanStream(text,state),lex(text,state));}
// The original observer has not been modified and imports no Rust backend.
// Test every observed frame, not only complete JSON; include malformed and budget cases.
function observation(p){let frame;try{frame=p.take()}catch(e){frame={error:e.name}}return {frame,invalid:p.invalid,nodes:p.nodes,scanned:p.scanned};}
// The frozen P0 observer is still the oracle for *every* input offset.
// Derive the next due node using only its snapshots. No candidate counters,
// internal helper or returned frame can move the oracle's schedule.
let eager=0, coalesced=0, sealed=0, rejected=0;
function budgetOracle() {
  let next=1, slots=49, total=0, hints=0, lastHint='', lastRevision=-1;
  return ref=>{
    // P0 emits only on structural changes. Ask its *unchanged* snapshotter
    // about the earliest typed placeholders even before a node closes. Count
    // these frames in the same budget; compare all fields on every offset.
    let expected=observation(ref);
    if(expected.invalid){rejected++;return expected;}
    const {nodes}=expected, revision=2*nodes+Number(ref.ended);
    const hintOnly=revision===lastRevision;
    if(!expected.frame){
      if(hints>=3 || nodes>43 || !hintOnly) return expected;
      ref.last=-1;
      expected=observation(ref);
    }
    const {frame}=expected;
    const hint=frame?.skeletons?.[0];
    const signature=typeof hint?.nodeType==='string' ? JSON.stringify(hint) : '';
    if(hintOnly && (!signature || signature===lastHint || hints>=3))return {...expected,frame:null};
    if(frame?.value || hintOnly){
      const complete=frame.pendingPaths.length===0;
      if(!complete && nodes>43 && nodes<next){coalesced++;return {...expected,frame:null};}
      if(complete)sealed++;
      else if(nodes<=43)eager++;
      assert.ok(slots>0);
      slots--;
      if(!complete){
        assert.ok(slots>0);
        next=nodes+Math.ceil((121-nodes)/slots);
      }
    }
    if(frame){
      assert.ok(++total<=50);
      if(hintOnly)hints++;
      if(signature)lastHint=signature;
      lastRevision=revision;
    }
    return expected;
  };
}
let frames=0, traces=0;
const fallback=new LiveEnvelope();
// Catch off-by-one around 42 children + typed root, a valid full-capacity
// envelope, and a failure after coalescing has already begun.
for(const n of [42,43,44,87,119,120]){
  const s=doc(Array.from({length:n},(_,i)=>leaf('节点'+i+'𠮷')));
  inputs.push(s,s.slice(0,-3)+',]}}');
}
const histories={};
for(const mode of ['ts','wasm']){
  if(mode==='wasm')installEgiCompute(backend);
  frames=traces=eager=coalesced=sealed=rejected=0;
  for(const [idx,s] of inputs.entries()){
    const sizes=s.length>20000?[1+Math.floor(s.length/13),32768,s.length]:[1,2,7,31,s.length||1];
    for(const step of sizes){
      const ref=new Old(),candidate=new LiveEnvelope(),expected=budgetOracle();
      for(let at=0;at<s.length;at+=step){
        const chunk=s.slice(at,at+step);
        ref.feed(chunk);candidate.feed(chunk);
        assert.deepEqual(observation(candidate),expected(ref),`${mode} input ${idx} step ${step} offset ${at}`);
        frames++;
        if(ref.invalid)break;
      }
      ref.feed('more');candidate.feed('more');
      assert.deepEqual(observation(candidate),expected(ref));
      traces++;
    }
  }
  assert.ok(eager>0 && coalesced>0 && sealed>0 && rejected>0);
  histories[mode]={traces,frames,eager,coalesced,sealed,rejected};
}
assert.deepEqual(histories.ts,histories.wasm);
fallback.feed('{}');assert.equal(fallback.invalid,false); // pins offline reference before install
if(hostOnly){calls=double.stats.calls;assert.ok(calls>0);assert.equal(double.live.size,0);assert.equal(double.stats.allocs,double.stats.frees);}
// Compare end-to-end observer policies (P0 eager vs new bounded), NOT Rust in isolation.
// Measure the complete observer (transfer + lexical + semantic + snapshots),
// not only the Rust inner loop. These timings are intentionally absent in
// host-only runs, where the backend is a JS double.
const benchmarks=[];
if(!hostOnly){
  const source=doc(Array.from({length:100},(_,i)=>leaf('条目'+i+'：'+ '汉字😀'.repeat(50))));
  for(const step of [1,16,256,4096,source.length]){
    function timed(C){const p=new C();const t=performance.now();for(let i=0;i<source.length;i+=step){p.feed(source.slice(i,i+step));p.take()}assert.equal(p.invalid,false);return performance.now()-t;}
    for(let i=0;i<3;i++){timed(Old);timed(LiveEnvelope);}
    const a=[],b=[];for(let i=0;i<11;i++){a.push(timed(Old));b.push(timed(LiveEnvelope));}
    a.sort((x,y)=>x-y);b.sort((x,y)=>x-y);benchmarks.push({chunkUnits:step,referenceP50Ms:a[5],rustHostP50Ms:b[5]});
  }
}
const result={mode:hostOnly?'HOST_ONLY_JS_DOUBLE':'REAL_WASM',inputs:inputs.length,lexicalBatches:direct,observerTraces:traces,frames,histories,maxBatchCases:maxCases.length,modelCalls:0,benchmarks,...(hostOnly?{abiDouble:double.stats}: {binarySha256})};
if (!hostOnly) { mkdirSync('release/egi-r3-evidence/rs04',{recursive:true});writeFileSync(`release/egi-r3-evidence/rs04/${hostOnly?'host':'wasm'}-results.json`,JSON.stringify(result,null,2)+'\n'); } console.log(result);
