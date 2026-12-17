// R22 integration boundary. Not a second world-state authority. No sync fallback.
import { Host } from './host.mjs';
import { WorkerBridge } from './worker-client.mjs';
const MAX_ACTIVE = 4;
let active = 0;
export function activeIsolatedSessions() { return active; }
/** Mount one ephemeral, generation-local SGR session in a host-owned element.
 * The caller supplies the source as a function receiving the abort signal; no
 * model-supplied URL, state fields, grants, raw DOM, or persistence is accepted.
 * This API does NOT accept the existing wanshi-composition JSON envelope.
 */
export async function openIsolatedSgr(container, { signal, epoch=1n, onError=()=>{} } = {}) {
  if (!container?.ownerDocument || typeof container.append !== 'function' || !container.isConnected) throw Error('connected mount required');
  if (signal?.aborted) throw Error('cancelled');
  if (active >= MAX_ACTIVE) throw Error('SGR session capacity');
  if (typeof Worker !== 'function') throw Error('SGR Worker unavailable');
  active++;
  const controller = new AbortController();
  const doc = container.ownerDocument;
  let scope, worker, bridge, host, closed=false, used=false;
  const close = () => {
    if (closed) return;
    closed=true; active--; controller.abort(); signal?.removeEventListener('abort', close);
    if (host) { host.failed=true; host.admissionGuard=()=>false; }
    try { if (bridge) bridge.dispose(); else worker?.terminate(); } catch {}
    scope?.remove();
  };
  signal?.addEventListener('abort',close,{once:true});
  try {
    if (signal?.aborted) throw Error('cancelled');
    scope=doc.createElement('section'); scope.dataset.sgrScope='';
    const output=doc.createElement('div'), note=doc.createElement('div');
    note.dataset.sgrNote=''; note.setAttribute('aria-live','polite');
    scope.append(output,note);
    worker=new Worker(new URL('./worker-server.mjs', import.meta.url),{type:'module'});
    bridge=await WorkerBridge.open(worker,epoch,new Uint32Array(),new Uint8Array(),{signal:controller.signal});
    if(closed || signal?.aborted || !container.isConnected) throw Error('mount cancelled');
    host=new Host(bridge,output,epoch);
    host.admissionGuard=()=>!closed&&scope.isConnected;
    host.onError=e=>{ close(); try { onError(e); } catch {} };
    container.append(scope);
    return Object.freeze({
      async run(sourceFactory) {
        if(closed || used || typeof sourceFactory!=='function') throw Error('session unavailable');
        used=true;
        try { return await host.runModel(sourceFactory(controller.signal),{signal:controller.signal}); }
        catch(e) { close(); throw e; }
      },
      close,
    });
  } catch(e) { close(); throw e; }
}
