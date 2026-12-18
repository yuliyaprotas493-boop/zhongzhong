import {prepareStep, stepValue} from '../actions/step';
import { readStoredReceipt, refreshStoredReceipt } from '../isolation/replay';
import { isRoomLocalState, validComponentId, type LocalState } from '../state';
import { childAddr, ROOT_ADDR } from '../state/keys';
import { indexComposition, type CompositionIndex } from '../state/scope';
import { localRowSeed, type LocalRowSeed } from '../state/draftRows';
import { WRITABLE_PROPS } from '../fieldPolicy';
import { rootOverflowFields } from '../normalizeComposition';
import { isPlainRecord } from '../objects';
import type { CompositionNode, CompositionSpec } from '../schema';
import { currentControl, writeInput, type PendingEdits } from './localEdits';
import type { Node } from './validation';

interface Panel { spec: CompositionSpec; state?: LocalState }
type Control = NonNullable<ReturnType<typeof currentControl>>;

/** No persisted extra state. Only the actual adjacent published panel can
 * supply values, and only to the first exact, explicit request in this turn.
 * Old controls, intents, receipts and private room state are never reused. */
export type PreviousPanel = (id: string, previewOnly?: true) => Panel | undefined;
const spill = childAddr(ROOT_ADDR, {}, 0);

// These containers can hide a child without a when expression. A history
// snapshot cannot infer their transient selection or open state.
const transientChildren = new Set(['Carousel','Switcher','Levels','Collapse','Disclosure','Popup','Overlay']);

type Calc = { path:string; node:Node; signature:string; values:Map<string,number|boolean> };
type Field = { id:string; key:string; room:string; path:string; authoredInitial?:string; read:() => Control | undefined };
function editable(panel: Panel, sameWire = false) {
  const controls:Field[] = [], steps = new Map<string,Calc>();
  const outputs = new Map<string, string[]>(), shown = new Map<string,string>();
  const {state, spec} = panel;
  if (!state || !isRoomLocalState(state)) return {controls,steps,shown};
  const index = indexComposition(spec);
  const fields = rootOverflowFields(spec) ?? [];
  const root = spec.root as Node;
  const pending:{id:string; node:Node; path:string; guards:unknown[]}[] = [];
  const publicKey=(node:Node,key:string) => {
    const room = index.visible.get(node)?.get(key);
    return room === ROOT_ADDR || room === spill && fields.includes(key) ? room : undefined;
  };
  const visit = (node: Node, path: string, guards:unknown[] = []) => {
    if (sameWire && transientChildren.has(node.type)) return;
    if (index.steps && (node.when !== undefined || transientChildren.has(node.type))) guards = [...guards,[node.type,node.id,node.when]];
    const binding = WRITABLE_PROPS[node.type] === 'value' && node.bind?.value;
    const id = validComponentId(node.id) ? node.id : sameWire ? path : undefined;
    if (index.steps) {
      if (id && index.steps.has(node)) pending.push({id,node,path,guards});
      const source=node.bind?.value;
      if (node.type==='Metric' && isPlainRecord(source) && typeof source.state==='string') {
        const key=source.state, room=publicKey(node,key);
        if (room && index.steppedKeys?.get(room)?.has(key)) {
          const target=outputs.get(key) ?? [];
          target.push(JSON.stringify([id,node.props?.label,node.props?.unit,node.bind,guards]));
          outputs.set(key,target);
          if (currentControl(root,path,state,index,()=>true)) shown.set(key,room);
        }
      }
    }
    if (!index.draftRows?.member.has(node) && id !== undefined && isPlainRecord(binding) && typeof binding.state === 'string' && binding.state !== '行动') {
      const key = binding.state;
      const owner = index.visible.get(node)?.get(key);
      if (owner === ROOT_ADDR || owner === spill && fields.includes(key)) {
        const initial=index.byAddr.get(owner)?.keys.get(key);
        const text=(node.type==='Input'||node.type==='Textarea') && node.props?.type!=='number';
        const single=node.type==='Radio'||node.type==='Select'||node.type==='Segmented';
        const authoredInitial=(text||single) && typeof initial==='string' && initial ? initial : undefined;
        controls.push({id, key, room:owner, path, authoredInitial, read: () => {
          const control = currentControl(root, path, state, index, () => true);
          return control && !control.context.disabled ? control : undefined;
        }});
      }
    }
    node.children?.forEach((child,i) => visit(child, path+'/'+i, guards));
  };
  visit(root, 'root');
  // Match the actual operation, including all declared inputs, local
  // boundaries and exposed numbers. The same button ID alone isn't evidence.
  for (const {id,node,path,guards} of pending) {
    const plan=prepareStep(node.props?.action);
    if (!plan) continue;
    const involved = new Set(plan.flatMap(({key,formula})=>[key,...formula.dependencies]));
    const initial:unknown[]=[];
    for (const key of involved) {
      const room=publicKey(node,key);
      if (room) initial.push([key,room,index.byAddr.get(room)?.keys.get(key),outputs.get(key)]);
    }
    if (initial.length!==involved.size) continue;
    const values=new Map<string,number|boolean>(), view=state.viewFor(node);
    for (const {key} of plan) {
      const value=view.get(key), origin=view.originOf(key);
      if ((origin==='local'||origin==='draft') && stepValue(value)) values.set(key,value);
    }
    if (values.size!==plan.length) values.clear();
    const signature=JSON.stringify([node.props?.label,node.props?.action,node.bind,guards,initial]);
    steps.set(id,{path,node,signature,values});
  }
  return {controls,steps,shown};
}

// Content, range and options identify the meaning of an input, not its
// position. A moved control can inherit; a repurposed one starts clean.
const signature = ({node,now}: Control) => JSON.stringify([node.type,now.name,now.label,now.placeholder,
  now.type,now.unit,now.min,now.max,now.step,now.maxLength,now.options,now.multiple]);

function rowSignature(root:CompositionNode, index:CompositionIndex): string | undefined {
 const plan=index.draftRows;
 if(!plan)return;
 const rows:Record<string,CompositionNode> = Object.create(null);
 const visit=(n:CompositionNode):void=>{
   const flag=plan.member.get(n);
   if (flag&&n.props?.draftRowFields!==undefined)rows[flag]=n;
   else n.children?.forEach(visit);
 };
 visit(root);
 return JSON.stringify([...plan.fields].map(([flag,def])=>[flag,def,rows[flag]]));
}
/** From the caller's exact adjacent unsubmitted panel only. Does not copy
 * inactive row fields, unrelated inputs, actions, or future UI defaults. */
export function captureRowCarry(source:Panel,next:CompositionSpec):LocalRowSeed | undefined {
 const old=source.state;
 if(!old||!isRoomLocalState(old)||!old.hasDraftRows||!validComponentId(source.spec.root.id)||source.spec.root.id!==next.root.id)return;
 try {
   const prior=indexComposition(source.spec),current=indexComposition(next), plan=prior.draftRows;
   if (!plan||rowSignature(source.spec.root,prior)!==rowSignature(next.root,current))return;
   const values:LocalRowSeed['state']=Object.create(null);
   const add=(addr:string,key:string,value:NonNullable<ReturnType<LocalState['get']>>)=>
     (values[addr]??=Object.create(null))[key]=value;
   for(const [k,row]of plan.fields){
     const present=old.roomView(row.addr).get(k);
     if(typeof present!=='boolean')return;
     add(row.addr,k,present);
     if(!present)continue;
     for(const f of row.fields){
       const v=old.roomView(f.addr).get(f.key);
       if(typeof v!=='string'&&(typeof v!=='number'||!Number.isFinite(v)))return;
       add(f.addr,f.key,v);
     }
   }
   return localRowSeed(old.specHash,values);
 } catch {return;}
}

export function carryDraft(source: Panel, next: Panel, edits: PendingEdits) {
  const {state} = source;
  if (!edits.active() || !state || !isRoomLocalState(state) ||
      !validComponentId(source.spec.root.id) || next.spec.root.id !== source.spec.root.id) return;
  const from=editable(source), to=editable(next);
  if (next.state && isRoomLocalState(next.state)) for (const [id,step] of to.steps) {
    const old=from.steps.get(id);
    if (!old?.values.size || old.signature!==step.signature) continue;
    if (next.state.viewFor(step.node).commitStep?.(old.values)) edits.rememberStep(step.path,old.values);
  }
  const available = new Map(from.controls.map(field => [field.id,field]));
  const handled = new Set<string>();
  for (const field of to.controls) {
    const old = available.get(field.id);
    if (!old || old.key !== field.key || handled.has(field.key)) continue;
    const previous = old.read(), current = field.read();
    if (!previous || !current || signature(previous) !== signature(current)) continue;
    const view = state.viewFor(previous.node);
    const origin = view.originOf(field.key);
    if (origin !== 'draft' && origin !== 'local') continue;
    const value = view.get(field.key);
    // Restoring a whole room's local storage can mark untouched authored
    // text or an observation filter as draft after an unrelated click.
    // Its unchanged model default never acquires a player's authorization.
    if (value == null || value === old.authoredInitial) continue;
    const single = current.node.type === 'Radio' || current.node.type === 'Select' || current.node.type === 'Segmented';
    const beforeKind = single ? view.scalarChoiceKind?.(field.key) : undefined;
    const afterKind = single ? current.local.scalarChoiceKind?.(field.key) : undefined;
    // Identical-looking options can change meaning. Do not carry a textual
    // identifier into a numeric field (or vice versa). Typed drafts cross
    // the same checked option boundary as a native change event.
    if (beforeKind !== afterKind) continue;
    const input = beforeKind === typeof value ? String(value) : Array.isArray(value) ? [...value] : value;
    const event = {component:current.node.type, name:String(current.now.name ?? ''), prop:'value',
      value:input, userInitiated:true as const};
    if (writeInput(current, event)) {
      edits.remember(field.path,event);
      handled.add(field.key);
    }
  }
}


/** Capture only currently exposed, player-edited root inputs for the
 * inert previous version, not a whole room, action, or submit permission.
 * The caller supplies the in-flight candidate's own receipt; no replay
 * reads a live draft and no change is made to a committed message's text. */
export function sealPreviousInputs(source: Panel, stored: unknown, sameWire = false): boolean {
  const {state} = source;
  if (!state || !isRoomLocalState(state)) return false;
  const base = readStoredReceipt(stored);
  if (base.kind !== 'ok' || base.receipt.stateHash !== state.specHash) return false;
  const snapshot = {...base.receipt.state};
  let changed = false;
  const {controls,steps,shown}=editable(source,sameWire);
  for (const {values} of steps.values()) for (const [key,value] of values) {
    const room=shown.get(key);
    if (room && typeof value==='number' && state.acceptsValue(room,key,value)) {
      snapshot[room]={...snapshot[room], [key]:value};
      changed=true;
    }
  }
  for (const field of controls) {
    const control = field.read();
    if (!control) continue;
    const view = state.viewFor(control.node);
    const origin = view.originOf(field.key);
    if (origin !== 'draft' && origin !== 'local') continue;
    const value = view.get(field.key);
    if (value === undefined || value === field.authoredInitial || !state.acceptsValue(field.room,field.key,value)) continue;
    snapshot[field.room] = {...snapshot[field.room], [field.key]: Array.isArray(value) ? [...value] : value};
    changed = true;
  }
  if (!changed) return false;
  const checked = readStoredReceipt({...base.receipt, state:snapshot});
  return checked.kind === 'ok' && refreshStoredReceipt(stored,checked.receipt);
}
