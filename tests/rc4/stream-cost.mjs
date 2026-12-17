// Run from the project root. Add an unpacked RC3 source root for an A/B comparison.
// The tiny storage probe counts reads only; this is *not* real model or browser latency.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { LiveEnvelope } from '../../src/wanshi/genui/liveEnvelope.ts'
import { createRustCompute, installEgiCompute } from '../../src/wanshi/core/rust/backend.ts'
import { makeStreamDouble } from '../fixtures/egi-rs04/stream-double.mjs'
const before = process.argv[2] ? (await import(pathToFileURL(resolve(process.argv[2], 'src/wanshi/genui/liveEnvelope.ts')))).LiveEnvelope : null
let reads = 0
delete process.env.WANSHI_OPEN_OUTPUT
Object.defineProperty(globalThis, 'localStorage', { configurable:true, value: { getItem: () => { reads++; return '1' } } })
const source = JSON.stringify({root:{ type:'Column', children:Array.from({length:500},(_,i)=>({type:'Text',props:{text:String(i).padStart(2000,'好')}})) }})
const step=256, repeats=3
function measure(C) {
 reads = 0
 let last, frames=0
 const start=performance.now(), parser=new C()
 for(let i=0;i<source.length;i+=step) {
  parser.feed(source.slice(i,i+step))
  const frame=parser.take()
  if (frame?.value) {last=frame;frames++}
 }
 const ms=performance.now()-start
 assert.equal(parser.invalid,false)
 assert.equal(parser.scanned,source.length)
 assert.deepEqual(last.pendingPaths,[])
 assert.equal(JSON.stringify(last.value),source)
 return {ms:Number(ms.toFixed(3)), reads, frames}
}
const samples = {base:[], current:[]}
for(let run=0;run<repeats;run++) {
 if(before && run%2===0)samples.base.push(measure(before))
 samples.current.push(measure(LiveEnvelope))
 if(before && run%2===1)samples.base.push(measure(before))
}
assert(samples.current.every(r=>r.reads<=2&&r.frames<=50))
const median = rows => rows.map(r=>r.ms).sort((a,b)=>a-b)[Math.floor(rows.length/2)] ?? null
console.log(JSON.stringify({scope:'isolated live envelope + snapshot, Node, not network/model/paint',node:process.version,chars:source.length,step,repeats,medianMs:{base:median(samples.base),current:median(samples.current)},samples}))

// The ABI double verifies host hand-off only, not actual Rust execution.
const mock=makeStreamDouble()
installEgiCompute(await mock.create(createRustCompute))
const cases = [
 [source, step],
 [JSON.stringify({a:'好'.repeat(11995)+'"尾',type:'Text'}),12002],
 [JSON.stringify({a:'好'.repeat(11995)+'\n尾',type:'Text'}),12002],
 [JSON.stringify({a:'好'.repeat(16000),type:'Text'}),210],
 [' '.repeat(262141)+'{"a":42,"type":"Text"}',262143],
 [' '.repeat(262138)+'{"a":42,"type":"Text"}',262144],
]
for(const [text,n] of cases) {
 const parser=new LiveEnvelope()
 for(let i=0;i<text.length;i+=n)parser.feed(text.slice(i,i+n))
 assert.equal(parser.invalid,false)
 assert.equal(JSON.stringify(parser.take().value),JSON.stringify(JSON.parse(text)))
 assert.equal(parser.scanned,text.length)
}
assert(mock.stats.calls>0)
assert.equal(mock.live.size,0)
assert.equal(mock.stats.allocs,mock.stats.frees)
console.log(JSON.stringify({mode:'host-only, JS ABI double',cases:cases.length,...mock.stats}))

