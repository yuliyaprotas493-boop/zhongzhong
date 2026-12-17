import { createRustCompute, installEgiCompute } from './backend';
import { EGI_WASM_BASE64 } from './generated';
let ready: Promise<void> | undefined;
/** Mandatory before mounting the application. No silent JS fallback. The
 * binary is embedded at build time for both hosted and standalone HTML. */
export function prepareEgiRust(): Promise<void> {
  return ready ??= (async () => {
    const binary = atob(EGI_WASM_BASE64);
    const bytes = Uint8Array.from(binary, c=>c.charCodeAt(0));
    const backend = await createRustCompute(bytes);
    // Small known-answer probes detect incompatible/corrupt modules at boot.
    const m = backend.measure('a中😀\ud800');
    if (m.bytes !== 11 || m.ascii !== 1) throw new Error('EGI Rust meter self-test failed');
    const f = backend.fit('a\nbbbbbbbbb',3,'x',3);
    if (f.content !== 'x\na' || f.cost !== 3 || f.full) throw new Error('EGI Rust receipt self-test failed');
    const l = backend.scanStream('{"x":true}',{mode:0,tokenLength:0,scanned:0});
    if (l.invalid || l.state.mode!==0 || l.state.scanned!==10 || l.events.length!==28) throw new Error('EGI Rust stream self-test failed');
    installEgiCompute(backend);
  })();
}
