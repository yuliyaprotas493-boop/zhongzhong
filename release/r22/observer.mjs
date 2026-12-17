// R22 opt-in, same-origin sidecar only. Never an authority or renderer.
import { WorkerBridge } from './worker-client.mjs';

let epoch = 0n;
let active = 0;
export const activeAudits = () => active;
const hasOnly = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => keys.includes(k));

// Accept only the ordered shape of finalized, static nodes. No raw envelope,
// props, label, text, identity, bindings, read set, grants, local or model state
// can enter the Worker. This is not evidence of EGI/K3 protocol equivalence.
function shape(parts) {
  if (!Array.isArray(parts) || parts.length !== 1) return;
  const p = parts[0], spec = p?.spec;
  if (p?.kind !== 'composition' || (p.partial && p.partial.committed !== true) ||
      !hasOnly(spec, ['schema','version','root','state']) ||
      spec.schema !== 'wanshi-composition' || spec.version !== 1 ||
      (spec.state !== undefined && !hasOnly(spec.state, []))) return;
  const records = [];
  let nodes = 0;
  function visit(n, parent, depth) {
    if (depth > 10 || nodes >= 120 || !hasOnly(n, ['type','props','children'])) return false;
    const kind = n.type, layout = kind === 'Column' || kind === 'Row';
    if (!layout && !['Text','Title','Caption','Quote','Emphasis','Label'].includes(kind)) return false;
    if (layout ? n.props !== undefined && !hasOnly(n.props, []) :
        !hasOnly(n.props, ['text']) || typeof n.props.text !== 'string') return false;
    if (n.children !== undefined && (!Array.isArray(n.children) ||
        (!layout && n.children.length) || n.children.length > 120 - nodes - 1)) return false;
    const id = ++nodes;
    records.push({ op:'mount', seq:String(records.length), id, parent, kind });
    for (const c of n.children || []) if (!visit(c, id, depth + 1)) return false;
    records.push({ op:'close', seq:String(records.length), id });
    return true;
  }
  return visit(spec.root, 0, 1) ? records : undefined;
}

async function observe(records, signal) {
  if (active >= 4) return 'capacity';
  if (typeof Worker !== 'function' || !/^https?:$/.test(location.protocol)) return 'unavailable';
  const url = new URL('./worker-server.mjs', import.meta.url);
  if (url.origin !== location.origin) return 'unavailable';
  const id = ++epoch;
  let bridge, timer, expired = false, closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    active--;
    try { bridge?.dispose(); } catch {}
  };
  active++;
  try {
    const worker = new Worker(url, { type:'module' });
    // During open the bridge owns its timeout/abort; a raw terminate alone
    // would leave an unresolved init call until its deadline.
    bridge = await WorkerBridge.open(worker, id, new Uint32Array(), new Uint8Array(),
      { signal, initTimeoutMs: 1500, timeoutMs: 750 });
    signal.addEventListener('abort', close, {once:true});
    if (signal.aborted) return 'cancelled';
    timer = setTimeout(() => { expired = true; close(); }, 1500);
    const g = await bridge.begin(new Uint32Array(), new Uint32Array());
    // At most 240 small records; every item has constant-size fields. No
    // retries or prefix replay: any incomplete receipt discards this worker.
    for (let i=0; i<records.length; i+=16) {
      const chunk = records.slice(i, i+16);
      const receipt = JSON.parse(await bridge.model_records(g, chunk.map(r => JSON.stringify(r)).join('\n')));
      if (receipt.ok !== true || receipt.pressure !== false || receipt.accepted !== chunk.length) return 'rejected';
    }
    const result = JSON.parse(await bridge.finish(g, BigInt(records.length)));
    if (result.ok !== true || result.pressure !== false || result.latest?.epoch !== String(id) ||
        result.latest.seq !== String(records.length + 1)) return 'rejected';
    return !closed && !signal.aborted ? 'shape-only' : 'cancelled';
  } catch {
    return signal.aborted ? 'cancelled' : expired ? 'deadline' : 'unavailable';
  } finally { close(); }
}

export function createSgrAudit() {
  let controller, disposed = false;
  function stop() { controller?.abort(); controller = undefined; }
  return Object.freeze({
    stop,
    dispose() { disposed = true; stop(); },
    async observeSaved(parts, validated) {
      stop();
      if (disposed || validated !== true) return 'skipped';
      // Drop all reference to application data before starting the Worker.
      let records;
      try { records = shape(parts); } catch { return 'skipped'; }
      if (!records) return 'skipped';
      controller = new AbortController();
      return observe(records, controller.signal).catch(() => 'unavailable');
    }
  });
}
