import { isPlainRecord as record } from './objects';
import { definitions } from './fieldPolicy';
import { sourcePresentation } from './art-policy/sourcePresentation';

type Mark = 'document' | 'text' | 'quote' | 'table';
const marks = new WeakMap<object, Mark>();
const documents = new WeakSet<object>();
const standaloneDocuments = new WeakSet<object>();
const localDraftDocuments=new WeakSet<object>();
const localDraftMarks=new WeakMap<object, 'draft-document'|'text'|'quote'>();
const passive = new Set(['Container','Column','Row','Grid','Stack','Flow','Sequence','Divider','Spacer']);
const captured = new WeakSet<object>();
const layouts = new Set(['Container', 'Column', 'Row', 'Grid', 'Stack', 'Flow', 'ScrollArea', 'AspectRatio', 'Sequence', 'Card', 'List']);
const textLeaves = new Set(['Title', 'Text', 'Caption', 'Emphasis']);
const guards = ['bind', 'when', 'state', 'derived', 'repeat', 'action', 'hidden', 'visible', 'disabled', 'enabled', 'open'];
const literalCell = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v);

function literalTable(p: Record<string, unknown>): boolean {
  const { columns, rows } = p;
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows)) return false;
  if (!columns.every(c => record(c) && typeof c.key === 'string' && typeof c.label === 'string')) return false;
  return rows.every(row => record(row) && columns.every(c => !Object.hasOwn(row, c.key) || literalCell(row[c.key])));
}

// The pre-settlement and stopped-view exception requires a whole, passive
// fence. A document inside a form must not unlock sibling controls by accident.
function standAlone(envelope: Record<string, unknown>): boolean {
  const state = envelope.state;
  if (Object.keys(envelope).some(k => !['schema','version','state','root'].includes(k)) ||
      (state !== undefined && (!record(state) || Object.keys(state).length))) return false;
  function passiveNode(n: unknown): boolean {
    if (!record(n) || typeof n.type !== 'string' || Object.keys(n).some(k => !['type','id','props','children'].includes(k))) return false;
    const p = n.props === undefined ? {} : n.props;
    const defs = definitions(n.type);
    if (!record(p) || !defs || Object.keys(p).some(k => !Object.hasOwn(defs,k) || guards.includes(k))) return false;
    if (passive.has(n.type)) return n.children === undefined || Array.isArray(n.children) && n.children.every(passiveNode);
    if (n.children !== undefined) return false;
    if (sourcePresentation(p.text).url || p.source !== undefined) return false; // No outbound links in this reading exception.
    if (textLeaves.has(n.type) || n.type === 'Quote') return typeof p.text === 'string';
    return (n.type === 'DataGrid' || n.type === 'Table') && p.explore !== true && p.view !== 'list' && literalTable(p);
  }
  return passiveNode(envelope.root);
}

/** Mark author-written literals BEFORE tolerant normalization can synthesize text
 * from a diagnostic, a field, or a state binding. Only marked nodes that are
 * later validated and mounted can contribute; no wire flags/storage involved. */
export function noteAuthoredArtifacts(envelope: unknown): void {
  if (!record(envelope) || captured.has(envelope)) return;
  captured.add(envelope);
  let hasDocument = false;
  function visit(node: unknown, inside = false): boolean {
    if (!record(node) || typeof node.type !== 'string') return false;
    const p = record(node.props) ? node.props : {};
    if (guards.some(k => Object.hasOwn(node, k) || Object.hasOwn(p, k))) return false;
    if (layouts.has(node.type)) {
      const title = node.type === 'Container' && typeof p.artifactTitle === 'string' && p.artifactTitle.trim();
      let copyable = false;
      if (Array.isArray(node.children))
        for (const child of node.children) if (visit(child, !!title || inside)) copyable = true;
      if (!title) return copyable;
      if (copyable) { marks.set(node, 'document'); hasDocument = true; }
      return false; // A nested work is not part of its parent's clipboard.
    }
    if (!inside) return false;
    let mark: Mark | undefined;
    if (textLeaves.has(node.type) && typeof p.text === 'string' && p.text.trim()) mark = 'text';
    else if (node.type === 'Quote' && typeof p.text === 'string' && p.text.trim()) mark = 'quote';
    else if ((node.type === 'Table' || node.type === 'DataGrid') && literalTable(p)) mark = 'table';
    if (mark) marks.set(node, mark);
    return !!mark;
  }
  visit(envelope.root);
  if (hasDocument) {
    documents.add(envelope);
    if (standAlone(envelope)) standaloneDocuments.add(envelope);
  }
}
/** Mark only original visible text slots in explicitly titled local drafts.
 * Values are never gathered from state, input widgets or raw protocol. This
 * mark alone grants nothing: only the sealed, current local host can use it. */
export function noteLocalDraftArtifacts(envelope:unknown):void{
 if(!record(envelope))return;
 let docFound=false;
 type Part={node:object;mark:'text'|'quote'};
 type Draft={parts:Part[];dynamic:boolean};
 const panes = new Set(['Switcher','Levels','Carousel','Collapse','Disclosure','Popup','Overlay']);
 const walk=(n:unknown,inside?:Draft,conditional=false):void=>{
  if(!record(n)||typeof n.type!=='string')return;
  const p=record(n.props)?n.props:{};
  if (n.repeat!==undefined || typeof p.source==='string') return;
  const guarded=conditional||Object.hasOwn(n,'when');
  const title=n.type==='Container'&&typeof p.artifactTitle==='string'&&p.artifactTitle.trim();
  if (title) {
   const child:Draft={parts:[],dynamic:false};
   if (Array.isArray(n.children))n.children.forEach(c=>walk(c,child,guarded));
   if(child.dynamic&&child.parts.length){
    localDraftMarks.set(n,'draft-document');
    for(const {node,mark} of child.parts)localDraftMarks.set(node,mark);
    docFound=true;
   }
   return;
  }
  const pane=panes.has(n.type);
  if (layouts.has(n.type)||pane) {
   if (Array.isArray(n.children))n.children.forEach(c=>walk(c,inside,guarded||pane));
   return;
  }
  if(!inside||!textLeaves.has(n.type)&&n.type!=='Quote'||p.action!==undefined)return;
  const b=record(n.bind)?n.bind.text:undefined;
  const bound=textLeaves.has(n.type)&&record(b)&&Object.keys(b).length===1&&
    (typeof b.state==='string'||record(b.expression));
  const literal=typeof p.text==='string'&&!!p.text.trim();
  if(!bound&&!literal)return;
  if(bound||guarded)inside.dynamic=true;
  inside.parts.push({node:n,mark:n.type==='Quote'?'quote':'text'});
 };
 walk(envelope.root);
 if(docFound)localDraftDocuments.add(envelope);
}
export const localDraftArtifactMark = (node:object)=>localDraftMarks.get(node);
export const hasLocalDraftArtifacts = (envelope:object)=>localDraftDocuments.has(envelope);
export const authoredArtifactMark = (node: object) => marks.get(node);
export const hasAuthoredArtifacts = (envelope: object) => documents.has(envelope);
export const canReadClosedArtifact = (envelope: unknown) =>
  record(envelope) && standaloneDocuments.has(envelope) && standAlone(envelope);
