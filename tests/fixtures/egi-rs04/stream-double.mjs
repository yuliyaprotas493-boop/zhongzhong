// Test-only ABI double. Runs the actual production host adapter, validates
// allocation ownership/ranges, and simulates a moving memory buffer.
import assert from 'node:assert/strict';
import { lex } from './lex-oracle.mjs';
export function makeStreamDouble(){
  const memory=new WebAssembly.Memory({initial:1});
  const live=new Map(), stats={allocs:0,frees:0,calls:0,maxLiveBytes:0,totalAllocatedBytes:0};
  let cursor=8,liveBytes=0;
  const options={trap:false,corrupt:null,grow:false};
  function alloc(n,w){
    assert.ok(Number.isInteger(n)&&n>0);if(w===4)assert.ok(n<=262148);
    const p=(cursor+3)&~3;cursor=p+n*w;
    if(cursor>memory.buffer.byteLength)memory.grow(Math.ceil((cursor-memory.buffer.byteLength)/65536));
    live.set(p,{n,w});stats.allocs++;stats.totalAllocatedBytes+=n*w;liveBytes+=n*w;stats.maxLiveBytes=Math.max(stats.maxLiveBytes,liveBytes);
    return p;
  }
  function free(p,n,w){assert.deepEqual(live.get(p),{n,w});live.delete(p);stats.frees++;liveBytes-=n*w;if(!live.size)cursor=8;}
  function contains(p,bytes){return [...live].some(([start,{n,w}])=>p>=start&&p+bytes<=start+n*w);}
  const e={memory,egi_abi_version:()=>2,egi_alloc:n=>alloc(n,2),egi_free:(p,n)=>free(p,n,2),egi_alloc_words:n=>alloc(n,4),egi_free_words:(p,n)=>free(p,n,4),egi_measure(){throw Error('not used')},egi_fit_receipt(){throw Error('not used')},
    egi_scan_stream(p,n,mode,tokenLength,scanned,out,cap){
      stats.calls++;assert.equal(out%4,0);assert.equal(p%2,0);assert.ok(contains(p,n*2)&&contains(out,cap*4));assert.ok(p+n*2<=out||out+cap*4<=p,'ABI ranges overlap');
      if(options.trap)throw Error('synthetic scan trap');
      const text=String.fromCharCode(...new Uint16Array(memory.buffer,p,n));const r=lex(text,{mode,tokenLength,scanned});
      assert.ok(4+r.events.length<=cap,'insufficient event capacity');
      if(options.grow){memory.grow(1);options.grow=false;}
      const v=new Uint32Array(memory.buffer,out,cap);
      v.set([r.state.mode,r.state.tokenLength,r.state.scanned,Number(r.invalid)]);v.set(r.events,4);
      if(options.corrupt==='count')return 0xffffffff;
      if(options.corrupt==='header')v[0]=9;
      if(options.corrupt==='event')v[4]=9;
      return r.events.length/4;
    }};
  return {live,stats,options,async create(factory){const original=WebAssembly.instantiate;try{WebAssembly.instantiate=async()=>({instance:{exports:e}});return await factory(new Uint8Array());}finally{WebAssembly.instantiate=original;}}};
}
