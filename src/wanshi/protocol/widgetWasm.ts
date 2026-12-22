// Rust -> WebAssembly 自由交互组件流式处理内核桥接（带无依赖 TS 兜底）
// 编译产物：public/wasm/wanshi_widget_core.wasm（源码：rust-widget-core/src/lib.rs）

interface WidgetWasmExports {
  memory: WebAssembly.Memory;
  wasm_alloc(len: number): number;
  wasm_dealloc(ptr: number, len: number): void;
  wasm_out_ptr(): number;
  wasm_out_len(): number;
  prepare_widget_html(ptr: number, len: number, streaming: number): number;
}

let wasmExports: WidgetWasmExports | null = null;
let loadPromise: Promise<void> | null = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function initWidgetWasm(): Promise<void> {
  if (wasmExports) return Promise.resolve();
  if (loadPromise) return loadPromise;
  if (typeof window === 'undefined' || typeof WebAssembly === 'undefined') {
    return Promise.resolve();
  }
  loadPromise = (async () => {
    try {
      const url = new URL('./wasm/wanshi_widget_core.wasm', window.location.href).href;
      const resp = await fetch(url);
      if (!resp.ok) return;
      const bytes = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasmExports = instance.exports as unknown as WidgetWasmExports;
    } catch {
      // 静默回落到等价 TS 实现，保证离线/测试环境可用
    }
  })();
  return loadPromise;
}

function fallbackPrepare(raw: string, streaming: boolean): { html: string; hash: number } {
  let out = raw;
  if (streaming) {
    out = out.replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, '');
    const lastLt = out.lastIndexOf('<');
    if (lastLt >= 0 && out.indexOf('>', lastLt) === -1) {
      out = out.slice(0, lastLt);
    }
    const openStyle = out.toLowerCase().lastIndexOf('<style');
    const closeStyle = out.toLowerCase().lastIndexOf('</style>');
    if (openStyle >= 0 && openStyle > closeStyle) {
      out += '</style>';
    }
  }
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < out.length; i++) {
    hash ^= out.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return { html: out, hash };
}

export function prepareWidgetHtml(raw: string, streaming: boolean): { html: string; hash: number; viaWasm: boolean } {
  const exp = wasmExports;
  if (!exp) {
    const fb = fallbackPrepare(raw, streaming);
    return { ...fb, viaWasm: false };
  }
  const bytes = encoder.encode(raw);
  const ptr = bytes.length ? exp.wasm_alloc(bytes.length) : 0;
  try {
    if (bytes.length && ptr) {
      new Uint8Array(exp.memory.buffer, ptr, bytes.length).set(bytes);
    }
    const hash = exp.prepare_widget_html(ptr, bytes.length, streaming ? 1 : 0) >>> 0;
    const outPtr = exp.wasm_out_ptr();
    const outLen = exp.wasm_out_len();
    const outBytes = outLen ? new Uint8Array(exp.memory.buffer, outPtr, outLen) : new Uint8Array(0);
    const html = decoder.decode(outBytes);
    return { html, hash, viaWasm: true };
  } finally {
    if (bytes.length && ptr) exp.wasm_dealloc(ptr, bytes.length);
  }
}
