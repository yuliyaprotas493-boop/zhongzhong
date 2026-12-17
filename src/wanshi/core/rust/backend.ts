/** One host-owned compute backend, with A05 retained only as an explicit
 * offline comparison/reference when no app bootstrap has occurred. */
export interface ReceiptFit { content: string; cost: number; full: boolean }
export interface StreamLexState { mode: number; tokenLength: number; scanned: number }
export interface StreamLexBatch { state: StreamLexState; invalid: boolean; events: Uint32Array }
export interface EgiCompute {
  sceneBatch?(code:Float64Array,slots:number,width:number,outputStart:number,rows:Float64Array):Float64Array|undefined;
  scanStream(text: string, state: StreamLexState): StreamLexBatch;
  measure(text: string): { bytes: number; ascii: number };
  fit(content: string, remaining: number, omitted: string, stub: number): ReceiptFit;
}
let backend: EgiCompute | undefined;
export function activeEgiCompute(): EgiCompute | undefined { return backend; }
export function installEgiCompute(value: EgiCompute): void {
  if (backend) throw new Error('EGI Rust compute backend already installed');
  backend = Object.freeze(value);
}

interface RustExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  egi_abi_version(): number;

  egi_alloc(len: number): number;
  egi_free(ptr: number, len: number): void;
  egi_measure(ptr: number, len: number): bigint;
  egi_alloc_words(len: number): number;
  egi_free_words(ptr: number, len: number): void;
  egi_scan_stream(ptr: number, len: number, mode: number, tokenLength: number, scanned: number, out: number, cap: number): number;
  egi_fit_receipt(ptr: number, len: number, original: number, remaining: number, stub: number): bigint;
}
const ERR = 0xffffffffffffffffn;
const unpack = (value: bigint) => {
  const u = BigInt.asUintN(64, value);
  if (u === ERR) throw new Error('EGI Rust computation rejected');
  return [Number(u >> 32n), Number(u & 0xffffffffn)] as const;
};
const CHUNK = 32768;
export async function createRustCompute(bytes: Uint8Array<ArrayBuffer>): Promise<EgiCompute> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports as RustExports;
  if (!(e.memory instanceof WebAssembly.Memory) || e.egi_abi_version() !== 2 ||
      !['egi_alloc','egi_free','egi_measure','egi_fit_receipt','egi_alloc_words','egi_free_words','egi_scan_stream'].every(k => typeof e[k] === 'function')) throw new Error('EGI Rust ABI mismatch');
  // A synchronous, call-local workspace. Reuse one input allocation for all
  // measurement chunks; never retain a view across memory.grow or a call.
  function withBuffer<T>(capacity: number, run: (p: number) => T): T {
    if (!capacity) return run(0);
    const p = e.egi_alloc(capacity) >>> 0;
    if (!p) throw new Error('EGI Rust allocation failed');
    try { return run(p); } finally { e.egi_free(p, capacity); }
  }
  function copyInput(p: number, text: string, start: number, len: number): void {
    if (!len) return;
    const view = new Uint16Array(e.memory.buffer, p, len);
    for (let i = 0; i < len; i++) view[i] = text.charCodeAt(start+i);
  }
  function withInput<T>(text: string, start: number, len: number, run: (p: number) => T): T {
    return withBuffer(len,p=>{copyInput(p,text,start,len);return run(p)});
  }
  const scene = instance.exports as unknown as {
    egi_scene_batch_version?:()=>number; egi_scene_alloc?:(len:number)=>number;
    egi_scene_free?:(ptr:number,len:number)=>void;
    egi_scene_batch?:(ptr:number,len:number,codeLen:number,slots:number,width:number,outputStart:number,rowCount:number)=>number;
  };
  const sceneReady=scene.egi_scene_batch_version?.()===1&&typeof scene.egi_scene_alloc==='function'&&typeof scene.egi_scene_free==='function'&&typeof scene.egi_scene_batch==='function';
  return {
    ...(sceneReady?{sceneBatch(code:Float64Array,slots:number,width:number,outputStart:number,rows:Float64Array){
      if(![slots,width,outputStart].every(Number.isSafeInteger)||width<1||width>outputStart||outputStart>=slots||slots>128||!code.length||code.length%2||code.length>16384||!rows.length||rows.length%width||rows.length/width>513) return undefined;
      const count=rows.length/width, outLen=count*(slots-outputStart), len=code.length+rows.length+outLen;
      const ptr=scene.egi_scene_alloc!(len)>>>0;if(!ptr)throw Error('EGI Scene allocation failed');
      try {
        const view=new Float64Array(e.memory.buffer,ptr,len);view.set(code);view.set(rows,code.length);
        if(scene.egi_scene_batch!(ptr,len,code.length,slots,width,outputStart,count)!==1)return undefined;
        const out=new Float64Array(e.memory.buffer,ptr+8*(code.length+rows.length),outLen).slice();
        return out.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6)?out:undefined;
      } finally {scene.egi_scene_free!(ptr,len);}
    }}:{}),
    scanStream(text, state) {
      if (text.length > CHUNK || ![state.mode,state.tokenLength,state.scanned].every(Number.isSafeInteger) || state.mode < 0 || state.mode > 3 || state.tokenLength < 0 || state.tokenLength > 12003 || state.scanned < 0 || state.scanned > 262144) throw new Error('EGI Rust stream input outside ABI range');
      if (!text.length) return {state:{...state},invalid:false,events:new Uint32Array()};
      // A double event can only close a bare token and then emit a structure
      // event. That leaves IDLE, so two double-event positions cannot be
      // adjacent, even when the incoming state is BARE. Every other code unit
      // emits at most one event. Bound is n + ceil(n/2), including split input.
      const maxEvents=text.length+Math.ceil(text.length/2);
      const cap=4+4*maxEvents;
      // The existing u32 allocator provides four-byte alignment. Separate
      // input and output into disjoint ranges of one call-local allocation.
      // Max 212996 words for 32768 units, below ABI v2's 262148-word limit.
      const inputWords=Math.ceil(text.length/2), totalWords=inputWords+cap;
      const p=e.egi_alloc_words(totalWords)>>>0;
      if (!p) throw new Error('EGI Rust stream allocation failed');
      try {
        const out=p+4*inputWords;
        copyInput(p,text,0,text.length);
        const n=e.egi_scan_stream(p,text.length,state.mode,state.tokenLength,state.scanned,out,cap)>>>0;
        if(n>maxEvents) throw new Error('EGI Rust stream rejected');
        // The call may have grown memory. Obtain a fresh view before reading.
        const words=new Uint32Array(e.memory.buffer,out,4+4*n);
        const [mode,tokenLength,scanned,invalid]=words;
        if(mode>3||tokenLength>12003||scanned<state.scanned||scanned>Math.min(262145,state.scanned+text.length)||invalid>1||((mode===0)!==(tokenLength===0))) throw new Error('EGI Rust stream header invalid');
        let at=0, seen=state.scanned;
        for(let i=4;i<words.length;i+=4){
          const kind=words[i],start=words[i+1],end=words[i+2],count=words[i+3];
          if(kind<1||kind>4||start<at||end<start||end>text.length||count<seen||count>scanned||(kind===3?start!==end:end-start<1||end-start>2)) throw new Error('EGI Rust stream event invalid');
          at=end;seen=count;
        }
        return {state:{mode,tokenLength,scanned},invalid:!!invalid,events:words.slice(4)};
      } finally { e.egi_free_words(p,totalWords); }
    },
    measure(text) {
      return withBuffer(Math.min(CHUNK,text.length),p=>{
        let bytes = 0, ascii = 0;
        for (let start=0; start<text.length;) {
          let end = Math.min(start+CHUNK, text.length);
          // Never divide a valid surrogate pair across chunks.
          if (end < text.length && text.charCodeAt(end-1) >= 0xd800 && text.charCodeAt(end-1) <= 0xdbff && text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff) end--;
          const len=end-start;
          copyInput(p,text,start,len);
          const [b,a] = unpack(e.egi_measure(p,len));
          if (a > len || b < len || b > 3*len) throw new Error('EGI Rust meter result invalid');
          bytes += b; ascii += a; start = end;
        }
        return { bytes, ascii };
      });
    },
    fit(content, remaining, omitted, stub) {
      if (!Number.isSafeInteger(stub) || stub < 2 || stub > 0xfffffffe || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > 0xffffffff-stub-1 || content.length >= 0xfffffffe) throw new Error('EGI Rust budget outside ABI range');
      const len = Math.min(content.length, remaining+stub+1);
      const [biased,end] = withInput(content,0,len,p=>unpack(e.egi_fit_receipt(p,len,content.length,remaining,stub)));
      const cost = biased-stub;
      if (biased < 2 || cost > remaining || (end !== 0xffffffff && cost < 0)) throw new Error('EGI Rust receipt result invalid');
      if (end === 0xffffffff) { if (len !== content.length) throw new Error('EGI Rust incomplete receipt'); return {content,cost,full:true}; }
      if (end !== 0xfffffffe && (end > len || (end !== content.length && content.charCodeAt(end) !== 10))) throw new Error('EGI Rust receipt boundary invalid');
      return { content: end === 0xfffffffe ? omitted : omitted+'\n'+content.slice(0,end), cost, full:false };
    },
  };
}
