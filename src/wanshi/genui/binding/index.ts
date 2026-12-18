import { COMPOSITION_LIMITS, EXPRESSION_ARITY, EXPRESSION_OPS, type StateValue } from '../schema/composition';
import type { LocalState } from '../state';
import { SCENE_INPUTS } from '../schema/scene';
import { validValue } from '../state/value';
import { isPlainRecord as record } from '../objects';

type Scalar = string | number | boolean | null;
type Op = typeof EXPRESSION_OPS[number];
const scalar = (v: unknown): v is Scalar => !Array.isArray(v) && validValue(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = (): never => { throw new Error('Invalid expression'); };
// Only owned host expansion can create this provenance; null on the wire
// still has its usual meaning and cannot waive any checks.
const unavailablePublicOperands = new WeakSet<object>();
export function missingPublicOperand(): {literal:null} {
 const operand={literal:null};unavailablePublicOperands.add(operand);return operand;
}
function evaluate(node: unknown, state: LocalState, depth: number, selectedReadout = false): Scalar {
 if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(node)) return fail();
 if (exact(node, ['literal'])) return scalar(node.literal) ? node.literal : fail();
 if (exact(node, ['ref'])) { if (typeof node.ref !== 'string' || !state.has(node.ref)) return fail(); const v = state.get(node.ref); return scalar(v) ? v : fail(); }
 if (!exact(node, ['op','args']) || typeof node.op !== 'string' || !(EXPRESSION_OPS as readonly string[]).includes(node.op) || !Array.isArray(node.args)) return fail();
 const op = node.op as Op;
 // 元数单一事实源 EXPRESSION_ARITY：结合律 op 变长（min 1）、clamp/if 三参、not 一参、其余二参。
 const arity = EXPRESSION_ARITY[op];
 if (typeof arity === 'number' ? node.args.length !== arity : node.args.length < arity.min) return fail();
 // Only a structurally verified presentation readout may skip its
 // unused if branch. Core evaluation (including authorization) stays eager.
 if (selectedReadout && op === 'if') {
  const condition = evaluate(node.args[0], state, depth + 1, true);
  return evaluate(node.args[condition ? 1 : 2], state, depth + 1, true);
 }
 const a = node.args.map(v => evaluate(v, state, depth + 1, selectedReadout));
 return applyOperator(op, a);
}
// Shared arithmetic authority for both the recursive evaluator and offline prepared-plan candidate.
function applyOperator(op: Op, a: Scalar[]): Scalar {
 // Common dense binary numeric operands: keep the original left fold (including
 // its +0 / *1 identity), rather than silently reassociate floating arithmetic.
 // Sparse or nonnumeric input goes through the exact existing general path.
 if(a.length===2 && typeof a[0]==='number' && typeof a[1]==='number'){
  const x=a[0],y=a[1]; let result:number;
  switch(op){
   case 'add':case 'sum':result=(0+x)+y;break;
   case 'multiply':result=(1*x)*y;break;
   case 'subtract':result=x-y;break;
   case 'divide':if(y===0)return fail();result=x/y;break;
   case 'min':return Math.min(x,y);
   case 'max':return Math.max(x,y);
   case 'eq':return x===y;
   case 'neq':return x!==y;
   case 'lt':return x<y;
   case 'lte':return x<=y;
   case 'gt':return x>y;
   case 'gte':return x>=y;
   default:return applyOperatorGeneral(op,a);
  }
  return Number.isFinite(result)?result:fail();
 }
 return applyOperatorGeneral(op,a);
}
function applyOperatorGeneral(op: Op,a: Scalar[]): Scalar {
 // if 两分支可异型（未选显示「—」、选了显示数值）：结果类型由 prop 校验把关，不在此整式拒绝。
 // 条件真值：布尔照常，字符串非空/数值非零/null 为假（if({ref:行动},…) 是模型惯用法）。
 const truthy = (v: Scalar) => v === null ? false : typeof v === 'string' ? v.length > 0 : typeof v === 'number' ? v !== 0 : v;
 if (op === 'if') return truthy(a[0]) ? a[1] : a[2];
 if (op === 'not') return !truthy(a[0]);
 if (op === 'and' || op === 'or') return op === 'and' ? a.every(truthy) : a.some(truthy);
 if (['eq','neq','lt','lte','gt','gte'].includes(op)) {
  // eq/neq 跨类型即不等（数值键与 "" 比较是模型防空惯用法），不整式拒绝；序比较仍须同型。
  if (op === 'eq') return a[0] === a[1]; if (op === 'neq') return a[0] !== a[1];
  if (typeof a[0] !== typeof a[1] || (a[0] === null) !== (a[1] === null)) return fail();
  if (!((typeof a[0] === 'number' && typeof a[1] === 'number') || (typeof a[0] === 'string' && typeof a[1] === 'string'))) return fail();
  const x = a[0] as number; const y = a[1] as number;
  return op === 'lt' ? x < y : op === 'lte' ? x <= y : op === 'gt' ? x > y : x >= y;
 }
 // 数值 op（含原生 sum/clamp）：全参须为数；clamp 与脱糖 min(max(x,lo),hi) 同义，lo>hi 得 hi。
 if (!a.every(v => typeof v === 'number')) return fail();
 const nums = a as number[];
 if (op === 'clamp') return Math.min(Math.max(nums[0], nums[1]), nums[2]);
 if (op === 'add' || op === 'sum') { const total = nums.reduce((acc, v) => acc + v, 0); return Number.isFinite(total) ? total : fail(); }
 if (op === 'multiply') { const total = nums.reduce((acc, v) => acc * v, 1); return Number.isFinite(total) ? total : fail(); }
 if (op === 'min') return Math.min(...nums);
 if (op === 'max') return Math.max(...nums);
 const [x,y] = nums; if (op === 'divide' && y === 0) return fail();
 const result = op === 'subtract' ? x-y : x/y;
 return Number.isFinite(result) ? result : fail();
}
/** Explicit evaluation outcome: null and any string are valid values, never error sentinels. */
export type ExpressionResult = { ok: true; value: Scalar } | { ok: false };
const invalidExpression: ExpressionResult = Object.freeze({ ok: false });
export function tryEvaluateExpression(expression: unknown, state: LocalState): ExpressionResult {
 try {
  const value = evaluate(expression, state, 1);
  return scalar(value) ? { ok: true, value } : invalidExpression;
 } catch { return invalidExpression; }
}
/** Compatibility wrapper for callers that deliberately choose a fallback. */
export function evaluateExpression(expression: unknown, state: LocalState, fallback: Scalar = null): Scalar {
 try { return evaluate(expression, state, 1); } catch { return fallback; }
}
export function readBinding(binding: unknown, state: LocalState, fallback: StateValue = null): StateValue {
 try {
  if (!record(binding)) return fallback;
  if (exact(binding, ['state']) && typeof binding.state === 'string' && state.has(binding.state)) return state.get(binding.state)!;
  if (exact(binding, ['expression']) && scalar(fallback)) return evaluateExpression(binding.expression, state, fallback);
 } catch { /* malformed input */ }
 return fallback;
}
export function writeBinding(binding: unknown, value: unknown, state: LocalState): boolean {
 return record(binding) && exact(binding, ['state']) && typeof binding.state === 'string' && state.set(binding.state, value);
}

/** Detached, immutable evaluation plan. Experimental reference for a Rust VM;
 * not installed in renderer or authorization. Never caches state or permissions.
 * A plan owns scalar constants, and has no reference to the input AST. */
export interface PreparedExpression {
 readonly dependencies: readonly string[];
 readonly instructions: number;
 evaluate(state: LocalState): ExpressionResult;
}
type Instruction = { kind: 'literal'; value: Scalar } | { kind: 'ref'; key: string } | { kind: 'op'; op: Op; argc: number };
const MAX_PREPARED_INSTRUCTIONS = 8192;
function compileExpressionCode(expression: unknown): {code: Instruction[]; dependencies: Set<string>} | undefined {
 const code: Instruction[] = [];
 const dependencies = new Set<string>();
 function compile(node: unknown, depth: number): void {
  if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(node) || code.length >= MAX_PREPARED_INSTRUCTIONS) return fail();
  if (exact(node, ['literal'])) {
   if (!scalar(node.literal)) return fail();
   code.push({kind:'literal',value:node.literal}); return;
  }
  if (exact(node, ['ref'])) {
   if (typeof node.ref !== 'string') return fail();
   dependencies.add(node.ref); code.push({kind:'ref',key:node.ref}); return;
  }
  if (!exact(node,['op','args']) || typeof node.op !== 'string' || !(EXPRESSION_OPS as readonly string[]).includes(node.op) || !Array.isArray(node.args)) return fail();
  const op = node.op as Op, args = node.args, arity = EXPRESSION_ARITY[op];
  if (typeof arity === 'number' ? args.length !== arity : args.length < arity.min) return fail();
  if (args.length >= MAX_PREPARED_INSTRUCTIONS - code.length) return fail();
  for (let i=0; i<args.length; i++) {
   if (!Object.hasOwn(args,i)) return fail();
   compile(args[i],depth+1);
  }
  if (code.length >= MAX_PREPARED_INSTRUCTIONS) return fail();
  code.push({kind:'op',op,argc:args.length});
 }
 try { compile(expression,1); } catch { return undefined; }
 return {code,dependencies};
}
/** A declared but unanswered scalar is not a broken reference. This changes only
 * presentation of that transient state, not arithmetic or the prepared/Rust VM. */
export function hasUnansweredDependency(expression: unknown, state: LocalState): boolean {
 const plan=compileExpressionCode(expression);
 if(!plan||!plan.dependencies.size)return false;
 let unanswered=false;
 for(const key of plan.dependencies){
  if(!state.has(key))return false;
  const value=state.get(key);
  if(!scalar(value))return false;
  if(value===null||value==='')unanswered=true;
 }
 return unanswered;
}
// Zero is a valid slider position, not a valid denominator. An initially
// neutral ratio stays a live readout and may recover. Pure constant 1/0,
// unknown fields, malformed operations and every guard keep strict semantics.
function pendingRatio(expression: unknown, state: LocalState): boolean {
 const plan = compileExpressionCode(expression);
 if (!plan || !plan.dependencies.size) return false;
 for (const key of plan.dependencies) if (!state.has(key) || !scalar(state.get(key))) return false;
 function hole(node: unknown): boolean {
  if (!record(node) || !Array.isArray(node.args)) return false;
  if (node.op === 'divide') {
   const [numerator, denominator] = node.args;
   const refs = compileExpressionCode(denominator)?.dependencies;
   if (refs && [...refs].some(key => state.canAdjustNumber?.(key) ?? true) &&
       evaluateExpression(denominator,state) === 0 && typeof evaluateExpression(numerator,state) === 'number') return true;
  }
  return node.args.some(hole);
 }
 return hole(expression);
}
// An empty choice is neither alternative: if(choice == A, x, y) must not
// silently present y or authorize a submission based on y. Only inspect
// the active branch. Explicit empty guards and unrelated fields still work.
// The first proven missing key is for the renderer only. Never display the key.
export function pendingAlternative(expr: unknown, state: LocalState): string | undefined {
 if (!state.pendingChoice) return;
 const check = (node: unknown, depth: number): string | undefined => {
  if (depth>COMPOSITION_LIMITS.maxExpressionDepth || !record(node)) return;
  if (typeof node.ref === 'string') return state.scalarChoiceKind?.(node.ref) && state.pendingChoice!(node.ref) ? node.ref : undefined;
  if (!Array.isArray(node.args)) return;
  const args=node.args, next=depth+1;
  if (node.op==='eq' || node.op==='neq') {
   for(let i=0;i<2;i++) {
    const field=args[i], other=args[1-i];
    if (!record(field) || typeof field.ref!=='string' || !record(other) || !state.pendingChoice!(field.ref)) continue;
    // An explicit unanswered guard is actionable; a typed scalar's
    // truth test or comparison must not mistake "unanswered" for zero or false.
    if (other.literal === '' && state.scalarChoiceKind?.(field.ref)) return;
    if (typeof other.literal==='string' && other.literal!=='') return field.ref;
   }
  }
  if (node.op==='if') {
   const missing=check(args[0],next);
   if (missing) return missing;
   const test=tryEvaluateExpression(args[0],state);
   return test.ok ? check(args[test.value?1:2],next) : undefined;
  }
  if (node.op==='and' || node.op==='or') {
   let pending: string | undefined;
   for (const arg of args) {
    const missing=check(arg,next);
    if (missing) pending??=missing;
    else {
     const test=tryEvaluateExpression(arg,state);
     if (test.ok && Boolean(test.value)===(node.op==='or')) return;
    }
   }
   return pending;
  }
  for(const arg of args){const missing=check(arg,next);if(missing)return missing;}
 };
 return check(expr,1);
}
/** Display-only recovery for an unused if branch failing to evaluate right
 * now. Check the whole expression's shape and room references before ignoring
 * the inactive result. Never use this for a guard, submission or state write. */
export function recoverConditionalReadout(expression: unknown, state: LocalState, strict: ExpressionResult): ExpressionResult {
 if (strict.ok) return strict;
 const plan = compileExpressionCode(expression);
 if (!plan || !plan.code.some(inst => inst.kind === 'op' && inst.op === 'if')) return strict;
 for (const key of plan.dependencies) if (!state.has(key) || !scalar(state.get(key))) return strict;
 if (pendingAlternative(expression,state)) return strict;
 try { return {ok:true,value:evaluate(expression,state,1,true)}; }
 catch { return strict; }
}

function hasUnavailablePublicOperand(expression:unknown, state:LocalState):boolean {
 const plan=compileExpressionCode(expression);
 if (!plan || [...plan.dependencies].some(key=>!state.has(key) || !scalar(state.get(key)))) return false;
 function has(node:unknown):boolean {
  return record(node) && (unavailablePublicOperands.has(node) || Array.isArray(node.args) && node.args.some(has));
 }
 return has(expression);
}

/** Readouts can remain mounted while an actual input is unanswered. Guards
 * never open on an unevaluable expression. Other props keep strict semantics. */
export const isSceneLinkedInput = (type:string,prop:string):boolean =>
 type === 'Scene' && (SCENE_INPUTS as readonly string[]).includes(prop);

export function presentationExpression(type: string, prop: string, expression: unknown, state: LocalState, computed?: ExpressionResult): ExpressionResult {
 const readout=(type==='Metric'||type==='Value')&&prop==='value';
 const strict=computed??tryEvaluateExpression(expression,state);
 const result=readout?recoverConditionalReadout(expression,state,strict):strict;
 if (isSceneLinkedInput(type,prop)) {
  // Same unanswered choice as the table. The sentinel is display-only;
  // ordinary null results or broken references remain invalid number inputs.
  if (pendingAlternative(expression,state)) {
   const code=compileExpressionCode(expression);
   if(code && [...code.dependencies].every(k=>state.has(k) && scalar(state.get(k))))return {ok:true,value:null};
  }
  if(result.ok && result.value===null) return {ok:false};
 }
 if(result.ok){
  if(readout&&(result.value===null||result.value===''))return {ok:true,value:'—'};
  if ((readout || prop==='disabled' || prop==='when') && pendingAlternative(expression,state))
   return {ok:true,value:readout?'—':prop==='disabled'};
  return result;
 }
 if(readout && (pendingRatio(expression,state) || hasUnavailablePublicOperand(expression,state)))return {ok:true,value:'—'};
 if((readout||prop==='disabled'||prop==='when')&&hasUnansweredDependency(expression,state)){
  return {ok:true,value:readout?'—':prop==='disabled'};
 }
 return result;
}
export function readPresentationBinding(type:string,prop:string,binding:unknown,state:LocalState):StateValue {
 if(record(binding)&&exact(binding,['expression'])){
  const result=presentationExpression(type,prop,binding.expression,state);
  return result.ok?result.value:prop==='disabled'?true:null;
 }
 const value=readBinding(binding,state);
 return (type==='Metric'||type==='Value')&&prop==='value'&&(value===null||value==='')?'—':value;
}
export function prepareExpression(expression: unknown): PreparedExpression | undefined {
 const compiled=compileExpressionCode(expression); if (!compiled) return undefined;
 const {code,dependencies}=compiled;
 const plan: PreparedExpression = {
  dependencies:Object.freeze([...dependencies]), instructions:code.length,
  evaluate(state) {
   const stack: Scalar[] = [];
   try {
    for (const inst of code) {
     if (inst.kind === 'literal') stack.push(inst.value);
     else if (inst.kind === 'ref') {
      if (!state.has(inst.key)) return invalidExpression;
      const value = state.get(inst.key); if (!scalar(value)) return invalidExpression;
      stack.push(value);
     } else {
      const start=stack.length-inst.argc;
      const result=applyOperator(inst.op,stack.slice(start));
      stack.length=start; stack.push(result);
     }
    }
    const value=stack[0];
    return stack.length===1 && scalar(value) ? {ok:true,value} : invalidExpression;
   } catch { return invalidExpression; }
  },
 };
 return Object.freeze(plan);
}

/** Offline reference for dependency-indexed invalidation. Input is a complete
 * read-only snapshot for ONE authority scope; never flatten multiple rooms.
 * No global cache, caller-supplied dirty list, subscription or write access. */
export interface PreparedExpressionSet {
 readonly dependencies: readonly string[];
 readonly instructions: number;
 update(snapshot: unknown): { readonly results: readonly ExpressionResult[]; readonly evaluated: number; readonly changed: number };
}
export function prepareExpressionSet(expressions: readonly unknown[]): PreparedExpressionSet | undefined {
 if (!Array.isArray(expressions) || expressions.length > 512) return undefined;
 const plans: PreparedExpression[] = [];
 const reverse = new Map<string, number[]>();
 let instructions = 0;
 for (let i=0; i<expressions.length; i++) {
  const p=prepareExpression(expressions[i]);
  if (!p || (instructions+=p.instructions)>65536) return undefined;
  plans.push(p);
  for (const key of p.dependencies) {
   const slots=reverse.get(key) ?? []; slots.push(i); reverse.set(key,slots);
  }
 }
 const dependencies=Object.freeze([...reverse.keys()]);
 let previous: Map<string,Scalar> | undefined;
 let results: readonly ExpressionResult[] = Object.freeze([]);
 return Object.freeze({dependencies,instructions,update(snapshot: unknown) {
  if (!record(snapshot)) throw Error('Invalid expression snapshot');
  const next=new Map<string,Scalar>(), affected=new Set<number>();
  let changed=0;
  for (const key of dependencies) {
   const descriptor=Object.getOwnPropertyDescriptor(snapshot,key);
   // Accessors are not snapshot values. Reject before mutating graph state.
   if (descriptor && !Object.hasOwn(descriptor,'value')) throw Error('Invalid expression snapshot property');
   if (descriptor && scalar(descriptor.value)) next.set(key,descriptor.value);
   // Invalid and missing scalar inputs have the same failure semantics.
   if (!previous || !Object.is(previous.get(key),next.get(key))) {
    changed++; for (const i of reverse.get(key)!) affected.add(i);
   }
  }
  if (!previous) for (let i=0;i<plans.length;i++) affected.add(i);
  if (affected.size) {
   const pending=[...results];
   const view: LocalState={has:k=>next.has(k),get:k=>next.get(k),set:()=>false,snapshot:()=>Object.fromEntries(next)};
   for (const i of affected) pending[i]=Object.freeze(plans[i].evaluate(view));
   results=Object.freeze(pending);
  }
  previous=next;
  return Object.freeze({results,evaluated:affected.size,changed});
 }});
}

/** RS07 offline shared graph. Ordered, typed structural interning; no algebraic
 * rewrites, no lazy branch semantics, no cross-authority sharing. */
export interface SharedExpressionSet {
 readonly dependencies: readonly string[];
 readonly instructions: number;
 readonly nodes: number;
 update(snapshot: unknown): SharedExpressionFrame;
 /** Candidate-only versioned delta input, never a caller-supplied dirty list. */
 revision(): number;
 updatePatch(expectedRevision: number, changes: unknown): SharedExpressionFrame;
 /** Read-only output stream. Initial or recovery snapshot is explicit. */
 outputSnapshot(): ExpressionOutputSnapshot;
 updateOutputs(expectedRevision: number, changes: unknown): ExpressionOutputBatch;
 /** Release live graph storage; previously returned immutable frames remain valid. */
 dispose(): void;
}
export interface SharedExpressionFrame {
 readonly results: readonly ExpressionResult[];
 readonly operatorsExecuted: number;
 readonly outputChanges: number;
 readonly changed: number;
}
export interface ExpressionOutputSnapshot {
 readonly source: symbol;
 readonly revision: number;
 readonly results: readonly ExpressionResult[];
}
export type ExpressionOutputBatch = {
 readonly source: symbol;
 readonly from: number;
 readonly to: number;
 readonly operatorsExecuted: number;
 readonly outputChanges: number;
 readonly changed: number;
} & ({ readonly kind: 'patch'; readonly slots: readonly number[]; readonly results: readonly ExpressionResult[] }
 | { readonly kind: 'replace'; readonly results: readonly ExpressionResult[] });
const emptySlots: readonly number[] = Object.freeze([]);
const emptyResults: readonly ExpressionResult[] = Object.freeze([]);
type GraphNode = {kind:'literal';value:Scalar} | {kind:'ref';key:string} | {kind:'op';op:Op;inputs:number[];args?:Scalar[]};
export function prepareSharedExpressionSet(expressions: readonly unknown[]): SharedExpressionSet | undefined {
 if (!Array.isArray(expressions) || expressions.length > 512) return undefined;
 const nodes:GraphNode[]=[], users:number[][]=[], outputs:number[][]=[], roots:number[]=[];
 const literalIds=new Map<Scalar|symbol,number>(), refIds=new Map<string,number>(), opIds=new Map<string,number>();
 const negativeZero=Symbol('negative zero'), refs:number[]=[];
 let instructions=0;
 function add(node:GraphNode):number {
  const id=nodes.length; nodes.push(node); users.push([]); outputs.push([]);
  if(node.kind==='ref') refs.push(id);
  if(node.kind==='op'){const a=node.inputs;if(a.length===2){users[a[0]].push(id);if(a[1]!==a[0])users[a[1]].push(id);}else for(const input of new Set(a))users[input].push(id);}
  return id;
 }
 // Compile directly into the interned graph; charge every AST occurrence
 // before interning. No temporary instruction stream or stack per root.
 let count=0;
 function visit(node:unknown,depth:number):number{
   if(depth>COMPOSITION_LIMITS.maxExpressionDepth||!record(node)||++count>MAX_PREPARED_INSTRUCTIONS||++instructions>65536)return fail();
   const keys=Object.keys(node);
   if(keys.length===1&&Object.hasOwn(node,'literal')){
    if(!scalar(node.literal))return fail();const key=Object.is(node.literal,-0)?negativeZero:node.literal;
    let id=literalIds.get(key);if(id===undefined){id=add({kind:'literal',value:node.literal});literalIds.set(key,id);}return id;
   }
   if(keys.length===1&&Object.hasOwn(node,'ref')){
    if(typeof node.ref!=='string')return fail();let id=refIds.get(node.ref);if(id===undefined){id=add({kind:'ref',key:node.ref});refIds.set(node.ref,id);}return id;
   }
   if(keys.length!==2||!Object.hasOwn(node,'op')||!Object.hasOwn(node,'args')||typeof node.op!=='string'||!(EXPRESSION_OPS as readonly string[]).includes(node.op)||!Array.isArray(node.args))return fail();
   const op=node.op as Op,args=node.args,arity=EXPRESSION_ARITY[op];
   if(typeof arity==='number'?args.length!==arity:args.length<arity.min)return fail();
   if(args.length>MAX_PREPARED_INSTRUCTIONS-count||args.length>65536-instructions)return fail();
   const inputs=new Array<number>(args.length);
   for(let i=0;i<args.length;i++){if(!Object.hasOwn(args,i))return fail();inputs[i]=visit(args[i],depth+1);}
   const key=op+':'+inputs.join(',');let id=opIds.get(key);
   if(id===undefined){id=add({kind:'op',op,inputs,args:args.length===2?undefined:new Array<Scalar>(args.length).fill(null)});opIds.set(key,id);}return id;
  }
 for(const expression of expressions){
  count=0;let root:number;try{root=visit(expression,1);}catch{return undefined;}
  outputs[root].push(roots.length);roots.push(root);
 }
 const dependencies=Object.freeze(refs.map(id=>(nodes[id] as {key:string}).key));
 // undefined denotes invalid/missing, never a valid scalar. Separate staged inputs
 // ensure a rejected accessor leaves the previous frame intact.
 const values:(Scalar|undefined)[]=new Array(nodes.length).fill(undefined);
 const staged:(Scalar|undefined)[]=new Array(refs.length).fill(undefined);
 let dirty=new Uint32Array(Math.ceil(nodes.length/32));
 // Large graphs skip clean groups of 32 words; small graphs keep the old
 // linear scan (no extra bitmap writes). All edges point forward.
 let groups=new Uint32Array(dirty.length>32?Math.ceil(dirty.length/32):0);
 const source=Symbol('expression output source');
 const outputCount=roots.length;
 const currentResults: ExpressionResult[]=new Array(outputCount);
 let snapshotCurrent=false;
 const changedRefs:number[]=new Array(refs.length);
 let initialized=false, busy=false, disposed=false;
 let results:readonly ExpressionResult[]=Object.freeze([]);
 let idle:SharedExpressionFrame=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});
 function fullResults():readonly ExpressionResult[]{
  if(!snapshotCurrent){results=Object.freeze(currentResults.slice());snapshotCurrent=true;}
  return results;
 }
 function commit(changed:number,delta:boolean):SharedExpressionFrame|ExpressionOutputBatch{
   if(initialized && changed===0){
    if(delta)return Object.freeze({source,from:revision,to:revision+1,kind:'patch',slots:emptySlots,results:emptyResults,operatorsExecuted:0,outputChanges:0,changed:0});
    if(!snapshotCurrent||idle.results!==results){fullResults();idle=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});}
    return idle;
   }
   let slots:number[]|undefined, deltaValues:ExpressionResult[]|undefined, dense=false, outputChanges=0, operatorsExecuted=0;
   // A dense change avoids maintaining the summary entirely. Both paths
   // consume identical topologically ordered dirty words.
   const sparseSchedule=groups.length>0&&changed*4<refs.length;
   let firstGroup=groups.length,lastGroup=-1;
   function publish(id:number,value:Scalar|undefined){
    if(initialized && Object.is(values[id],value))return;
    values[id]=value;
    if(initialized)for(const user of users[id]){
     const word=user>>>5;
     if(sparseSchedule && dirty[word]===0){
      const group=word>>>5;groups[group]|=1<<(word&31);
      if(group<firstGroup)firstGroup=group;if(group>lastGroup)lastGroup=group;
     }
     dirty[word] |= 1<<(user&31);
    }
    if(outputs[id].length){
     const result:ExpressionResult=value===undefined?invalidExpression:Object.freeze({ok:true,value});
     snapshotCurrent=false;
     const targets=outputs[id];outputChanges+=targets.length;
     if(delta&&!dense){
      // Dense batches use one full result vector rather than two vectors.
      if(outputChanges*2>outputCount){dense=true;slots=undefined;deltaValues=undefined;}
      else {slots??=[];deltaValues??=[];for(const slot of targets){slots.push(slot);deltaValues.push(result);}}
     }
     for(const slot of targets)currentResults[slot]=result;
    }
   }
   for(let j=0;j<changed;j++){const i=changedRefs[j];publish(refs[i],staged[i]);}
   function execute(id:number,node:Extract<GraphNode,{kind:'op'}>){
    operatorsExecuted++;
    let value:Scalar|undefined;
    const inputs=node.inputs, op=node.op;
    if(inputs.length===2){
     const x=values[inputs[0]],y=values[inputs[1]];
     if(x!==undefined&&y!==undefined){
      if(typeof x==='number'&&typeof y==='number'){
       switch(op){case 'add':case 'sum':value=(0+x)+y;break;case 'subtract':value=x-y;break;case 'multiply':value=(1*x)*y;break;case 'divide':if(y!==0)value=x/y;break;case 'min':value=Math.min(x,y);break;case 'max':value=Math.max(x,y);break;case 'eq':value=x===y;break;case 'neq':value=x!==y;break;case 'lt':value=x<y;break;case 'lte':value=x<=y;break;case 'gt':value=x>y;break;case 'gte':value=x>=y;break;case 'and':value=x!==0&&y!==0;break;case 'or':value=x!==0||y!==0;break;}
       if(typeof value==='number'&&!Number.isFinite(value))value=undefined;
      }else if(op==='eq')value=x===y;
      else if(op==='neq')value=x!==y;
      else if(op==='and')value=Boolean(x)&&Boolean(y);
      else if(op==='or')value=Boolean(x)||Boolean(y);
      else if(typeof x==='string'&&typeof y==='string'){switch(op){case 'lt':value=x<y;break;case 'lte':value=x<=y;break;case 'gt':value=x>y;break;case 'gte':value=x>=y;break;}}
     }
    }else{
     let valid=true;
     for(let i=0;i<inputs.length;i++){const input=values[inputs[i]];if(input===undefined){valid=false;break;}node.args![i]=input;}
     if(valid){try{const v=applyOperator(op,node.args!);if(scalar(v))value=v;}catch{/* semantic rejection */}}
    }
    publish(id,value);
   }
   if(!initialized){
    for(let id=0;id<nodes.length;id++){
     const node=nodes[id];if(node.kind==='literal')publish(id,node.value);else if(node.kind==='op')execute(id,node);
    }
    dirty.fill(0);
   }else{
    // All edges point forward in topological order; new dirty bits in the
    // current word are picked up by the next iteration.
    function drain(word:number){while(dirty[word]){
     const bit=31-Math.clz32(dirty[word]&-dirty[word]);
     dirty[word]&=~(1<<bit);
     const id=(word<<5)+bit;
     execute(id,nodes[id] as Extract<GraphNode,{kind:'op'}>);
    }}
    if(sparseSchedule){
     for(let group=firstGroup;group<=lastGroup;group++)while(groups[group]){
      const bit=31-Math.clz32(groups[group]&-groups[group]);
      drain((group<<5)+bit);
      // Drain may re-mark this word while executing. Clear only afterwards.
      groups[group]&=~(1<<bit);
     }
    }else for(let word=0;word<dirty.length;word++)drain(word);
   }
   initialized=true;
   if(delta){
    const info={source,from:revision,to:revision+1,operatorsExecuted,outputChanges,changed};
    if(dense)return Object.freeze({...info,kind:'replace',results:fullResults()});
    return Object.freeze({...info,kind:'patch',slots:slots?Object.freeze(slots):emptySlots,results:deltaValues?Object.freeze(deltaValues):emptyResults});
   }
   fullResults();
   idle=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});
   return Object.freeze({results,operatorsExecuted,outputChanges,changed});
 }

 // Patches carry actual values, not speculative dirty flags. Both modes share
 // the identical execution path; rejected inputs never advance the revision.
 const refSlots=new Map(dependencies.map((key,i)=>[key,i]));
 const nodeCount=nodes.length;
 // Retain only graph/runtime data, not temporary interning tables.
 literalIds.clear();refIds.clear();opIds.clear();roots.length=0;
 let revision=0;
 function stage(i:number,v:unknown,changed:number):number{
  const prev=values[refs[i]];
  if(initialized&&Object.is(prev,v))return changed;
  const next=scalar(v)?v:undefined;
  if(!initialized||!Object.is(prev,next)){staged[i]=next;changedRefs[changed++]=i;}
  return changed;
 }
 function apply(snapshot:unknown,patch:boolean,expected:number,delta=false):SharedExpressionFrame|ExpressionOutputBatch{
  if(disposed)throw Error('Disposed expression graph');
  if(busy)throw Error('Reentrant expression snapshot');busy=true;
  try{
   if(!record(snapshot))throw Error('Invalid expression snapshot');
   if(revision>=Number.MAX_SAFE_INTEGER)throw Error('Expression revision exhausted');
   if(patch&&(!initialized||expected!==revision))throw Error('Stale expression revision');
   let changed=0;
   if(patch){
    const keys=Reflect.ownKeys(snapshot);
    if(keys.length>refs.length)throw Error('Invalid expression patch keys');
    for(const key of keys){
     if(typeof key!=='string')throw Error('Invalid expression patch key');
     const i=refSlots.get(key);if(i===undefined)throw Error('Unknown expression patch key');
     const d=Object.getOwnPropertyDescriptor(snapshot,key);
     if(!d||!Object.hasOwn(d,'value'))throw Error('Invalid expression snapshot property');
     changed=stage(i,d.value,changed);
    }
   }else for(let i=0;i<refs.length;i++){
    const d=Object.getOwnPropertyDescriptor(snapshot,dependencies[i]);
    if(d&&!Object.hasOwn(d,'value'))throw Error('Invalid expression snapshot property');
    const v=d?.value,prev=values[refs[i]];
    if(initialized&&Object.is(prev,v))continue;
    const next=scalar(v)?v:undefined;
    if(!initialized||!Object.is(prev,next)){staged[i]=next;changedRefs[changed++]=i;}
   }
   const result=commit(changed,delta);revision++;return result;
  }finally{busy=false;}
 }
 return Object.freeze({dependencies,instructions,nodes:nodeCount,revision:()=>revision,update:(s:unknown)=>apply(s,false,0) as SharedExpressionFrame,updatePatch:(r:number,s:unknown)=>apply(s,true,r) as SharedExpressionFrame,
 outputSnapshot(){
  if(disposed||!initialized||busy)throw Error('Expression output unavailable');
  return Object.freeze({source,revision,results:fullResults()});
 },updateOutputs:(r:number,s:unknown)=>apply(s,true,r,true) as ExpressionOutputBatch,dispose(){
  if(busy)throw Error('Reentrant expression disposal');if(disposed)return;disposed=true;
  nodes.length=users.length=outputs.length=refs.length=values.length=staged.length=changedRefs.length=0;
  refSlots.clear();dirty=new Uint32Array(0);groups=new Uint32Array(0);currentResults.length=0;results=emptyResults;snapshotCurrent=false;
  idle=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});
 }});
}
