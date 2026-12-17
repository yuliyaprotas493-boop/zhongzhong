// Only call with a build-owned static asset URL; never pass model or save data.
// One speculative fetch/compile per URL and page. Readers never await a module.
declare const __BUILD_ID__: string;
const modules = new Map<string, WebAssembly.Module | null>();

export function optionalWasm(url: string): WebAssembly.Module | null {
  return modules.get(url) ?? null;
}

export function warmOptionalWasm(url: string): void {
  if (modules.has(url) || typeof __BUILD_ID__ === 'undefined' || !__BUILD_ID__
      || typeof location === 'undefined' || typeof WebAssembly === 'undefined'
      || typeof WebAssembly?.compile !== 'function' || typeof AbortController === 'undefined') return;
  try {
    const asset = new URL(url);
    if (!['https:', 'http:'].includes(asset.protocol) || asset.origin !== location.origin
        || asset.username || asset.password || !asset.pathname.endsWith('.wasm')) return;
    const ctl = new AbortController();
    modules.set(url, null);
    const timer = setTimeout(() => ctl.abort(), 4000);
    void (async () => {
      try {
        const res = await fetch(asset.href, {
          signal: ctl.signal, mode: 'same-origin', credentials: 'omit', redirect: 'error'
        });
        if (!res.ok || ctl.signal.aborted) return;
        const bytes = await res.arrayBuffer();
        if (!bytes.byteLength || bytes.byteLength > 524288 || ctl.signal.aborted) return;
        const mod = await WebAssembly.compile(bytes);
        if (!ctl.signal.aborted) modules.set(url, mod);
      } catch {
        // Optional accelerator only: the synchronous TypeScript path remains authoritative.
      } finally { clearTimeout(timer); }
    })();
  } catch { /* Unsupported document/host or malformed URL: leave cold. */ }
}
