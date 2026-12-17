// C15 · 节点隔离 S2–S7 的共享判定类型。
// 隔离检查只做显式判定：允许就是允许，拒绝必须带明确原因，绝不静默放行、绝不抛未捕获异常。

export type IsolationCode =
  | 'ok'
  | 'unknown-room'
  | 'unknown-key'
  | 'unknown-action'
  | 'invalid-action'
  | 'not-visible'
  | 'invalid-value'
  | 'type-mismatch'
  | 'budget-exceeded'
  | 'spec-mismatch'
  | 'corrupt-draft'
  | 'no-scope'
  | 'memory-only';

export interface IsolationDecision {
  readonly ok: boolean;
  readonly code: IsolationCode;
  readonly addr: string;
  readonly key?: string;
  readonly reason: string;
}

export function allowed(addr: string, key?: string): IsolationDecision {
  return { ok: true, code: 'ok', addr, key, reason: 'allowed' };
}

export function denied(code: IsolationCode, addr: string, reason: string, key?: string): IsolationDecision {
  return { ok: false, code, addr, key, reason };
}
