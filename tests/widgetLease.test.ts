import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { prepareWidgetHtml } from '../src/wanshi/protocol/widgetWasm'

interface Kernel {
  memory:WebAssembly.Memory
  wasm_alloc:(size:number)=>number
  wasm_dealloc:(ptr:number,capacity:number)=>void
  wasm_out_len:()=>number
  wasm_out_ptr:()=>number
  prepare_widget_html:(ptr:number,n:number,streaming:number)=>number
}

const wasm=new WebAssembly.Module(readFileSync('public/wasm/wanshi_widget_core.wasm'))
const load=()=>new WebAssembly.Instance(wasm).exports as unknown as Kernel
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{ignoreBOM:true})
function compare(core:Kernel,text:string,stream:boolean) {
  const expected=prepareWidgetHtml(text,stream)
  // Node has no window: the TS branch here is an independent oracle.
  assert.equal(expected.viaWasm,false)
  const capacity=text.length*3
  const ptr=core.wasm_alloc(capacity)
  assert.ok(ptr)
  try {
    const {written,read}=enc.encodeInto(text,new Uint8Array(core.memory.buffer,ptr,capacity))
    assert.equal(read,text.length)
    const hash=core.prepare_widget_html(ptr,written,+stream)>>>0
    const actual=dec.decode(new Uint8Array(core.memory.buffer,core.wasm_out_ptr(),core.wasm_out_len()))
    assert.equal(actual,expected.html,'preview at '+JSON.stringify(text.slice(-60)))
    assert.equal(hash,expected.hash,'fingerprint at '+JSON.stringify(text.slice(-60)))
  } finally {
    core.wasm_dealloc(ptr,capacity)
  }
}

test('WASM 与本地分支：每一个合法前缀和完整帧的字节、指纹一致',()=>{
  const core=load()
  const samples=[
    '<style>.字{content:"风🌿"}</style><h2>门禁</h2><script>渲染()</script><p>显示</p>',
    '🕰<SCRIPT TYPE="text/javascript">\n隐藏\n</ScRiPt   >时刻',
    '<scripture>非脚本</scripture><styleguide>样式</styleguide>🦋',
    '《夜班》<script>let p=1</script><style>p{color:red}<p',
    '<script defer>x</script><script>y</script><p>0:03</p>',
    '\uFEFF三十厘米。<style>\n.纸 { opacity: .6; }',
    '<header>原文</header><details><summary>换班</summary>22:00—00:00</details>'
  ]
  for(const input of samples) {
    let prefix=''
    for(const codepoint of input) {
      prefix+=codepoint
      compare(core,prefix,true)
      compare(core,prefix,false)
    }
  }
})

test('单租约不会交叉覆盖或随连续帧增长；拒绝超限和越界长度',()=>{
  const core=load()
  assert.equal(core.wasm_alloc(0),0)
  assert.equal(core.wasm_alloc(8*1024*1024+1),0)
  const lease=core.wasm_alloc(60)
  assert.ok(lease)
  assert.equal(core.wasm_alloc(1),0)
  assert.equal(core.prepare_widget_html(lease,61,1)>>>0,2166136261)
  assert.equal(core.wasm_out_len(),0)
  core.wasm_dealloc(lease,59)
  assert.equal(core.wasm_alloc(60),0)
  core.wasm_dealloc(lease,60)
  const large='灯火🎬<script>不可见</script>'.repeat(9000)+'<style>'
  compare(core,large,true)
  const highWater=core.memory.buffer.byteLength
  for(let i=0;i<12;i++) {
    compare(core,'<p>小窗</p>',true)
    compare(core,large,i%2===0)
  }
  assert.equal(core.memory.buffer.byteLength,highWater)
})
