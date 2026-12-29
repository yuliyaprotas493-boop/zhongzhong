// Same preview contract in Rust and TypeScript. The sandbox, not this preview
// formatter, is responsible for script isolation.
interface WidgetWasmExports {
  memory: WebAssembly.Memory;
  wasm_alloc(capacity: number): number;
  wasm_dealloc(ptr: number, capacity: number): void;
  wasm_out_ptr(): number;
  wasm_out_len(): number;
  prepare_widget_html(ptr: number, len: number, streaming: number): number;
}
let wasmExports: WidgetWasmExports | null = null;
let loadPromise: Promise<void> | null = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM:true });

export function initWidgetWasm(): Promise<void> {
  if (loadPromise) return loadPromise;
  if (typeof window === 'undefined' || typeof WebAssembly === 'undefined') return Promise.resolve();
  loadPromise = (async () => {
    try {
      const url = new URL('./wasm/wanshi_widget_core.wasm', window.location.href);
      const resp = await fetch(url);
      if (!resp.ok) return;
      const { instance } = typeof WebAssembly.instantiateStreaming === 'function' && /^application\/wasm\b/i.test(resp.headers.get('content-type') || '')
        ? await WebAssembly.instantiateStreaming(resp, {})
        : await WebAssembly.instantiate(await resp.arrayBuffer(), {});
      wasmExports = instance.exports as unknown as WidgetWasmExports;
    } catch { /* Offline, unsupported browser or blocked WASM: use the local path. */ }
  })();
  return loadPromise;
}

function fallbackPrepare(raw: string, streaming: boolean) {
  let html = raw;
  if (streaming) {
    html = raw.replace(/<script(?=[\t\n\f\r />]|$)[\s\S]*?(?:<\/script(?=[\t\n\f\r />])[^<>]*>|$)/gi, '');
    const lastLt = html.lastIndexOf('<');
    if (lastLt >= 0 && html.indexOf('>', lastLt) === -1) html = html.slice(0, lastLt);
    let open = false;
    for (const m of html.matchAll(/<(\/?)style(?=[\t\n\f\r />])[^<>]*>/gi)) open = !m[1];
    if (open) html += '</style>';
  }
  // Same byte domain as the WASM fingerprint, even for Chinese and emoji.
  let hash = 2166136261;
  for (const b of encoder.encode(html)) hash = Math.imul(hash ^ b, 16777619) >>> 0;
  return { html, hash, viaWasm: false };
}

export function prepareWidgetHtml(raw: string, streaming: boolean): { html: string; hash: number; viaWasm: boolean } {
  const exp = wasmExports;
  if (!exp || !raw || !encoder.encodeInto) return fallbackPrepare(raw, streaming);
  // A UTF-16 code unit needs <= 3 UTF-8 bytes. Encoding straight into a lease
  // avoids an intermediate array. Nothing asynchronous may happen in a lease.
  const capacity = raw.length * 3;
  let ptr = 0;
  try {
    ptr = exp.wasm_alloc(capacity);
    if (!ptr) return fallbackPrepare(raw, streaming);
    const bytes = new Uint8Array(exp.memory.buffer, ptr, capacity);
    const { written } = encoder.encodeInto(raw, bytes);
    const hash = exp.prepare_widget_html(ptr, written, streaming ? 1 : 0) >>> 0;
    const html = streaming
      ? decoder.decode(new Uint8Array(exp.memory.buffer, exp.wasm_out_ptr(), exp.wasm_out_len()))
      : raw;
    return { html, hash, viaWasm: true };
  } catch {
    wasmExports = null;
    return fallbackPrepare(raw, streaming);
  } finally {
    if (ptr) exp.wasm_dealloc(ptr, capacity);
  }
}
