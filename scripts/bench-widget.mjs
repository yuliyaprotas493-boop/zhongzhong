// Local CPU microbenchmark, not a model latency or frame-rate claim.
// Compare the legacy/lease bridges on identical real template text. Use a
// checked-in revision so this is still reproducible after committing changes.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'

const base=process.argv[2] ?? '77d2c4b'
assert.match(base,/^[0-9a-f]{7,40}$/i)
const file='public/wasm/wanshi_widget_core.wasm'
const input=readFileSync('src/wanshi/ui/edition/TimeImprint.vue','utf8')
  .replace(/^<script[\s\S]*?<\/script>/,'').replace(/\r\n/g,'\n')
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{ignoreBOM:true})
function bridge(bytes,lease) {
  const core=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  const sizes={raw:bytes.length,gzip:gzipSync(bytes).length,initialMemory:core.memory.buffer.byteLength}
  function prepare(raw,streaming) {
    const encoded=lease ? null : encoder.encode(raw)
    const capacity=encoded?.length ?? raw.length*3
    const ptr=core.wasm_alloc(capacity)
    if (!ptr) throw Error('no memory')
    try {
      const view=new Uint8Array(core.memory.buffer,ptr,capacity)
      if(encoded) view.set(encoded)
      const used=encoded?.length ?? encoder.encodeInto(raw,view).written
      const hash=core.prepare_widget_html(ptr,used,+streaming)>>>0
      const html=lease && !streaming ? raw : decoder.decode(new Uint8Array(core.memory.buffer,core.wasm_out_ptr(),core.wasm_out_len()))
      return {hash,html}
    } finally { core.wasm_dealloc(ptr,capacity) }
  }
  return {prepare,sizes}
}
const versions=[bridge(execFileSync('git',['show',base+':'+file]),false),bridge(readFileSync(file),true)]
const samples=9, count=600
console.log('Input bytes:',encoder.encode(input).length, 'Node:',process.version,'Median of',samples,'x',count)
console.table({[base]:versions[0].sizes,local:versions[1].sizes})
let sink=0
for(const streaming of [true,false]) {
  const [a,b]=versions.map(v=>v.prepare(input,streaming))
  assert.deepEqual(a,b)
  const times=[[],[]]
  for(let k=0;k<=samples;k++) {
    for(let j=0;j<2;j++) {
      const i=(j+k)%2, fn=versions[i].prepare
      const start=performance.now()
      for(let n=0;n<count;n++) {
        const value=fn(input,streaming)
        sink+=value.hash+value.html.length
      }
      const elapsed=performance.now()-start
      if(k>0) times[i].push(elapsed*1000/count)
    }
  }
  const [before,after]=times.map(t=>t.sort((a,b)=>a-b)[Math.floor(samples/2)])
  console.log(streaming?'preview':'final',before.toFixed(2),'->',after.toFixed(2),'microseconds/call;', (before/after).toFixed(2)+'x')
}
assert.ok(sink)
