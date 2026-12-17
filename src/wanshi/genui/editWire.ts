// An edit is wire input, not a state transition. Only the host may supply the
// exact body of an adjacent, validated panel, and the result still goes through
// the ordinary normalizer, host ownership, validation, render and save gates.
import { scanFences } from './fenceAlias';
import { component } from './fieldPolicy';
import { validField } from './fieldValidation';
import { prepareCells } from './binding/dataCells';
import { isPlainRecord as record } from './objects';
import { COMPOSITION_LIMITS, REQUIRED_PROPS } from './schema/composition';
import { validComponentId } from './state';
import { boundedWireTree, MAX_WIRE_FENCE_CHARS } from './wireBudget';

type Dict = Record<string, unknown>;
type Node = Dict & { type: string; id?: string; children?: Node[] };
type Previous = (rootId: string) => string | undefined;
type Target = { node: Node; parent?: Node; guarded: boolean };
type Edit = { kind: 'replace' | 'remove' | 'after' | 'append'; id: string; node?: Node };
const operations = ['replace', 'remove', 'after', 'append'] as const;
const nodeKeys = ['type','id','props','bind','children','state','when','derived','repeat'];
const sourceKeys = ['schema','version','root','state','derived','continueFrom','revisionOf'];
const MAX_EDITS = 16, MAX_NEW_NODES = 96;
const TICKS = '\x60\x60\x60';
const only = (value: Dict, keys: readonly string[]) => Object.keys(value).every(k => keys.includes(k));

function strictObject(body: string): Dict | undefined {
 if (typeof body !== 'string' || body.length > MAX_WIRE_FENCE_CHARS) return;
 let value: unknown;
 try { value = JSON.parse(body); } catch { return; }
 if (!record(value) || !boundedWireTree(value)) return;
 // JSON.parse validates token syntax; this pass only rejects repeated object
 // members (including escaped spelling) and numbers JSON.stringify would alter.
 const keys: (Set<string> | null)[] = [];
 for (const token of body.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
  const text = token[0], first = text[0];
  if (first === '{') keys.push(new Set());
  else if (first === '[') keys.push(null);
  else if (first === '}' || first === ']') keys.pop();
  else if (first !== '"') { if (!Number.isFinite(Number(text)) || Object.is(Number(text),-0)) return; }
  else {
   let next = token.index! + text.length;
   while (/[ \t\r\n]/.test(body[next] ?? '')) next++;
   if (body[next] !== ':') continue;
   const key: string = JSON.parse(text), scope = keys.at(-1);
   if (!scope || scope.has(key)) return;
   scope.add(key);
  }
 }
 return value;
}

function readTree(value: unknown, newTree = false): { root: Node; ids: Map<string, Target>; count: number } | undefined {
 const ids = new Map<string, Target>();
 let count = 0;
 function walk(raw: unknown, parent: Node | undefined, depth: number, guarded: boolean): raw is Node {
  if (++count > (newTree ? MAX_NEW_NODES : COMPOSITION_LIMITS.maxNodes) ||
      depth > COMPOSITION_LIMITS.maxDepth || !record(raw) || !only(raw,nodeKeys) || typeof raw.type !== 'string') return false;
  const entry = component(raw.type), node = raw as Node;
  if (!entry || (raw.id !== undefined && !validComponentId(raw.id)) || (newTree && raw.id === undefined)) return false;
  if (raw.props !== undefined && !record(raw.props) || raw.bind !== undefined && !record(raw.bind) ||
      raw.state !== undefined && (!record(raw.state) || newTree)) return false;
  if (raw.children !== undefined && (!entry.children || !Array.isArray(raw.children))) return false;
  guarded ||= raw.when !== undefined || raw.repeat !== undefined;
  if (newTree) {
   // Only known fields can enter a transactional edit. Their values and any
   // runtime/data/intent authority still belong to the standard host checks.
   const props = record(node.props) ? node.props : {}, bind = record(node.bind) ? node.bind : {};
   const fields: Readonly<Record<string,unknown>> = entry.props;
   const cells = prepareCells(entry.type,props);
   if (raw.repeat !== undefined || cells === null ||
       Object.entries(props).some(([k,v]) => !Object.hasOwn(fields,k) || !validField(fields[k],v,record,k === cells?.field)) ||
       Object.entries(bind).some(([k, b]) => !Object.hasOwn(entry.props,k) || k === 'action' ||
          Object.hasOwn(props,k) || !record(b) || Object.keys(b).length !== 1 || !only(b,['state','expression','data'])) ||
       REQUIRED_PROPS[entry.type].some(k => !Object.hasOwn(props,k) && !Object.hasOwn(bind,k))) return false;
  }
  if (node.id !== undefined) {
   if (ids.has(node.id)) return false;
   ids.set(node.id,{ node, parent, guarded });
  }
  return node.children?.every(child => walk(child,node,depth+1,guarded)) ?? true;
 }
 return walk(value,undefined,1,false) ? { root:value,ids,count } : undefined;
}

function editDocument(input: Dict): { id: string; edits: Edit[] } | undefined {
 if (!only(input,['schema','version','continueFrom','edits']) ||
     input.schema !== 'wanshi-composition' || input.version !== 1 || !validComponentId(input.continueFrom) ||
     !Array.isArray(input.edits) || !input.edits.length || input.edits.length > MAX_EDITS) return;
 const edits: Edit[] = [];
 const targets = new Set<string>(), inserted = new Set<string>();
 let nodes = 0;
 for (const item of input.edits) {
  if (!record(item)) return;
  const kind = operations.find(k => Object.hasOwn(item,k));
  if (!kind || !only(item,kind === 'remove' ? [kind] : [kind,'node'])) return;
  const id = item[kind];
  if (!validComponentId(id) || targets.has(id)) return;
  targets.add(id);
  if (kind === 'remove') { edits.push({kind,id}); continue; }
  const tree = readTree(item.node,true);
  if (!tree || (nodes += tree.count) > MAX_NEW_NODES ||
      (kind === 'replace' ? tree.root.id !== id : tree.root.id === id)) return;
  for (const key of tree.ids.keys()) {
   if (inserted.has(key)) return;
   inserted.add(key);
  }
  edits.push({kind,id,node:tree.root});
 }
 return { id:input.continueFrom, edits };
}

export function expandPanelEdit(body: string, previous: Previous): string | undefined {
 try {
  const input = strictObject(body);
  const edit = input && editDocument(input);
  if (!edit) return;
  const raw = previous(edit.id);
  const base = typeof raw === 'string' ? strictObject(raw) : undefined;
  if (!base || !only(base,sourceKeys) || base.schema !== 'wanshi-composition' || base.version !== 1 ||
      (base.state !== undefined && !record(base.state))) return;
  const tree = readTree(base.root);
  if (!tree || tree.root.id !== edit.id || tree.ids.get(edit.id)?.guarded) return;
  const touched = new Set<string>(), removed = new Set<Node>();
  const compatible = (n: Node, keepId?: string): boolean =>
   (n.id === keepId || !tree.ids.has(n.id!)) && (n.children?.every(child => compatible(child)) ?? true);
  function retire(n: Node, root: boolean): boolean {
   // Cannot implicitly replace or remove another intended edit, a guarded
   // subtree, or a room that holds the player's existing data.
   if ((!root && n.id !== undefined && touched.has(n.id)) ||
       n.when !== undefined || n.repeat !== undefined || (!root && n.state !== undefined)) return false;
   removed.add(n);
   return n.children?.every(child => retire(child,false)) ?? true;
  }
  for (const op of edit.edits) {
   const item = tree.ids.get(op.id);
   if (!item || item.guarded || removed.has(item.node)) return;
   const { node, parent } = item, candidate = op.node;
   if (candidate && !compatible(candidate,op.kind === 'replace' ? op.id : undefined)) return;
   if (op.kind === 'append') {
    if (!component(node.type)?.children) return;
    (node.children ??= []).push(candidate!);
   } else {
    if (!parent?.children) return; // replace/remove/after never target the root
    const i = parent.children.indexOf(node);
    if (i < 0) return;
    if (op.kind === 'after') parent.children.splice(i+1,0,candidate!);
    else {
     if ((op.kind === 'remove' && node.state !== undefined) ||
         (op.kind === 'replace' && node.type !== candidate!.type) || !retire(node,true)) return;
     if (candidate) {
      if (node.state !== undefined) candidate.state = node.state;
      parent.children[i] = candidate;
     } else parent.children.splice(i,1);
    }
   }
   touched.add(op.id);
  }
  if (!readTree(tree.root) || !boundedWireTree(base)) return;
  const expanded = JSON.stringify({ ...base, continueFrom:edit.id, revisionOf:edit.id });
  return expanded.length <= MAX_WIRE_FENCE_CHARS ? expanded : undefined;
 } catch { return; }
}

// A quote/code example must stay inert in both incremental and final paths.
// The scanner supplies actual fences; this constant-memory companion prevents
// executable candidates inside wider Markdown fences it does not recognize.
export function panelEditFraming() {
 let fence: { char: string; count: number; canonical: boolean } | undefined;
 return (line:string): 'open' | 'literal' | 'pass' => {
  const block = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
  if (fence) {
   const visible = fence.canonical;
   if (block && block[1]![0] === fence.char && block[1]!.length >= fence.count && !block[2]!.trim()) fence = undefined;
   return visible ? 'pass' : 'literal';
  }
  if (!block) return 'pass';
  const canonical = line.trimEnd() === TICKS+'wanshi-ui';
  fence = { char:block[1]![0]!, count:block[1]!.length, canonical };
  return canonical ? 'open' : 'literal';
 };
}

const hasEditHints = (body:string) => body.includes('"edits"') && body.includes('"continueFrom"');
type PanelEditCandidate = {id?:string};
export function panelEditCandidate(body:string): PanelEditCandidate | undefined {
 if (!hasEditHints(body)) return;
 try {
  const item: unknown = JSON.parse(body);
  if (record(item) && Object.hasOwn(item,'edits') && Object.hasOwn(item,'continueFrom')) {
   return validComponentId(item.continueFrom) ? {id:item.continueFrom} : {};
  }
 } catch { return {}; }
}

/** Same admission before preview and save: only the first explicit edit per
 * public root. A broken fence with no trustworthy root cannot open a retry.
 * Eight matches the bounded previous-panel catalog the host can supply. */
export function panelEditAttempts() {
 const taken = new Set<string>();
 let unresolved = false;
 return (candidate:PanelEditCandidate):boolean => {
  if (unresolved || taken.size >= 8) return false;
  const id = candidate.id;
  if (id === undefined) { unresolved = true; return false; }
  if (taken.has(id)) return false;
  taken.add(id);
  return true;
 };
}
export const panelEditClose = (line:string) => line.trimEnd() === TICKS;

// Legacy/repair accepts more spellings for reading. Interactive comparison
// needs an original, closed, unambiguous envelope. Check its original bytes
// once and only if the rendered subtree actually requests the interaction.
export function originalPanelGrant(raw: string): () => boolean {
 let checked: boolean | undefined;
 return () => {
  if (checked !== undefined) return checked;
  const end = raw.trimEnd(), head = end.indexOf('\n'), tail = end.lastIndexOf('\n');
  if (head < 0 || tail <= head || end.slice(0,head).trimEnd() !== TICKS+'wanshi-ui' ||
      !panelEditClose(end.slice(tail+1))) return checked = false;
  const original = strictObject(end.slice(head+1,tail).trim());
  return checked = original?.schema === 'wanshi-composition' && original.version === 1;
 };
}

function framedPanels(raw:string) {
 const chunks:string[] = raw.match(/[^\n]*\n|[^\n]+$/g) ?? [];
 const lines = chunks.map(line => line.replace(/\r?\n$/,''));
 const starts = new Set<number>(), frame = panelEditFraming();
 const masked = lines.map((line,i) => {
  const role = frame(line);
  if (role === 'open') starts.add(i);
  return role === 'literal' ? '' : line;
 });
 return {chunks, lines, starts, spans:scanFences(masked)};
}

/** A complete, exact edit left verbatim in a saved assistant reply was not
 * materialized by the live host. An ordinary fence, a quoted example or a
 * stopped fragment is not evidence of a failed update. Presentation only. */
export function hasUnappliedPanelEdit(raw: string): boolean {
 if (raw.length > 4 * MAX_WIRE_FENCE_CHARS || !hasEditHints(raw)) return false;
 const {lines, starts, spans} = framedPanels(raw);
 for (const span of spans) {
  if (!starts.has(span.start) || span.tag !== 'wanshi-ui' || !span.closed ||
      !panelEditClose(lines[span.end-1] ?? '') || !hasEditHints(span.body)) continue;
  const doc = strictObject(span.body);
  if (doc?.schema === 'wanshi-composition' && doc.version === 1 && !Object.hasOwn(doc,'root') &&
      validComponentId(doc.continueFrom) && Array.isArray(doc.edits) && doc.edits.length) return true;
 }
 return false;
}

/** A stopped edit is not an assistant declaration. Retain ordinary prose
 * and any separate complete surface without replaying an abandoned command. */
export function withoutIncompleteEdits(raw:string):string {
 if (!raw.includes('"edits"') && !raw.includes('"continueFrom"')) return raw;
 const {chunks, starts, spans} = framedPanels(raw);
 let changed = false;
 for (const span of spans) {
  if (!starts.has(span.start) || span.tag !== 'wanshi-ui') continue;
  if (!panelEditCandidate(span.body) && (span.closed || !/"(?:edits|continueFrom)"/.test(span.body))) continue;
  chunks.fill('',span.start,span.end);
  changed = true;
 }
 return changed ? chunks.join('') : raw;
}

/** Framing is stricter than ordinary rendering: no repaired/unclosed/aliased
 * edit and no execution of quoted code examples. Keep every surrounding byte. */
export function expandPanelEdits(raw: string, previous: Previous): string {
 if (raw.length > 4 * MAX_WIRE_FENCE_CHARS || !hasEditHints(raw)) return raw;
 const {chunks, lines, starts, spans} = framedPanels(raw);
 const take = panelEditAttempts(), out:string[] = [];
 let cursor = 0;
 for (const span of spans) {
  if (!starts.has(span.start) || span.tag !== 'wanshi-ui') continue;
  const edit = panelEditCandidate(span.body);
  if (!edit) continue;
  if (!span.closed || !panelEditClose(lines[span.end-1] ?? '')) break;
  if (!take(edit)) continue;
  const value = expandPanelEdit(span.body,previous);
  if (!value) continue;
  const eol = chunks[span.end-2]?.endsWith('\r\n') ? '\r\n' : '\n';
  out.push(chunks.slice(cursor,span.start+1).join(''),value,eol);
  cursor = span.end-1;
 }
 return out.length ? out.join('') + chunks.slice(cursor).join('') : raw;
}

