import { COMPOSITION_LIMITS, EXPRESSION_ARITY, EXPRESSION_OPS, type StateValue } from '../../src/wanshi/genui/schema/composition';
import type { LocalState } from '../../src/wanshi/genui/state';
import { validValue } from '../../src/wanshi/genui/state/value';
import { isPlainRecord as record } from '../../src/wanshi/genui/objects';

type Scalar = string | number | boolean | null;
type Op = typeof EXPRESSION_OPS[number];
const scalar = (v: unknown): v is Scalar => !Array.isArray(v) && validValue(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = (): never => { throw new Error('Invalid expression'); };
function evaluate(node: unknown, state: LocalState, depth: number): Scalar {
 if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(node)) return fail();
 if (exact(node, ['literal'])) return scalar(node.literal) ? node.literal : fail();
 if (exact(node, ['ref'])) { if (typeof node.ref !== 'string' || !state.has(node.ref)) return fail(); const v = state.get(node.ref); return scalar(v) ? v : fail(); }
 if (!exact(node, ['op','args']) || typeof node.op !== 'string' || !(EXPRESSION_OPS as readonly string[]).includes(node.op) || !Array.isArray(node.args)) return fail();
 const op = node.op as Op;
 // 元数单一事实源 EXPRESSION_ARITY：结合律 op 变长（min 1）、clamp/if 三参、not 一参、其余二参。
 const arity = EXPRESSION_ARITY[op];
 if (typeof arity === 'number' ? node.args.length !== arity : node.args.length < arity.min) return fail();
 const a = node.args.map(v => evaluate(v, state, depth + 1));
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
 /** Release live graph storage; previously returned immutable frames remain valid. */
 dispose(): void;
}
export interface SharedExpressionFrame {
 readonly results: readonly ExpressionResult[];
 readonly operatorsExecuted: number;
 readonly outputChanges: number;
 readonly changed: number;
}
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
 const changedRefs:number[]=new Array(refs.length);
 let initialized=false, busy=false, disposed=false;
 let results:readonly ExpressionResult[]=Object.freeze([]);
 let idle:SharedExpressionFrame=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});
 function commit(changed:number):SharedExpressionFrame{
   if(initialized && changed===0)return idle;
   let pending:ExpressionResult[]|undefined, outputChanges=0, operatorsExecuted=0;
   function publish(id:number,value:Scalar|undefined){
    if(initialized && Object.is(values[id],value))return;
    values[id]=value;
    for(const user of users[id])dirty[user>>>5] |= 1<<(user&31);
    if(outputs[id].length){
     const result:ExpressionResult=value===undefined?invalidExpression:Object.freeze({ok:true,value});
     pending??=[...results];
     for(const slot of outputs[id]){pending[slot]=result;outputChanges++;}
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
    for(let word=0;word<dirty.length;word++)while(dirty[word]){
     const bit=31-Math.clz32(dirty[word]&-dirty[word]);
     dirty[word]&=~(1<<bit);
     const id=(word<<5)+bit;
     execute(id,nodes[id] as Extract<GraphNode,{kind:'op'}>);
    }
   }
   if(pending)results=Object.freeze(pending);
   initialized=true;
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
 function apply(snapshot:unknown,patch:boolean,expected:number):SharedExpressionFrame{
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
   const result=commit(changed);revision++;return result;
  }finally{busy=false;}
 }
 return Object.freeze({dependencies,instructions,nodes:nodeCount,revision:()=>revision,update:(s:unknown)=>apply(s,false,0),updatePatch:(r:number,s:unknown)=>apply(s,true,r),dispose(){
  if(busy)throw Error('Reentrant expression disposal');if(disposed)return;disposed=true;
  nodes.length=users.length=outputs.length=refs.length=values.length=staged.length=changedRefs.length=0;
  refSlots.clear();dirty=new Uint32Array(0);results=Object.freeze([]);
  idle=Object.freeze({results,operatorsExecuted:0,outputChanges:0,changed:0});
 }});
}
