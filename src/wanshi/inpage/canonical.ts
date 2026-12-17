// U05-FAST kernel · K3 桥接：生产 wanshi-composition 信封 → K3 Canonical Document 投影。
// 唯一内核收敛：这里不建第二套渲染/状态语义，只把正式表面语法投影成
// Canonical Document（version:1 + nodes + state）供 Session 校验与授权判定；
// 真正的渲染与业务校验仍走 genui/renderer 这一条正式链路。
// K3 键规则只认 ASCII（goodKey），生产状态键/意图名含中文（如「灵根」「落笔定命」），
// 投影时编码、回读时解码，编码可逆且不改生产语义。

import { activeStateLimits } from '../core/openOutputConfig';

type Dict = Record<string, unknown>;

export interface CanonicalNode {
  type: string;
  id?: string;
  props?: Dict;
  bind?: Dict;
  state?: Dict;
  children?: CanonicalNode[];
}
export interface CanonicalDocument {
  version: 1;
  nodes: CanonicalNode[];
  state: Dict;
}

const ASCII_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

/** K3 goodKey：ASCII 键且不含保留段。 */
export function isCanonicalKey(k: unknown): k is string {
  return typeof k === 'string' && ASCII_KEY.test(k) && !k.split('.').some(x => RESERVED.has(x));
}

/** 生产键 → Canonical 键：ASCII 合法键原样保留，其余 UTF-8 hex 编码（u 前缀）。 */
export function encodeKey(key: string): string {
  if (isCanonicalKey(key) && !/^u(?:[0-9a-f]{2})+$/.test(key)) return key;
  const bytes = new TextEncoder().encode(key);
  return 'u' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Canonical 键 → 生产键（encodeKey 的逆）。 */
export function decodeKey(key: string): string {
  if (!/^u(?:[0-9a-f]{2})+$/.test(key)) return key;
  const bytes = new Uint8Array((key.length - 1) / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(key.slice(1 + i * 2, 3 + i * 2), 16);
  return new TextDecoder().decode(bytes);
}

// 生产组件类型 → K3 注册类型名（展示/输入/动作语义对齐）；未列出的走 x- 前缀保留原名，
// 不丢节点、不发明语义。新增生产组件时在此登记映射即可，不改 Session。
const TYPE_MAP: Record<string, string> = {
  Container: 'surface', Column: 'stack', Row: 'row', Grid: 'grid', Card: 'surface',
  Text: 'text', Heading: 'text', Divider: 'rule', Badge: 'text', Value: 'metric',
  Button: 'action', Input: 'field', Textarea: 'field', Select: 'field',
  Radio: 'choice', Checkbox: 'choice', Segmented: 'choice', Slider: 'field',
  Progress: 'meter', Collapse: 'disclosure', Popup: 'disclosure', Carousel: 'switcher',
  Table: 'x-table', Chart: 'x-chart', Image: 'x-image', List: 'stack', Tabs: 'switcher',
};
export const canonicalType = (type: string): string => TYPE_MAP[type] ?? `x-${type.toLowerCase()}`;

const isRecord = (v: unknown): v is Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** 深拷贝为不可变快照（对齐 K3 Session 的 owned declaration snapshot）；拒绝函数/访问器/环。 */
function snapshot<T>(value: T, seen = new Set<object>(), depth = 0): T {
  if (depth > 64) throw Error('canonical snapshot too deep');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || value === undefined) return value;
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw Error('non-finite number in canonical snapshot'); return value; }
  if (typeof value !== 'object') throw Error('non-data value in canonical snapshot');
  if (seen.has(value as object)) throw Error('cyclic canonical snapshot');
  seen.add(value as object);
  let out: unknown;
  if (Array.isArray(value)) {
    out = value.map(v => snapshot(v, seen, depth + 1));
  } else {
    if (!isRecord(value)) throw Error('non-plain object in canonical snapshot');
    const rec: Dict = {};
    for (const k of Object.keys(value)) {
      const d = Object.getOwnPropertyDescriptor(value, k);
      if (!d || !Object.hasOwn(d, 'value')) throw Error('accessor in canonical snapshot');
      rec[k] = snapshot(d.value, seen, depth + 1);
    }
    out = rec;
  }
  seen.delete(value as object);
  return Object.freeze(out) as T;
}

function encodeExpression(expr: unknown): unknown {
  if (!isRecord(expr)) return expr;
  if (typeof expr.ref === 'string' && Object.keys(expr).length === 1) return { ref: encodeKey(expr.ref) };
  if (Array.isArray(expr.args)) return { ...expr, args: expr.args.map(encodeExpression) };
  return expr;
}
function encodeBind(bind: unknown): Dict | undefined {
  if (!isRecord(bind)) return undefined;
  const out: Dict = {};
  for (const [prop, b] of Object.entries(bind)) {
    if (isRecord(b) && typeof b.state === 'string') out[prop] = { state: encodeKey(b.state) };
    else if (isRecord(b) && Object.hasOwn(b, 'expression')) out[prop] = { expression: encodeExpression(b.expression) };
    else out[prop] = b;
  }
  return out;
}
function encodeState(state: unknown): Dict {
  if (!isRecord(state)) return {};
  const out: Dict = {};
  for (const [k, v] of Object.entries(state)) out[encodeKey(k)] = v;
  return out;
}
function projectNode(node: unknown): CanonicalNode {
  if (!isRecord(node) || typeof node.type !== 'string') throw Error('invalid node for canonical projection');
  const out: CanonicalNode = { type: canonicalType(node.type) };
  if (typeof node.id === 'string') out.id = encodeKey(node.id);
  if (isRecord(node.props)) {
    const props: Dict = { ...node.props };
    // 动作意图名编码进 Canonical（action 节点的 intent），生产 props 原样保留其余字段。
    if (isRecord(props.action) && props.action.type === 'submitIntent' && typeof props.action.value === 'string') {
      out.props = { ...props, intent: encodeKey(props.action.value) };
    } else out.props = props;
  }
  const bind = encodeBind(node.bind); if (bind) out.bind = bind;
  if (node.state !== undefined) out.state = encodeState(node.state);
  if (Array.isArray(node.children)) out.children = node.children.map(projectNode);
  return out;
}

/**
 * 生产信封 → Canonical Document（不可变快照）。
 * 信封形状不对直接抛错，由调用方 fail-closed 退原文，绝不静默修补语义。
 */
export function toCanonicalDocument(value: unknown): CanonicalDocument {
  if (!isRecord(value) || value.schema !== 'wanshi-composition' || value.version !== 1 || !isRecord(value.root)) {
    throw Error('invalid envelope for canonical projection');
  }
  const doc: CanonicalDocument = {
    version: 1,
    nodes: [projectNode(value.root)],
    state: encodeState(value.state),
  };
  return snapshot(doc);
}

export interface CanonicalValidation { count: number; ids: ReadonlySet<string>; intents: readonly string[] }

/** K3 侧校验：结构上限、id 唯一、键合法、动作意图齐全。返回解码后的意图清单。 */
export function validateCanonicalDocument(doc: CanonicalDocument): CanonicalValidation {
  if (!isRecord(doc) || doc.version !== 1 || !Array.isArray(doc.nodes) || doc.nodes.length === 0) throw Error('canonical document needs version:1 and nodes');
  // K3 归档单记录上限 180k 是存档分卷约束，不在此拒绝生产已合法的组合
  // （renderer 自身有节点/字符串上限）；此处只设防失控的硬顶，归档分卷归宿主。
  if (JSON.stringify(doc).length > 2000000) throw Error('canonical document too large');
  for (const k of Object.keys(doc.state ?? {})) if (!isCanonicalKey(k)) throw Error(`invalid canonical state key: ${k}`);
  let count = 0;
  const ids = new Set<string>();
  const intents: string[] = [];
  const walk = (n: CanonicalNode, depth: number): void => {
    const lim = activeStateLimits();
    if (++count > lim.maxCanonicalNodes || depth > lim.maxCanonicalDepth) throw Error('canonical structure too large or too deep');
    if (!isRecord(n) || typeof n.type !== 'string' || n.type.length === 0) throw Error('invalid canonical node');
    if (n.id !== undefined) {
      if (!isCanonicalKey(n.id) || ids.has(n.id)) throw Error(`invalid or duplicate canonical id: ${n.id}`);
      ids.add(n.id);
    }
    if (n.type === 'action' && isRecord(n.props) && isRecord(n.props.action) && n.props.action.type === 'submitIntent') {
      if (!isCanonicalKey(n.props.intent)) throw Error('canonical action missing intent');
      intents.push(decodeKey(n.props.intent as string));
    }
    for (const k of Object.keys(n.state ?? {})) if (!isCanonicalKey(k)) throw Error(`invalid canonical node state key: ${k}`);
    if (n.children !== undefined) {
      if (!Array.isArray(n.children)) throw Error('canonical children must be an array');
      n.children.forEach(c => walk(c, depth + 1));
    }
  };
  doc.nodes.forEach(n => walk(n, 1));
  return { count, ids, intents };
}
