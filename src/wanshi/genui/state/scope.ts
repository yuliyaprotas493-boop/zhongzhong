import { prepareStep, stepValue } from '../actions/step';
import { planDraftRows, type DraftRows } from './draftRows';
import { COMPOSITION_LIMITS, type StateValue } from '../schema';
import { validComponentId, validKey, validValue } from './index';
import { childAddr, MAX_ROOM_ADDR, ROOT_ADDR } from './keys';
import { activeStateLimits } from './limits';
import { WRITABLE_PROPS } from '../fieldPolicy';
import { prepareCells, type DataCells } from '../binding/dataCells';

export interface RoomDecl {
 addr: string;
 parent: string | null;
 keys: Map<string, StateValue>;
}

export interface CompositionIndex {
 rooms: RoomDecl[];
 byAddr: Map<string, RoomDecl>;
 addrOf: WeakMap<object, string>;
 visible: WeakMap<object, ReadonlyMap<string, string>>;
 actionOwner: WeakMap<object, string[]>;
 cells?: WeakMap<object, DataCells>;
 /** Typed targets keyed by the validated node's identity, never by model ID. */
 steps?: WeakMap<object, readonly string[]>;
 steppedKeys?: Map<string, Set<string>>;
 adjustable?: Map<string, Set<string>>;
 choices?: Map<string, Set<string>>;
 chartPickers?: WeakSet<object>;
 chartKeys?: Map<string, Set<string>>;
 hasSignalPorts?: true;
 signalText?: WeakSet<object>;
 draftRows?:DraftRows;
 initialBytes: number;
 /** Only actual numeric-input writers can declare a blank-or-finite-number field. */
 numericInputKeys: Map<string, ReadonlySet<string>>;
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function indexComposition(envelope: unknown): CompositionIndex {
 if (!record(envelope) || !record(envelope.root)) throw new Error('Invalid composition');
 const result: CompositionIndex = { rooms: [], byAddr: new Map(), addrOf: new WeakMap(), visible: new WeakMap(), actionOwner: new WeakMap(), initialBytes: 0, numericInputKeys: new Map() };
 const steps: { node: object; keys: string[]; owners: string[] }[] = [];
 const writerKinds = new Map<string, Map<string, Set<string>>>();
 const chartCandidates: { node:object; owner:string; key:string }[] = [];
 const ids = new Set<string>();
 const nodes = new WeakSet<object>();
 let keyCount = 0;
 let hasDraftRows=false;
 const ownerOf = (addr: string, key: string): string | undefined => {
  let current: string | null = addr;
  while (current !== null) {
   const room: RoomDecl = result.byAddr.get(current)!;
   if (room.keys.has(key)) return current;
   current = room.parent;
  }
  return undefined;
 };
 const visit = (node: Record<string, unknown>, parent: string | null, index: number, depth: number) => {
  if (nodes.has(node) || depth > COMPOSITION_LIMITS.maxDepth || result.rooms.length >= COMPOSITION_LIMITS.maxNodes) throw new Error('Invalid tree');
  nodes.add(node);
  if(record(node.props)&&Object.hasOwn(node.props,'draftRowFields'))hasDraftRows=true;
  if (node.id !== undefined) {
   if (!validComponentId(node.id) || ids.has(node.id)) throw new Error('Invalid node id');
   ids.add(node.id);
  }
  const addr = parent === null ? ROOT_ADDR : childAddr(parent, node, index);
  if (addr.length > MAX_ROOM_ADDR || result.byAddr.has(addr)) throw new Error('Invalid address');
  const room: RoomDecl = { addr, parent, keys: new Map() };
  result.rooms.push(room); result.byAddr.set(addr, room); result.addrOf.set(node, addr);
  const declare = (state: unknown) => {
   if (state === undefined) return;
   if (!record(state)) throw new Error('Invalid state');
   for (const [key, value] of Object.entries(state)) {
    const stateCap = activeStateLimits();
    if (!validKey(key) || !validValue(value) || ownerOf(addr, key) !== undefined || room.keys.size >= stateCap.maxKeysPerRoom || ++keyCount > stateCap.maxKeysPerFence) throw new Error('Invalid state declaration');
    room.keys.set(key, Array.isArray(value) ? [...value] : value);
   }
  };
  if (parent === null) declare(envelope.state);
  declare(node.state);
  const visible = new Map<string, string>();
  const reference = (key: unknown): string => {
   if (!validKey(key)) throw new Error('Invalid reference');
   const owner = ownerOf(addr, key);
   if (owner === undefined) throw new Error('Unknown reference');
   visible.set(key, owner);
   return owner;
  };
  const expression = (value: unknown, level: number) => {
   if (!record(value) || level > COMPOSITION_LIMITS.maxExpressionDepth) throw new Error('Invalid expression');
   if (Object.hasOwn(value, 'ref')) reference(value.ref);
   if (Object.hasOwn(value, 'args')) {
    if (!Array.isArray(value.args)) throw new Error('Invalid expression');
    for (const arg of value.args) expression(arg, level + 1);
   }
  };
  if (node.bind !== undefined) {
   if (!record(node.bind)) throw new Error('Invalid bindings');
   for (const binding of Object.values(node.bind)) {
    if (!record(binding)) throw new Error('Invalid binding');
    if (Object.hasOwn(binding, 'state')) reference(binding.state);
    if (Object.hasOwn(binding, 'expression')) expression(binding.expression, 1);
   }
  }
  if(node.type==='Scene'&&record(node.props)&&Array.isArray(node.props.signals)&&node.props.signals.length)result.hasSignalPorts=true;
  const plan = prepareCells(node.type, node.props);
  if (plan === null) throw new Error('Invalid data expression');
  if (plan) {
   for (const key of plan.dependencies) {
    const scope = reference(key);
    if (Array.isArray(result.byAddr.get(scope)?.keys.get(key))) throw new Error('Invalid data source');
   }
   (result.cells ??= new WeakMap()).set(node, plan);
  }
  if (typeof node.type === 'string' && record(node.bind)) {
   const writeProp = WRITABLE_PROPS[node.type];
   const binding = writeProp && node.bind[writeProp];
   if (record(binding) && Object.keys(binding).length === 1 && typeof binding.state === 'string') {
    const owner = reference(binding.state);
    const fields = writerKinds.get(owner) ?? new Map<string, Set<string>>();
    writerKinds.set(owner, fields);
    if (node.type === 'Slider' || (node.type === 'Input' && record(node.props) && node.props.type === 'number')) {
     const editable = result.adjustable ??= new Map();
     if (!editable.has(owner)) editable.set(owner, new Set());
     editable.get(owner)!.add(binding.state);
    }
    if (node.type === 'Radio' || node.type === 'Select' || node.type === 'Segmented') {
     const choices = result.choices ??= new Map();
     if (!choices.has(owner)) choices.set(owner, new Set());
     choices.get(owner)!.add(binding.state);
    }
    const kinds = fields.get(binding.state) ?? new Set<string>();
    if (node.type === 'FChart') chartCandidates.push({node,owner,key:binding.state});
    kinds.add(node.type === 'FChart' ? 'chart-picker'
      : node.type === 'Input' && record(node.props) && node.props.type === 'number' ? 'numeric-input' : 'other');
    fields.set(binding.state, kinds);
   }
  }
  if (record(node.props) && record(node.props.action)) {
   if (node.props.action.type === 'updateLocalState' && Object.hasOwn(node.props.action,'set')) {
    const plan = prepareStep(node.props.action);
    if (!plan || node.type !== 'Button') throw new Error('Invalid local step');
    let privateInput = false;
    const owners = plan.map(({key,formula}) => {
     const owner = reference(key);
     if (!stepValue(result.byAddr.get(owner)?.keys.get(key))) throw new Error('Invalid step target');
     // A child calculation may read its parent but cannot write a
     // projection of child-private data back to a broader scope.
     for (const dependency of formula.dependencies) {
      if (reference(dependency) !== ownerOf(owner,dependency)) privateInput = true;
     }
     return owner;
    });
    result.actionOwner.set(node.props.action, owners);
    if (!privateInput) steps.push({node,keys:plan.map(x=>x.key),owners});
   } else if (node.props.action.type === 'updateLocalState') result.actionOwner.set(node.props.action, [reference(node.props.action.key)]);
   else if (node.props.action.type === 'submitIntent' && node.props.action.set !== undefined) {
    const sets = Array.isArray(node.props.action.set) ? node.props.action.set : [node.props.action.set];
    result.actionOwner.set(node.props.action, sets.map(x => reference(record(x) ? x.key : undefined)));
   }
  }
  result.visible.set(node, visible);
  if (node.children !== undefined) {
   if (!Array.isArray(node.children)) throw new Error('Invalid children');
   node.children.forEach((child: unknown, childIndex: number) => {
    if (!record(child)) throw new Error('Invalid child');
    visit(child, addr, childIndex, depth + 1);
   });
  }
 };
 visit(envelope.root, null, 0, 1);
 if(hasDraftRows)result.draftRows=planDraftRows(envelope.root,result);
 // Resolve after traversal, so a later input is protected just like an
 // earlier one. An ambiguous/unauthorized move has no writer, not a partial one.
 for (const {node,keys,owners} of steps) {
  if (keys.some((key,i) => writerKinds.get(owners[i]!)?.has(key))) continue;
  (result.steps ??= new WeakMap()).set(node,keys);
  const computed = result.steppedKeys ??= new Map<string, Set<string>>();
  for (let i=0;i<keys.length;i++) {
   const addr = owners[i]!;
   if (!computed.has(addr)) computed.set(addr,new Set());
   computed.get(addr)!.add(keys[i]!);
  }
 }
 // An observational key cannot double as a player's formal input. The
 // other control remains usable; only the ambiguous graph stays read-only.
 for (const { node, owner, key } of chartCandidates) {
  if (key === '行动' || writerKinds.get(owner)?.get(key)?.size !== 1 || result.byAddr.get(owner)?.keys.get(key) !== '') continue;
  (result.chartPickers ??= new WeakSet()).add(node);
  const chartKeys = result.chartKeys ??= new Map();
  const keys = chartKeys.get(owner) ?? new Set<string>();
  keys.add(key);
  chartKeys.set(owner,keys);
 }
 for (const [addr, fields] of writerKinds) {
  const numeric = new Set<string>();
  for (const [key, kinds] of fields) {
   if (!kinds.has('numeric-input')) continue;
   const initial = result.byAddr.get(addr)!.keys.get(key);
   // Shared incompatible writers cannot silently turn a text field into a numeric field.
   if (kinds.size !== 1) continue;
   if (initial === '' || typeof initial === 'number') numeric.add(key);
  }
  if (numeric.size) result.numericInputKeys.set(addr, numeric);
 }
 result.initialBytes = new TextEncoder().encode(JSON.stringify(result.rooms.map(room => [room.addr, [...room.keys]]))).length;
 if (result.initialBytes > activeStateLimits().maxInitialBytes) throw new Error('Initial state budget exceeded');
 return result;
}
