// GenUI 内核 · 条件显示（when）
// 从 DSH GenUI v0.18.0 `src/client/conditions.ts` 回移最小确定性实现（审计第 19 行：原样复用）。
// 一期没有容器嵌套，只对顶层节点求值；隐藏字段不提交、不占“已填”名额。
// 没有交互状态时（导出、无 provider）条件无法求值 —— 节点保持可见，不静默丢内容。
import type { GenuiWhen } from './types';

export interface ConditionState {
  /** 字段名 → 当前值（创角表单直接用字段名做 key）。 */
  values: Readonly<Record<string, string | number | undefined>>;
}

function blank(value: string | number | undefined): boolean {
  return value === undefined || String(value).trim() === '';
}

function asNumbers(left: unknown, right: unknown): [number, number] | undefined {
  const a = Number(String(left).trim());
  const b = Number(String(right).trim());
  if (String(left).trim() === '' || String(right).trim() === '') return undefined;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  return [a, b];
}

/** 求值一条条件：true = 显示。 */
export function evaluateWhen(when: GenuiWhen, state: ConditionState): boolean {
  const actual = Object.hasOwn(state.values, when.field) ? state.values[when.field] : undefined;
  switch (when.op) {
    case 'empty': return blank(actual);
    case 'not-empty': return !blank(actual);
    case 'checked': {
      if (actual === undefined) return when.value === false;
      return String(actual).trim() !== '' && actual !== 'false';
    }
    case 'eq':
    case 'neq': {
      if (when.value === undefined) return false;
      const target = String(when.value).trim();
      const equal = actual !== undefined && Array.isArray(actual)
        ? actual.some(entry => String(entry).trim() === target)
        : String(actual ?? '').trim() === target;
      return when.op === 'eq' ? equal : !equal && actual !== undefined;
    }
    case 'in':
    case 'not-in': {
      if (!Array.isArray(when.value)) return false;
      const targets = when.value.map(entry => String(entry).trim());
      const picked = Array.isArray(actual) ? actual.map(entry => String(entry).trim()) : [String(actual ?? '').trim()];
      const hit = picked.some(entry => entry !== '' && targets.includes(entry));
      return when.op === 'in' ? hit : !hit && actual !== undefined;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (when.value === undefined) return false;
      const pair = asNumbers(actual, when.value);
      if (pair === undefined) return false;
      const [left, right] = pair;
      if (when.op === 'gt') return left > right;
      if (when.op === 'gte') return left >= right;
      if (when.op === 'lt') return left < right;
      return left <= right;
    }
    default:
      return false;
  }
}

/** 顶层节点里被条件隐藏的 key（一期没有容器，只扫一层）。 */
export function collectHiddenKeys(items: readonly { when?: GenuiWhen; title?: unknown }[], state: ConditionState): Set<string> {
  const hidden = new Set<string>();
  for (const node of items) {
    if (node.when === undefined) continue;
    if (evaluateWhen(node.when, state)) continue;
    if (typeof node.title === 'string') hidden.add(node.title);
  }
  return hidden;
}
