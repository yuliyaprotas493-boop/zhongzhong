// Shared original renderer validator. The optional expression resolver is used
// only by the immutable, host-opt-in RS11 presentation candidate.
import { isRoomLocalState, validComponentId, validKey, validValue, type LocalState } from '../state';
import type { CompositionIndex } from '../state/scope';
import { readPresentationBinding, isSceneLinkedInput, presentationExpression, type ExpressionResult } from '../binding';
import { REQUIRED_PROPS, COMPOSITION_LIMITS, NESTING_RULES, ISOLATED_LEGACY_TYPES, type ComponentType } from '../schema';
import { component as lookup, WRITABLE_PROPS } from '../fieldPolicy';
import { coercePropValue, controlError, fieldKey, fieldStateValue, sanitizeControlProps, validField } from '../fieldValidation';
import { isPlainRecord as record } from '../objects';
import { stableLeafDocument,isLeafExpressionType,type LeafValidationPlan } from '../presentation/leafFrame';
import { COMPONENT_REGISTRY,EXPRESSION_OPS,EXPRESSION_ARITY } from '../schema';
type ValidationRuntime = {mode:'live'|'replay'};
import type { Expression } from '../schema';
type Dict = Record<string, unknown>;
export type Node = { type: ComponentType; id?: string; props?: Dict; bind?: Dict; children?: Node[]; when?: Expression };
const only = (v: Dict, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
// Source-owned validation policy is not runtime configuration. A proof may
// skip static checks only while these exact declarations cannot mutate.
function freezePolicy(value:unknown):void {
 if(value===null||typeof value!=='object')return;
 for(const child of Object.values(value))freezePolicy(child);
 Object.freeze(value);
}
for(const policy of [COMPONENT_REGISTRY,REQUIRED_PROPS,COMPOSITION_LIMITS,NESTING_RULES,ISOLATED_LEGACY_TYPES,EXPRESSION_OPS,EXPRESSION_ARITY])freezePolicy(policy);
type ResolveExpression=(node:object,prop:string)=>ExpressionResult|undefined;
type CollectLeaf=(node:object,check:(resolve:ResolveExpression)=>void)=>void;
function checkProps(type:ComponentType,p:Dict,defs:Record<string,unknown>,path='root',cells?:string):void {
 for(const [k,v] of Object.entries(p)){if(Object.hasOwn(defs,k))p[k]=coercePropValue(defs[k],v);}
 sanitizeControlProps(type,p);
 for(const [k,v] of Object.entries(p)){if(!Object.hasOwn(defs,k)||!validField(defs[k],v,record,k===cells))throw Error(`invalid prop: ${type}.${k} at ${path}`);}
 const missing=REQUIRED_PROPS[type].find(k=>!Object.hasOwn(p,k));
 if(missing)throw Error(`missing required prop: ${type}.${missing} at ${path}`);
}
/** S3 · 节点门面：房状态按节点取 viewFor，扁平状态仍用自身；无状态时不取。 */
export function viewForNode(scoped: LocalState, node: object): LocalState {
 return isRoomLocalState(scoped) ? scoped.viewFor(node) : scoped;
}
const EMPTY_STATE: LocalState = { get: () => undefined, set: () => false, has: () => false, snapshot: () => ({}) };
/**
 * when 求值面（只读）：ref 只向上解析——本节点房→祖先房→信封根房，最近声明者胜，
 * 与 scope 索引 ownerOf 同口径。索引的 visible 只收 bind/action 引用，when 引用不在其中，
 * 故不走节点门面，改按房间链只读解析；不改索引、不给写权。无 runtime 时为空面：
 * 只有字面量 when 能求值，带 ref 的 when 求值失败整树拒绝（与无 runtime 时 bind 拒绝同口径，
 * 历史/静态渲染零授权不变：不建状态、不挂 handler）。
 */
export function whenState(scoped: LocalState | undefined, node: object, index?: CompositionIndex): LocalState {
 if (!scoped) return EMPTY_STATE;
 if (!isRoomLocalState(scoped) || !index) return scoped;
 const addr = index.addrOf.get(node); if (!addr) return EMPTY_STATE;
 const chain: string[] = []; let cur: string | null | undefined = addr;
 while (cur) { chain.push(cur); cur = index.byAddr.get(cur)?.parent; }
 const ownerView = (k: string) => { for (const a of chain) { const v = scoped.roomView(a); if (v.has(k)) return v; } return undefined; };
 return { has: k => ownerView(k) !== undefined, get: k => ownerView(k)?.get(k), set: () => false, snapshot: () => ({}),
  pendingChoice: index.choices && (k => ownerView(k)?.pendingChoice?.(k) === true),
  scalarChoiceKind: k => ownerView(k)?.scalarChoiceKind?.(k) };
}
/**
 * when 入口求值：唯一求值器 binding.tryEvaluateExpression，不另建表达式执行器。
 * 无 when 恒真；求值失败或结果非 boolean 一律抛错整树拒绝退原文（不静默显/隐）。
 */
export function evalWhen(node: { when?: unknown }, scoped: LocalState | undefined, index?: CompositionIndex): boolean {
 if (node.when === undefined) return true;
 const view = whenState(scoped, node, index);
 const result = presentationExpression('', 'when', node.when, view);
 if (!result.ok || typeof result.value !== 'boolean') throw Error('invalid when');
 return result.value;
}
export function validateCompositionFrame(value: unknown, runtime?: ValidationRuntime, local?: LocalState, index?: CompositionIndex, resolveExpression?: ResolveExpression, collectLeaf?:CollectLeaf): Node {
 if (!record(value) || !only(value,['schema','version','state','root']) || value.schema !== 'wanshi-composition' || value.version !== 1) throw Error('invalid envelope');
 const candidateState = value.state === undefined ? {} : value.state;
 if (!record(candidateState) || !Object.entries(candidateState).every(([k,v]) => fieldKey(k) && fieldStateValue(v))) throw Error('invalid state');
 const state: Dict = candidateState;
 let count = 0; const ids = new Set<string>();
 function skipHidden(n: Dict, depth: number): void {
  if (!Array.isArray(n.children)) return;
  for (const c of n.children) {
   if (++count > COMPOSITION_LIMITS.maxNodes || depth + 1 > COMPOSITION_LIMITS.maxDepth) throw Error('tree limit exceeded');
   if (record(c)) { if (c.id !== undefined) { if (!validComponentId(c.id) || ids.has(c.id)) throw Error('invalid id'); ids.add(c.id); } skipHidden(c, depth + 1); }
  }
 }
 function visit(n: unknown, depth: number, ancestors: ComponentType[] = [], path = 'root'): void {
  if (++count > COMPOSITION_LIMITS.maxNodes || depth > COMPOSITION_LIMITS.maxDepth) throw Error('tree limit exceeded');
  if (!record(n) || !only(n,['type','id','props','bind','children','state','when']) || typeof n.type !== 'string') throw Error(`invalid node at ${path}`);
  const entry = lookup(n.type); if (!entry) throw Error(`unknown type: ${n.type} at ${path}`);
  const type = entry.type;
  const rule = NESTING_RULES[type];
  const parent = ancestors.at(-1) ?? null;
  if (!rule.allowedParents.includes(parent) || (parent !== null && !NESTING_RULES[parent].allowedChildren.includes(type))) throw Error(`invalid nesting: ${type} in ${parent ?? 'root'} at ${path}`);
  if (!rule.recursive && ancestors.includes(type)) throw Error(`recursive nesting not allowed: ${type} at ${path}`);
  if (entry.actions.length > 0 && ancestors.some(ancestor => !NESTING_RULES[ancestor].interactiveNesting)) throw Error(`interactive nesting not allowed: ${type} at ${path}`);
  if (n.id !== undefined) { if (!validComponentId(n.id) || ids.has(n.id)) throw Error('invalid id'); ids.add(n.id); }
  // when 入口门控：假则整棵子树不挂载、不深校验 props/bind 值（隐藏分支的表达式
  // 在当前状态下不可求值不该打烂整树）；节点数/深度上限与 id 唯一仍全查。
  // 转真时 wrapper 重渲染先全量 validate，非法退原文。索引层（state/bind 引用/id）
  // 仍全树先行，隐藏子树引用未知键照样整树拒绝。隐藏节点无 handler、无意图授权。
  if (collectLeaf && n.when !== undefined) throw Error('conditional tree cannot be certified');
  if (!evalWhen(n, local, index) && !index?.signalText?.has(n)) { skipHidden(n, depth); return; }
  // K3 整换（绽令 2026-12-12）：隔离旧件不投入生产，规划待整改区。
  // live 可见节点命中隔离表整树 fail-closed 退原文并指明替代新原语；
  // replay/无 runtime 是旧存档回读，照常渲染（标记见 renderComposition），不丢内容。
  const legacyReplacement = ISOLATED_LEGACY_TYPES[type];
  if (legacyReplacement && runtime?.mode === 'live') throw Error(`legacy isolated: ${type} -> ${legacyReplacement} (待整改区)`);
  const literal = n.props === undefined ? {} : n.props; if (!record(literal)) throw Error('invalid props');
  // S3 · 节点自带 state 声明：形状先验（键/值合法）；归属与去重由索引定。
  if (n.state !== undefined && (!record(n.state) || !Object.entries(n.state).every(([k, v]) => validKey(k) && validValue(v)))) throw Error('invalid state');
  const defs = entry.props as Record<string, unknown>;
  const p: Dict = { ...literal };
  if (n.bind !== undefined) {
   if (!runtime || !local || !record(n.bind)) throw Error('invalid or unsupported bindings');
   for (const [prop, binding] of Object.entries(n.bind)) {
    if (!Object.hasOwn(defs, prop) || prop === 'action' || (type === 'Scene' && prop === 'mesh3d') || Object.hasOwn(literal, prop) || !record(binding)) throw Error('invalid binding');
    const fields = Object.keys(binding);
    if (fields.length !== 1) throw Error('invalid binding');
    const writable = WRITABLE_PROPS[n.type];
    // S3 · 绑定只经本节点门面：state 键须是本节点看得见的键，表达式 ref 只向上解析。
    const view = viewForNode(local, n);
    if (Object.hasOwn(binding, 'state')) {
     if (typeof binding.state !== 'string' || !view.has(binding.state)) throw Error(`invalid state binding: ${type}.${prop}->${String(binding.state)} at ${path}`);
     const value=readPresentationBinding(type,prop,binding,view);
     if (!isSceneLinkedInput(type,prop) || value !== '') p[prop] = value;
    } else if (Object.hasOwn(binding, 'expression')) {
     if (writable === prop) throw Error(`read-only expression on writable prop: ${type}.${prop} at ${path}`);
     const result = presentationExpression(type,prop,binding.expression,view,resolveExpression?.(n, prop));
     if (!result.ok) throw Error(`invalid expression: ${type}.${prop} at ${path}`);
     if (!isSceneLinkedInput(type,prop) || result.value !== null) p[prop] = result.value;
    } else throw Error(`invalid binding: ${type}.${prop} at ${path}`);
   }
  }
  const originalAction = record(p.action) ? p.action : undefined;
  const cells = index?.cells?.get(n);
  if (collectLeaf && cells) throw Error('structured bindings cannot be certified as scalar leaves');
  checkProps(type,p,defs,path,cells?.field);
  // S3 · 动作键按索引归属房的类型比对；无索引时退回旧扁平信封 state 比对。
  if (n.type === 'Button' && record(p.action)) {
   const writes = p.action.type === 'updateLocalState' && !Object.hasOwn(p.action,'set') ? [p.action]
    : p.action.type === 'submitIntent' && p.action.set !== undefined
      ? (Array.isArray(p.action.set) ? p.action.set : [p.action.set]).filter(record)
      : [];
   const owners = index ? (index.actionOwner.get(originalAction ?? p.action) ?? index.actionOwner.get(p.action)) : undefined;
   writes.forEach((write, wi) => {
    const actionKey = write.key as string;
    const actionVal = write.value;
    if (index) {
     // checkProps 的 coerce 会换 action 对象身份，归属按原对象查（索引键是原对象）。
     const owner = owners?.[wi];
     const declared = owner === undefined ? undefined : index.byAddr.get(owner)?.keys.get(actionKey);
     if (declared === undefined || (Array.isArray(declared) ? !Array.isArray(actionVal) : typeof declared !== typeof actionVal || (declared === null) !== (actionVal === null))) throw Error(`invalid action state: Button.${actionKey} at ${path}`);
    } else if (!Object.hasOwn(state, actionKey) || (Array.isArray(state[actionKey]) ? !Array.isArray(actionVal) : typeof state[actionKey] !== typeof actionVal || (state[actionKey] === null) !== (actionVal === null))) throw Error(`invalid action state: Button.${actionKey} at ${path}`);
   });
  }
  const problem = controlError(type, p, 'render');
  if (problem) throw Error(`${problem}: ${type} at ${path}`);
  if(collectLeaf&&n.bind!==undefined){
   if(!isLeafExpressionType(type)||n.children!==undefined||!record(n.bind))throw Error('non-leaf binding cannot be certified');
   const bindings=n.bind;const keys=Object.keys(bindings);
   if(!keys.every(k=>record(bindings[k])&&Object.hasOwn(bindings[k] as object,'expression')))throw Error('non-expression binding cannot be certified');
   if(keys.length)collectLeaf(n,resolve=>{
    const values:Dict={...literal};
    for(const key of keys){const binding=bindings[key] as Dict;const result=presentationExpression(type,key,binding.expression,viewForNode(local!,n),resolve(n,key));if(!result.ok)throw Error('invalid expression');values[key]=result.value;}
    checkProps(type,values,defs,path);
    const issue=controlError(type,values,'render');if(issue)throw Error(`${issue}: ${type} at ${path}`);
   });
  }
  if (n.children !== undefined) { if (!entry.children || !Array.isArray(n.children) || n.children.length > rule.maxChildren) throw Error(`invalid children: ${type} at ${path}`); n.children.forEach((c, idx) => visit(c,depth+1,[...ancestors, type],`${path}.children[${idx}]`)); }
 }
 visit(value.root,1); return value.root as Node;
}

/** One immutable document, its private index, and its live RoomState. The
 * original full validator establishes the proof; dirty nodes use the same
 * field/required/control checks. The graph is not an authorization authority.
 * No conditional visibility or writable bindings are eligible. */
export function prepareLeafValidation(value:unknown,runtime:ValidationRuntime,local:LocalState,index:CompositionIndex|undefined,resolve:ResolveExpression):LeafValidationPlan {
 if(runtime.mode!=='live'||!index||!isRoomLocalState(local)||!stableLeafDocument(value))throw Error('unstable leaf validation boundary');
 const checks=new Map<object,(resolve:ResolveExpression)=>void>();
 validateCompositionFrame(value,runtime,local,index,resolve,(node,check)=>checks.set(node,check));
 const invalid=new Set<object>();
 let disposed=false;
 return Object.freeze({
  advance(nodes:ReadonlySet<object>,next:ResolveExpression){
   if(disposed||runtime.mode!=='live')throw Error('leaf validation proof expired');
   // Unknown coordinates are a graph/host failure, not an invalid property.
   for(const node of nodes)if(!checks.has(node))throw Error('unknown leaf validation coordinate');
   for(const node of nodes){try{checks.get(node)!(next);invalid.delete(node);}catch{invalid.add(node);}}
   return invalid.size===0;
  },
  dispose(){disposed=true;checks.clear();invalid.clear();}
 });
}
