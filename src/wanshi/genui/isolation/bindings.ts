// C15 · S3 渲染面隔离：节点绑定只经自己的门面读写，越级引用逐条给出明确判定。
// 本模块不碰 renderer 生产文件；它提供可单测的纯检查，接线点写在报告里。
import type { CompositionIndex } from '../state/scope';
import { COMPOSITION_LIMITS, type StateValue } from '../schema';
import { evaluateExpression } from '../binding';
import type { NodeView, RoomState } from './rooms';
import { explainAction, explainOwnership, type OwnershipReason } from './ownership';
import { allowed, denied, type IsolationDecision } from './types';

export interface ReferenceCheck {
  key: string;
  ok: boolean;
  owner?: string;
  reason: OwnershipReason;
}

export interface NodeBindingAudit {
  addr: string;
  ok: boolean;
  references: ReferenceCheck[];
  errors: string[];
}

export interface BindingRead {
  decision: IsolationDecision;
  value: StateValue;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** 收集表达式里所有 ref；深度受限、环形对象不递归。 */
export function collectExpressionRefs(expression: unknown): string[] {
  const refs: string[] = [];
  const seen = new WeakSet<object>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(value) || seen.has(value)) return;
    seen.add(value);
    if (typeof value.ref === 'string') refs.push(value.ref);
    if (Array.isArray(value.args)) for (const arg of value.args) visit(arg, depth + 1);
  };
  visit(expression, 1);
  return refs;
}

/** 检查一个节点的全部引用（bind.state / 表达式 ref / Button action）是否只向上解析。 */
export function auditNode(index: CompositionIndex, node: unknown): NodeBindingAudit {
  if (!record(node)) return { addr: '', ok: false, references: [], errors: ['node is not an object'] };
  const addr = index.addrOf.get(node);
  if (addr === undefined) return { addr: '', ok: false, references: [], errors: ['node is not indexed'] };
  const references: ReferenceCheck[] = [];
  const errors: string[] = [];
  const checkRef = (key: string): void => {
    const resolution = explainOwnership(index, addr, key);
    references.push({ key, ok: resolution.ok, owner: resolution.owner, reason: resolution.reason });
    if (!resolution.ok) errors.push(`${resolution.reason} reference '${key}' at ${addr}`);
  };
  if (node.bind !== undefined) {
    if (!record(node.bind)) errors.push('bind is not an object');
    else {
      for (const [prop, binding] of Object.entries(node.bind)) {
        if (!record(binding)) {
          errors.push(`binding '${prop}' is not an object`);
          continue;
        }
        const fields = Object.keys(binding);
        if (fields.length !== 1) {
          errors.push(`binding '${prop}' must have exactly one source`);
          continue;
        }
        if (fields[0] === 'state') {
          if (typeof binding.state !== 'string') errors.push(`binding '${prop}' has a non-string state key`);
          else checkRef(binding.state);
        } else if (fields[0] === 'expression') {
          for (const key of collectExpressionRefs(binding.expression)) checkRef(key);
        } else {
          errors.push(`binding '${prop}' has unknown source '${fields[0]}'`);
        }
      }
    }
  }
  const action = record(node.props) ? node.props.action : undefined;
  if (action !== undefined) {
    const ownership = explainAction(index, action);
    if (!ownership.ok) errors.push(`action ${ownership.reason}${ownership.key ? ` '${ownership.key}'` : ''}`);
  }
  return { addr, ok: errors.length === 0 && references.every(reference => reference.ok), references, errors };
}

/** 遍历整棵组合树，逐节点审计；环形或复用对象只访问一次。 */
export function auditTree(index: CompositionIndex, envelope: unknown): NodeBindingAudit[] {
  const audits: NodeBindingAudit[] = [];
  const seen = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (!record(node) || seen.has(node)) return;
    seen.add(node);
    audits.push(auditNode(index, node));
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
  };
  visit(record(envelope) ? envelope.root : undefined);
  return audits;
}

function bindingOf(node: unknown, prop: string): Record<string, unknown> | undefined {
  if (!record(node) || !record(node.bind)) return undefined;
  const binding = node.bind[prop];
  return record(binding) ? binding : undefined;
}

/** 通过节点门面读绑定；未知键或非法表达式返回拒绝而不是抛错。 */
export function readBindingIsolated(state: RoomState, node: unknown, prop: string, fallback: StateValue = null): BindingRead {
  const view: NodeView = state.viewFor(record(node) ? node : {});
  const binding = bindingOf(node, prop);
  if (!binding) return { decision: denied('unknown-key', view.addr, `no binding for '${prop}'`, prop), value: fallback };
  const fields = Object.keys(binding);
  if (fields.length === 1 && fields[0] === 'state' && typeof binding.state === 'string') {
    const result = view.attemptGet(binding.state);
    return { decision: result.decision, value: result.value ?? fallback };
  }
  if (fields.length === 1 && fields[0] === 'expression') {
    for (const key of collectExpressionRefs(binding.expression)) {
      const result = view.attemptGet(key);
      if (!result.decision.ok) return { decision: result.decision, value: fallback };
    }
    const scalarFallback =
      fallback === null || typeof fallback === 'string' || typeof fallback === 'number' || typeof fallback === 'boolean' ? fallback : null;
    return { decision: allowed(view.addr, prop), value: evaluateExpression(binding.expression, view, scalarFallback) };
  }
  return { decision: denied('invalid-action', view.addr, `binding '${prop}' is malformed`, prop), value: fallback };
}

/** 通过节点门面写绑定；只有 {state} 可写，表达式绑定永远只读。 */
export function writeBindingIsolated(state: RoomState, node: unknown, prop: string, value: unknown): IsolationDecision {
  const view: NodeView = state.viewFor(record(node) ? node : {});
  const binding = bindingOf(node, prop);
  if (!binding) return denied('unknown-key', view.addr, `no binding for '${prop}'`, prop);
  const fields = Object.keys(binding);
  if (fields.length !== 1 || fields[0] !== 'state' || typeof binding.state !== 'string') {
    return denied('not-visible', view.addr, `binding '${prop}' is not writable`, prop);
  }
  return view.attemptSet(binding.state, value);
}
