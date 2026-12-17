import { COMPOSITION_LIMITS, EXPRESSION_ARITY, EXPRESSION_OPS, type StateValue } from '../../../src/wanshi/genui/schema/composition';
import type { LocalState } from '../../../src/wanshi/genui/state';
const validValue = (value: unknown): value is StateValue => value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= COMPOSITION_LIMITS.maxString) || (Array.isArray(value) && value.length <= COMPOSITION_LIMITS.maxOptions && value.every(v => typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString));
import { isPlainRecord as record } from '../../../src/wanshi/genui/objects';

type Scalar = string | number | boolean | null;
const scalar = (v: unknown): v is Scalar => !Array.isArray(v) && validValue(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = (): never => { throw new Error('Invalid expression'); };
function evaluate(node: unknown, state: LocalState, depth: number): Scalar {
 if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(node)) return fail();
 if (exact(node, ['literal'])) return scalar(node.literal) ? node.literal : fail();
 if (exact(node, ['ref'])) { if (typeof node.ref !== 'string' || !state.has(node.ref)) return fail(); const v = state.get(node.ref); return scalar(v) ? v : fail(); }
 if (!exact(node, ['op','args']) || typeof node.op !== 'string' || !(EXPRESSION_OPS as readonly string[]).includes(node.op) || !Array.isArray(node.args)) return fail();
 const op = node.op as typeof EXPRESSION_OPS[number];
 // 元数单一事实源 EXPRESSION_ARITY：结合律 op 变长（min 1）、clamp/if 三参、not 一参、其余二参。
 const arity = EXPRESSION_ARITY[op];
 if (typeof arity === 'number' ? node.args.length !== arity : node.args.length < arity.min) return fail();
 const a = node.args.map(v => evaluate(v, state, depth + 1));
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
/** A failed expression never throws to the caller; the caller chooses the safe prop default. */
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
