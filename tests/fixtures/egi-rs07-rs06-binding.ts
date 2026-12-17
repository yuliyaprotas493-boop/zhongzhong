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
export function prepareExpression(expression: unknown): PreparedExpression | undefined {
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
