import { prepareStep, stepValue } from './actions/step';
// 节点级修剪 pass（2026-12-15 通宵 P0）：坏节点只剪自己，整树活下来。
// 位置：normalize 末尾、indexComposition 之前（renderer 入口再兜一遍直调方）。
// 三档处置：
//  - 展示档（未知 type / 纯展示叶子坏）：剪节点，有文字降级为 Text/Caption 保文字；
//  - 定量档（Metric/Gauge/FChart/DataGrid/Scene/Media/Image 等坏）：降级为可见只读
//    文本占位（label + 原始值摘录），不静默藏、不冒充已核验；
//  - 权威档（可写控件 / Button action / guard 坏）：只禁用该节点（占位或 disabled），
//    不杀整树；提交意图本身非法也只关该按钮，必需交互由提交门把关。
// 限额（节点数/深度/选项/长文）是防滥用不是语义门：截断/拍平，不整树拒。
// 模型无关、题材无关：只认注册表结构与通用语义，不认任何题材词、不加固定组件
// （占位是通用 Caption 文本呈现）。解析器只更宽容；guard/intent/事实的权威判定
// 不放松，只把处置粒度从整树降到节点。每次处置记 pruned 诊断（path/type/reason），
// 供 error feedback 定位。
import { component, definitions, WRITABLE_PROPS } from './fieldPolicy';
import { REQUIRED_PROPS, COMPOSITION_LIMITS, EXPRESSION_OPS, EXPRESSION_ARITY, STATE_KEY_PATTERN, type ComponentType } from './schema/composition';
import { ISOLATED_LEGACY_TYPES } from './schema/catalog';
import { coercePropValue, controlError, sanitizeControlProps, validField } from './fieldValidation';
import { prepareCells } from './binding/dataCells';
import { presentationExpression, readPresentationBinding } from './binding';
import type { LocalState } from './state';
import { isPlainRecord as record } from './objects';
import { isHostResultSlot } from './hostData';
import { activeStateLimits, isOpenOutput, sanitizeVisibleOutputText } from '../core/openOutputConfig';

type Rec = Record<string, unknown>;
export type PruneAction = 'pruned' | 'degraded' | 'disabled' | 'unwrapped' | 'truncated';
export interface PrunedNode { path: string; type: string; reason: string; action: PruneAction }
export interface PruneResult { pruned: PrunedNode[] }

const DISPLAY = new Set(['Text', 'Title', 'Caption', 'Label', 'Quote', 'Emphasis', 'Divider', 'Spacer', 'Glyph', 'Mark', 'Motif', 'Icon', 'Shape', 'StatusBadge', 'Swatch', 'Material', 'Inspect']);
const QUANTITATIVE = new Set(['Metric', 'Value', 'Gauge', 'Progress', 'Chart', 'FChart', 'DataGrid', 'Table', 'Scene', 'Media', 'Image']);
const CONTAINERS = new Set(['Container', 'Row', 'Column', 'Grid', 'Stack', 'Flow', 'ScrollArea', 'AspectRatio', 'Carousel', 'Collapse', 'List', 'Popup', 'Card', 'Switcher', 'Levels', 'Disclosure', 'Sequence', 'Overlay']);
const NODE_KEYS = new Set(['type', 'id', 'props', 'bind', 'children', 'state', 'when', 'derived', 'repeat']);
const validKey = (k: unknown): k is string => typeof k === 'string' && new RegExp(STATE_KEY_PATTERN).test(k) && !['__proto__', 'prototype', 'constructor'].includes(k);
const validStateValue = (v: unknown): boolean => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
  || (typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString)
  || (Array.isArray(v) && v.length <= COMPOSITION_LIMITS.maxOptions && v.every(x => typeof x === 'string' && x.length <= COMPOSITION_LIMITS.maxString));
const textOf = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
const excerpt = (v: unknown): string => {
  const s = typeof v === 'string' ? v : v === undefined ? '' : (() => { try { return JSON.stringify(v) ?? ''; } catch { return ''; } })();
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
};

interface Ctx {
  pruned: PrunedNode[];
  ids: Set<string>;
  seen: WeakSet<object>;
  count: number;
  keyCount: number;
  /** 信封 + 祖先房声明的初值（ref 向上解析口径，与 scope 索引一致）。 */
  scope: Map<string, unknown>;
  /** 信封 state 容器（metadata/ref 宽容时未声明引用自动补声明落这里）。 */
  autoState?: Rec;
  syntheticRefs: Set<string>;
  allowSyntheticState: boolean;
  creation?: boolean;
  beforeHostData?: boolean;
  /** 被清理的多余元数据原文（preserveMetadataAndRefs 时以 Caption 兄弟保全）。 */
  metaByNode: WeakMap<object, string[]>;
}

function diag(ctx: Ctx, path: string, type: string, reason: string, action: PruneAction): void {
  if (ctx.pruned.length < 200 && !ctx.pruned.some(d => d.path === path && d.type === type && d.reason === reason && d.action === action)) ctx.pruned.push({ path, type, reason, action });
}

/** 诊断元数据单源：内部存冻结副本，对外永远给拷贝。
 * 调用方改返回数组不得写回 spec（ref 泄漏），重复修剪合并去重不复活不丢失。 */
// Keep diagnostics off the wire tree. Non-enumerable own fields invalidate
// immutable presentation snapshots, and model data must not forge diagnostics.
const diagnostics = new WeakMap<object, readonly PrunedNode[]>();
function attachPruned(spec: Rec, fresh: PrunedNode[]): PrunedNode[] {
  const merged: PrunedNode[] = [];
  for (const d of [...prunedOf(spec), ...fresh]) {
    if (!merged.some(x => x.path === d.path && x.type === d.type && x.reason === d.reason && x.action === d.action)) merged.push({ ...d });
  }
  const capped = merged.slice(0, 200);
  if (capped.length) diagnostics.set(spec, capped);
  return capped.map(d => ({ ...d }));
}

/** 子树引用的 state 键（bind.state / 表达式 ref / when / action 写键）。 */
function referencedKeys(node: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 24 || !record(node)) return out;
  if (typeof node.ref === 'string') out.add(node.ref);
  if (record(node.bind)) for (const b of Object.values(node.bind)) if (record(b) && typeof b.state === 'string') out.add(b.state);
  const action = record(node.props) ? node.props.action : undefined;
  if (record(action)) {
    if (typeof action.key === 'string') out.add(action.key);
    for (const x of Array.isArray(action.set) ? action.set : [action.set]) if (record(x) && typeof x.key === 'string') out.add(x.key);
  }
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach(c => referencedKeys(c, out, depth + 1));
    else referencedKeys(v, out, depth + 1);
  }
  return out;
}

/** 子节点被提升出父节点时，父 state 声明随行：引用不悬空、不泄漏到兄弟作用域。 */
function stripCarried(node: Rec, lifted: Rec[]): void {
  const wrapper = lifted.length === 1 && record(lifted[0].state) ? lifted[0] : undefined;
  if (!wrapper || !record(node.state)) return;
  for (const k of Object.keys(wrapper.state as Rec)) delete node.state[k];
  if (!Object.keys(node.state).length) delete node.state;
}

function wrapLifted(children: Rec[], state: unknown, ownKeys: readonly string[]): Rec[] {
  if (!children.length || !ownKeys.length || !record(state)) return children;
  const refs = new Set<string>();
  children.forEach(c => referencedKeys(c, refs));
  const carried = ownKeys.filter(k => refs.has(k) && Object.hasOwn(state, k));
  if (!carried.length) return children;
  return [{ type: 'Column', state: Object.fromEntries(carried.map(k => [k, state[k]])), children }];
}

/** 共享子树引用（DAG）克隆成独立副本；真环断成 null 交修剪处置。 */
function cloneShared(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (!record(value) && !Array.isArray(value)) return value;
  if (seen.has(value as object)) return null;
  const out: Rec | unknown[] = Array.isArray(value) ? [] : {};
  seen.set(value as object, out);
  for (const [k, v] of Object.entries(value as Rec)) (out as Rec)[k] = cloneShared(v, seen);
  return out;
}

/** 表达式结构+引用检查；初值可求时顺带静态求值（除零等当场暴露）。 */
function expressionProblem(expr: unknown, ctx: Ctx, depth = 1, type = '', prop = '', hostRead?: {pending:boolean}): string | undefined {
  if (depth > COMPOSITION_LIMITS.maxExpressionDepth || !record(expr)) return 'invalid expression';
  const keys = Object.keys(expr);
  if (hostRead && keys.length === 1 && keys[0] === 'data' && typeof expr.data === 'string' &&
      expr.data.trim() && expr.data.length <= COMPOSITION_LIMITS.maxString) { hostRead.pending = true; return; }
  if (keys.length === 1 && keys[0] === 'literal') {
    const v = expr.literal;
    return v === null || typeof v==='string' || typeof v==='boolean' || (typeof v==='number'&&Number.isFinite(v)) ? undefined : 'invalid expression literal';
  }
  if (keys.length === 1 && keys[0] === 'ref') {
    return typeof expr.ref === 'string' && ctx.scope.has(expr.ref) ? undefined : `unknown reference: ${String(expr.ref)}`;
  }
  if (keys.length !== 2 || typeof expr.op !== 'string' || !(EXPRESSION_OPS as readonly string[]).includes(expr.op) || !Array.isArray(expr.args)) return 'invalid expression';
  const arity = EXPRESSION_ARITY[expr.op as typeof EXPRESSION_OPS[number]];
  if (typeof arity === 'number' ? expr.args.length !== arity : expr.args.length < arity.min) return 'invalid expression arity';
  for (const arg of expr.args) { const p = expressionProblem(arg, ctx, depth + 1, type, prop,hostRead); if (p) return p; }
  if(depth!==1 || hostRead?.pending)return undefined;
  // 静态可求（ref 初值都是标量）时真求一次：除零/类型错在此剪，不等渲染整树拒。
  const view = { has: (k: string) => ctx.scope.has(k), get: (k: string) => ctx.scope.get(k) as never, set: () => false, snapshot: () => ({}) };
  return presentationExpression(type,prop,expr,view).ok ? undefined : 'invalid expression value';
}

function placeholder(label: string, note: string): Rec {
  const text = label ? `${label}（${note}）` : note;
  return { type: 'Caption', props: { text: sanitizeVisibleOutputText(text, COMPOSITION_LIMITS.maxString) } };
}
/** metadata/ref 宽容：未声明引用自动补声明进信封 state，控件/表达式不因缺声明被判死。 */
function ensureRef(ctx: Ctx, path: string, type: string, key: unknown, fallback: unknown): boolean {
  if (!ctx.allowSyntheticState || !isOpenOutput('preserveMetadataAndRefs') || !validKey(key) || ctx.scope.has(key as string)) return false;
  if (!ctx.autoState) return false;
  ctx.autoState[key as string] = fallback;
  ctx.syntheticRefs.add(key as string);
  ctx.scope.set(key as string, fallback);
  diag(ctx, path, type, `auto-declared reference: ${String(key)}`, 'degraded');
  return true;
}
function collectExprRefs(expr: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 32 || !record(expr)) return out;
  if (Object.keys(expr).length === 1 && typeof expr.ref === 'string') out.push(expr.ref);
  if (Array.isArray(expr.args)) expr.args.forEach(a => collectExprRefs(a, out, depth + 1));
  return out;
}
function preserveMeta(ctx: Ctx, node: Rec, text: string): void {
  if (!isOpenOutput('preserveMetadataAndRefs') || !text.trim()) return;
  const list = ctx.metaByNode.get(node) ?? [];
  list.push(sanitizeVisibleOutputText(text, 240));
  ctx.metaByNode.set(node, list);
}

function labelOf(node: Rec): string {
  const p = record(node.props) ? node.props : {};
  for (const k of ['label', 'title', 'text', 'name', 'alt', 'caption']) { const s = textOf(p[k]).trim(); if (s) return s.slice(0, 80); }
  return '';
}

/** Only fallback copy on unregistered nodes is untrusted. Known Text/Title
 * literals and ordinary prose retain their original spelling. Never surface
 * raw diagnostics, object literals, protocol labels or hidden instructions. */
function unknownCopy(node: Rec): string {
  const props = record(node.props) ? node.props : {};
  for (const key of ['label', 'title', 'text', 'caption', 'alt', 'name']) {
    const text = textOf(props[key]).trim();
    if (!text || text === node.type || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(text)
        || /^(?:\{\s*"|\[\s*\{|\x60\x60\x60)|\bwanshi-(?:composition|ui)\b|[\[［【]\s*密\s*[\]］】]/iu.test(text)) continue;
    if (text === sanitizeVisibleOutputText(text, COMPOSITION_LIMITS.maxString)) return text;
  }
  return '';
}

/** 坏节点三档处置：返回替代节点数组（可含被提升的子节点）。 */
// Only genuinely transparent wrappers may be removed. A visibility gate,
// stateful navigation or repeat cannot be reconstructed by lifting its children.
const GUARD_KEYS = ['when', 'hidden', 'visible', 'disabled', 'enabled', 'open', 'repeat'];
const TRANSPARENT_LAYOUTS = new Set(['Container','Row','Column','Grid','Stack','Flow','Card','List','Sequence','ScrollArea','AspectRatio']);
function hasGuard(node: Rec): boolean {
  return [node, node.props, node.bind].some(v => record(v) && GUARD_KEYS.some(k => Object.hasOwn(v, k)));
}
function canLift(node: Rec): boolean {
  return !hasGuard(node) && !(record(node.props) && Object.hasOwn(node.props,'action')) && !(record(node.bind) && Object.keys(node.bind).length);
}

function dispose(ctx: Ctx, node: Rec, path: string, reason: string, rawChildren: Rec[], ownKeys: readonly string[] = []): Rec[] {
  const type = String(node.type);
  if (hasGuard(node)) { diag(ctx, path, type, reason + ' (guarded subtree)', 'pruned'); return Object.hasOwn(node,'when') || Object.hasOwn(node,'repeat') ? [] : [placeholder('', '部分界面暂不可用')]; }
  const children = canLift(node) && (!CONTAINERS.has(type) || TRANSPARENT_LAYOUTS.has(type)) ? wrapLifted(rawChildren, node.state, ownKeys) : [];
  if (QUANTITATIVE.has(type)) {
    diag(ctx, path, type, reason, 'degraded');
    const p = record(node.props) ? node.props : {};
    // Rows, chart series, expression objects and asset identifiers are
    // protocol data, never fallback copy. Preserve scalar readings only.
    if (type === 'Media') return [placeholder(labelOf(node), '音视频暂不可用'), ...children];
    const raw = type === 'DataGrid' || type === 'Table' || reason === 'invalid data expression'
      ? '' : excerpt(textOf(p.value ?? p.data ?? p.objects ?? p.asset ?? p.src));
    const label = labelOf(node);
    const head = label ? `${label}：${raw || '—'}` : raw;
    return [placeholder(head, '数据暂不可用'), ...children];
  }
  if (Object.hasOwn(WRITABLE_PROPS, type) || type === 'Button') {
    diag(ctx, path, type, reason, 'disabled');
    return [placeholder(labelOf(node) || type, '暂不可用'), ...children];
  }
  if (CONTAINERS.has(type) && children.length) {
    diag(ctx, path, type, reason, 'unwrapped');
    return children;
  }
  diag(ctx, path, type, reason, DISPLAY.has(type) ? 'pruned' : 'degraded');
  const label = labelOf(node);
  return [...(label && !DISPLAY.has(type) ? [placeholder(label, '暂不可用')] : []), ...children];
}

function truncateProp(ctx: Ctx, path: string, type: string, key: string, kind: unknown, value: unknown): unknown {
  const cap = COMPOSITION_LIMITS;
  if (typeof value === 'string' && value.length > cap.maxString) {
    diag(ctx, path, type, `truncated ${key} (${value.length} chars)`, 'truncated');
    return `${value.slice(0, cap.maxString - 1)}…`;
  }
  if (Array.isArray(value)) {
    const limit = kind === 'Option[]' || kind === 'string[]' ? cap.maxOptions
      : kind === 'Column[]' ? cap.maxColumns
      : kind === 'DataRow[]' ? cap.maxRows
      : kind === 'Series[]' ? cap.maxSeries : undefined;
    if (limit !== undefined && value.length > limit) {
      diag(ctx, path, type, `truncated ${key} (${value.length} items)`, 'truncated');
      if (type === 'Scene' && key === 'objects') {
        // objects 是 group/def…end 配对的结构序列：硬截尾会丢 end 留下未闭合组。
        // 从尾部删内容条目（保留 end 与开组条目），截到限额仍配平。
        const kept = [...value] as unknown[];
        while (kept.length > limit) {
          let idx = -1;
          for (let i = kept.length - 1; i >= 0; i--) {
            const entry = kept[i];
            if (typeof entry !== 'string' || (entry !== 'end' && !entry.startsWith('group') && !entry.startsWith('def,'))) { idx = i; break; }
          }
          if (idx < 0) break;
          kept.splice(idx, 1);
        }
        value = kept.slice(0, limit);
      } else {
        value = value.slice(0, limit);
      }
    }
    if (kind === 'Series[]') value = (value as Rec[]).map(row => record(row) && Array.isArray(row.values) && row.values.length > cap.maxOptions
      ? { ...row, values: row.values.slice(0, cap.maxOptions) } : row);
  }
  return value;
}

/**
 * 修剪一棵信封树（原地改，调用方传刚解析/刚克隆的树）。
 * 返回 pruned 诊断；由私有弱引用按 spec 关联，供下游反馈取用
 * （不进 JSON、不进校验的键集）。
 */
export function pruneCompositionSpec(spec: unknown, options: {allowSyntheticState?:boolean; creation?:boolean; beforeHostData?:boolean} = {}): PruneResult {
  const ctx: Ctx = { pruned: [], ids: new Set(), seen: new WeakSet(), count: 0, keyCount: 0, scope: new Map(), metaByNode: new WeakMap(), syntheticRefs: new Set(), allowSyntheticState: options.allowSyntheticState !== false };
  ctx.creation = options.creation;
  ctx.beforeHostData = options.beforeHostData;
  if (!record(spec)) return { pruned: ctx.pruned };
  // 信封 state：坏条目逐条丢，不整封拒。
  if (spec.state === undefined && ctx.allowSyntheticState && isOpenOutput('preserveMetadataAndRefs')) ctx.autoState = {};
  if (record(spec.state)) ctx.autoState = spec.state as Rec;
  if (spec.state !== undefined) {
    if (!record(spec.state)) { diag(ctx, 'root', 'state', 'invalid state container', 'pruned'); delete spec.state; }
    else {
      for (const [k, v] of Object.entries(spec.state)) {
        if (!validKey(k) || !validStateValue(v)) {
          if (validKey(k) && isOpenOutput('preserveMetadataAndRefs')) { spec.state[k] = sanitizeVisibleOutputText(v, 500); diag(ctx, 'root', 'state', `composite state preserved as text: ${k}`, 'degraded'); ctx.scope.set(k, spec.state[k]); }
          else { diag(ctx, 'root', 'state', `invalid state entry: ${k}`, 'pruned'); delete spec.state[k]; }
        }
        else if (++ctx.keyCount > activeStateLimits().maxKeysPerFence) { diag(ctx, 'root', 'state', `state key budget: ${k}`, 'truncated'); delete spec.state[k]; }
        else ctx.scope.set(k, v);
      }
    }
  }
  // root 写成数组/字符串：收成 Column/Text，兄弟一个不丢。
  if (Array.isArray(spec.root)) {
    diag(ctx, 'root', 'root', 'root is array', 'degraded');
    spec.root = { type: 'Column', children: spec.root };
  } else if (typeof spec.root === 'string' || typeof spec.root === 'number') {
    diag(ctx, 'root', 'root', 'root is scalar', 'degraded');
    spec.root = { type: 'Text', props: { text: String(spec.root) } };
  }
  if (!record(spec.root)) {
    diag(ctx, 'root', 'root', 'invalid root', 'pruned');
    spec.root = { type: 'Column', children: [] };
  }
  // 信封层 guard（when/hidden/disabled 等误放顶层）：语义不确定，整封 fail-closed。
  const envelopeGuard = Object.keys(spec).find(k => ['when', 'hidden', 'visible', 'disabled', 'enabled', 'repeat', 'bind'].includes(k));
  if (envelopeGuard) {
    diag(ctx, 'root', 'root', `unresolved envelope guard: ${envelopeGuard}`, 'pruned');
    spec.root = { type: 'Column', children: [] };
    return { pruned: attachPruned(spec, ctx.pruned) };
  }
  const roots = walk(ctx, spec.root, 'root', 1, []);
  if (spec.state === undefined && ctx.syntheticRefs.size) spec.state = ctx.autoState;
  spec.root = roots.length === 1 ? roots[0] : { type: 'Column', props: { gap: 2 }, children: roots };
  return { pruned: attachPruned(spec, ctx.pruned) };
}

/** 取修剪诊断（只返回私有记录的拷贝）。 */
export function prunedOf(spec: unknown): PrunedNode[] {
  return record(spec) ? diagnostics.get(spec)?.map(d => ({ ...d })) ?? [] : [];
}

/** 登记本节点 state 声明进作用域，返回自有键；坏条目逐条丢。 */
function registerState(ctx: Ctx, node: Rec, path: string, type: string): string[] {
  const ownKeys: string[] = [];
  if (node.state === undefined) return ownKeys;
  if (!record(node.state)) { diag(ctx, path, type, 'invalid state container', 'pruned'); delete node.state; return ownKeys; }
  for (const [k, v] of Object.entries(node.state)) {
    if (!validKey(k) || !validStateValue(v)) {
      if (validKey(k) && isOpenOutput('preserveMetadataAndRefs') && !ctx.scope.has(k)) { node.state[k] = sanitizeVisibleOutputText(v, 500); diag(ctx, path, type, `composite state preserved as text: ${k}`, 'degraded'); ctx.scope.set(k, node.state[k]); ownKeys.push(k); }
      else { diag(ctx, path, type, `invalid state entry: ${k}`, 'pruned'); if (validKey(k)) preserveMeta(ctx, node, `${k}: ${excerpt(v)}`); delete node.state[k]; }
    }
    else if (ctx.scope.has(k)) { diag(ctx, path, type, `state declaration conflicts with ancestor: ${k}`, 'pruned'); preserveMeta(ctx, node, `${k}: ${excerpt(v)}`); delete node.state[k]; }
    else if (ownKeys.length >= activeStateLimits().maxKeysPerRoom || ++ctx.keyCount > activeStateLimits().maxKeysPerFence) { diag(ctx, path, type, `state key budget: ${k}`, 'truncated'); preserveMeta(ctx, node, `${k}: ${excerpt(v)}`); delete node.state[k]; }
    else { ctx.scope.set(k, v); ownKeys.push(k); }
  }
  if (!Object.keys(node.state).length) delete node.state;
  return ownKeys;
}

function walk(ctx: Ctx, raw: unknown, path: string, depth: number, ancestors: string[], insideUnknown = false): Rec[] {
  // 裸标量/坏子节点：文字保住，其余剪掉，兄弟不受影响。
  if (typeof raw === 'string' || typeof raw === 'number') {
    return String(raw).trim() ? [{ type: 'Text', props: { text: String(raw).slice(0, COMPOSITION_LIMITS.maxString) } }] : [];
  }
  if (!record(raw) || typeof raw.type !== 'string') {
    diag(ctx, path, typeof raw === 'object' && raw !== null ? 'node' : String(raw), 'invalid node', isOpenOutput('degradeUnknownTypes') ? 'degraded' : 'pruned');
    if (isOpenOutput('degradeUnknownTypes') && record(raw)) {
      if (hasGuard(raw)) return [];
      const label = unknownCopy(raw);
      if (label) return [placeholder(label, '暂不可用')];
    }
    return [];
  }
  let node = raw;
  if (ctx.seen.has(raw)) {
    const cloned = cloneShared(raw);
    if (!record(cloned) || typeof cloned.type !== 'string') { diag(ctx, path, raw.type, 'circular reference', 'pruned'); return []; }
    diag(ctx, path, raw.type, 'shared reference cloned', 'degraded');
    node = cloned;
  }
  ctx.seen.add(node);
  const type = node.type as string;
  const entry = component(type);
  // An unknown parent has no trusted visibility, state or action semantics.
  // Salvage self-contained display only; never promote a descendant's
  // interaction or host confirmation into the surrounding valid scope.
  if (insideUnknown && entry) {
    const props = record(node.props) ? node.props : {};
    const interactiveScene = type === 'Scene' &&
      ['params','handles','signals','tracks','mesh3d','ink','lens','spots','wipe','brush'].some(key => Object.hasOwn(props, key));
    if (entry.actions.length || hasGuard(node) || node.bind !== undefined || node.state !== undefined ||
        node.derived !== undefined || Object.hasOwn(props, 'action') || interactiveScene || type === 'Media') {
      diag(ctx, path, type, 'interactive or scoped child of unknown component', 'pruned');
      return [];
    }
  }

  // 节点预算：超限剪尾部展示节点；控件/按钮优先保留（提交分支不陪葬）。
  ctx.count++;
  const authoritative = (Object.hasOwn(WRITABLE_PROPS, type) &&
    (type !== 'FChart' || record(node.bind) && Object.hasOwn(node.bind,'value'))) || type === 'Button';
  if (ctx.count > COMPOSITION_LIMITS.maxNodes && !authoritative) {
    diag(ctx, path, type, `node budget exceeded (${COMPOSITION_LIMITS.maxNodes})`, 'truncated');
    return [];
  }
  if (ctx.count > COMPOSITION_LIMITS.maxNodes + 40) {
    diag(ctx, path, type, 'node budget exceeded (hard)', 'truncated');
    return [];
  }
  // 超深度：到上限层的容器直接拍平（后代提升到本层），叶子剪掉。
  // 在 depth==maxDepth 就拍平，保证提升后的节点实际深度仍 ≤ 上限。
  if (depth >= COMPOSITION_LIMITS.maxDepth && Array.isArray(node.children) && node.children.length && CONTAINERS.has(type)) {
    if (!TRANSPARENT_LAYOUTS.has(type) || !canLift(node)) { diag(ctx,path,type,'depth exceeded at guarded or behavioral wrapper','pruned'); return []; }
    diag(ctx, path, type, `depth exceeded (${COMPOSITION_LIMITS.maxDepth}), flattened`, 'unwrapped');
    const flatKeys = registerState(ctx, node, path, type);
    const flat = node.children.flatMap((c, i) => walk(ctx, c, `${path}.children[${i}]`, depth, ancestors, insideUnknown));
    for (const k of flatKeys) ctx.scope.delete(k);
    return wrapLifted(flat, node.state, flatKeys);
  }
  if (depth > COMPOSITION_LIMITS.maxDepth) {
    diag(ctx, path, type, `depth exceeded (${COMPOSITION_LIMITS.maxDepth})`, 'pruned');
    return [];
  }

  // 未知 type：只找能独立阅读的内容，不继承未知外壳的状态房或动作权。
  if (!entry) {
    if (!canLift(node)) { diag(ctx,path,type,'unknown type with guard or binding','pruned'); return []; }
    const kids = Array.isArray(node.children)
      ? node.children.flatMap((c, i) => walk(ctx, c, `${path}.children[${i}]`, depth + 1, ancestors, true)) : [];
    const label = unknownCopy(node);
    if (!label && kids.length && (node.props === undefined || (record(node.props) && !Object.keys(node.props).length))) {
      diag(ctx, path, type, "unknown type: " + type, 'unwrapped');
      return kids;
    }
    if (isOpenOutput('degradeUnknownTypes')) {
      diag(ctx, path, type, `unknown type: ${type}`, 'degraded');
      // 有干净文字保成 Text；否则通用占位，类型只保留在诊断里。
      // 不可信文字仅显示通用提示，原始诊断只留在排错记录。
      if (label) {
        return [{ type: 'Text', props: { text: label } }, ...kids];
      }
      const note = placeholder('', '部分界面暂不可用');
      return [note, ...kids];
    }
    diag(ctx, path, type, `unknown type: ${type}`, kids.length ? 'unwrapped' : label ? 'degraded' : 'pruned');
    return [...(label && !kids.length ? [{ type: 'Text', props: { text: label } }] : []), ...kids];
  }

  // guard 别名误放（props/bind/节点键里的 hidden/when/disabled 等且非本组件合法 prop）：
  // 丢 guard 会把本应隐藏/禁用的分支放行，整支 fail-closed 剪掉，兄弟不受影响。
  const defs0 = definitions(type) ?? {};
  const guardIn = (o: unknown): string | undefined => record(o)
    ? Object.keys(o).find(k => GUARD_KEYS.includes(k) && !Object.hasOwn(defs0, k))
    : undefined;
  const guardKey = Object.keys(node).find(k => ['disabled', 'hidden', 'visible', 'enabled', 'open'].includes(k) && !NODE_KEYS.has(k))
    ?? guardIn(node.props) ?? guardIn(node.bind);
  const guardConflict = record(node.props) && record(node.bind) && GUARD_KEYS.some(k => Object.hasOwn(node.props as Rec,k) && Object.hasOwn(node.bind as Rec,k));
  // Row gating must stay bound to one declared column. Dropping a broken
  // predicate would expose every row. Dynamic tests live in the cells, not in the key.
  if ((type==='DataGrid' || type==='Table') && (Object.hasOwn(node,'filterBy') || record(node.bind) && Object.hasOwn(node.bind,'filterBy') ||
      record(node.props) && Object.hasOwn(node.props,'filterBy') && typeof node.props.filterBy!=='string')) {
    diag(ctx,path,type,'unresolved row condition','pruned'); return [];
  }
  if (guardKey || guardConflict) {
    diag(ctx, path, type, `unresolved guard: ${guardKey ?? "conflicting guard"}`, 'pruned');
    return [];
  }
  // 节点多余键：放开时原文保全为可见注记（metadata 宽容），严格时丢弃。
  for (const k of Object.keys(node)) if (!NODE_KEYS.has(k)) {
    diag(ctx, path, type, `dropped unknown node key: ${k}`, isOpenOutput('preserveMetadataAndRefs') ? 'degraded' : 'pruned');
    preserveMeta(ctx, node, `${k}: ${excerpt(node[k])}`);
    delete node[k];
  }
  // id 非法（带空格等）：清洗而非整树拒；重名加后缀。
  if (node.id !== undefined) {
    let id = typeof node.id === 'string' ? node.id.replace(/[^\w\-一-鿿.]/g, '-').replace(/^-+|-+$/g, '') : '';
    if (!id || !validKey(id.split('.')[0])) { diag(ctx, path, type, `invalid id: ${String(node.id)}`, 'pruned'); delete node.id; }
    else {
      if (id !== node.id) diag(ctx, path, type, `sanitized id: ${String(node.id)} -> ${id}`, 'degraded');
      if (ctx.ids.has(id)) { let i = 2; while (ctx.ids.has(`${id}-${i}`)) i++; diag(ctx, path, type, `duplicate id: ${id}`, 'degraded'); id = `${id}-${i}`; }
      ctx.ids.add(id); node.id = id;
    }
  }
  // 本节点 state 声明：坏条目/与祖先冲突/超限逐条丢，引用改走祖先或后续修剪。
  const ownKeys = registerState(ctx, node, path, type);
  const finish = (out: Rec[]): Rec[] => { for (const k of ownKeys) ctx.scope.delete(k); return out; };

  // when 引未知键/求值坏：整支剪（隐藏语义不确定时剪比显安全，且不造假）。
  if (node.when !== undefined) {
    const refs = collectExprRefs(node.when);
    const problem = refs.some(r => ctx.syntheticRefs.has(r)) ? 'synthetic guard reference' : expressionProblem(node.when, ctx, 1, type, 'when');
    if (problem) { diag(ctx, path, type, `invalid when (${problem})`, 'pruned'); return finish([]); }
  }

  // children 形状收敛：字符串→Text 子节点，单对象→数组，其余丢弃。
  let rawChildren: unknown[] = [];
  if (node.children !== undefined) {
    if (typeof node.children === 'string' || typeof node.children === 'number') {
      diag(ctx, path, type, 'children is scalar', 'degraded');
      rawChildren = [{ type: 'Text', props: { text: String(node.children) } }];
    } else if (record(node.children)) rawChildren = [node.children];
    else if (Array.isArray(node.children)) rawChildren = node.children;
    else diag(ctx, path, type, 'invalid children', 'pruned');
    delete node.children;
  }
  const childAncestors = [...ancestors, type];
  if (!entry.children && !canLift(node)) rawChildren = [];
  let children = rawChildren.flatMap((c, i) => walk(ctx, c, `${path}.children[${i}]`, depth + 1, childAncestors, insideUnknown));

  // 叶子带 children：提升为兄弟，不整树拒。
  if (!entry.children && children.length) {
    diag(ctx, path, type, 'unexpected leaf children, lifted', 'unwrapped');
    const lifted = wrapLifted(children, node.state, ownKeys); stripCarried(node, lifted); children = [];
    const self = finishNode(ctx, node, path, depth, ancestors, [], ownKeys);
    return finish([...self, ...lifted]);
  }
  // Button 里放控件：控件提升到 Button 旁（Button 只留 Text/Glyph/Icon 子项）。
  if (type === 'Button' && children.length) {
    const kept = children.filter(c => ['Text', 'Glyph', 'Icon'].includes(String(c.type)));
    const lifted = children.filter(c => !kept.includes(c));
    if (lifted.length) {
      diag(ctx, path, type, 'interactive child cannot escape Button', 'pruned');
      const self = finishNode(ctx, node, path, depth, ancestors, kept.slice(0, 2), ownKeys);
      return finish(self);
    }
    children = kept.slice(0, 2);
  }
  // 非容器递归嵌套（如 Switcher 套 Switcher 已是容器；叶子递归已被上面提升）。
  if (ancestors.includes(type) && !CONTAINERS.has(type)) {
    return finish(dispose(ctx, node, path, `recursive nesting: ${type}`, children, ownKeys));
  }
  return finish(finishNode(ctx, node, path, depth, ancestors, children, ownKeys));
}

function finishNode(ctx: Ctx, node: Rec, path: string, depth: number, ancestors: string[], children: Rec[], ownKeys: readonly string[] = []): Rec[] {
  const type = node.type as ComponentType;
  const defs = definitions(type) ?? {};
  // 隔离旧件 live：Image 无等价映射→alt 文本占位；Table→DataGrid 直改名；
  // 其余旧件 normalize 已转新原语，直调渲染时在此降级占位不整树拒。
  const legacy = ISOLATED_LEGACY_TYPES[type];
  if (legacy) {
    if (type === 'Table') { node.type = 'DataGrid'; diag(ctx, path, type, 'legacy Table -> DataGrid', 'degraded'); }
    else if (type === 'Image') return dispose(ctx, node, path, 'legacy isolated: Image -> Media', children, ownKeys);
    else if (!['Value', 'Progress', 'Chart', 'Card', 'Popup', 'Segmented', 'Collapse', 'List', 'StatusBadge', 'Icon', 'Shape', 'Carousel'].includes(type)) {
      return dispose(ctx, node, path, `legacy isolated: ${type} -> ${legacy}`, children, ownKeys);
    }
    // 上列旧件在 normalize 转换后不会到达此处；直调时保留原样交渲染器兼容路径。
  }
  const effType = node.type as ComponentType;
  const effDefs = definitions(effType) ?? defs;

  // props 形状与逐项校验：未知 prop 丢、长文/长表截断、坏的可选 prop 丢、
  // 坏的必填 prop → 节点坏（按档处置）。
  let props: Rec = record(node.props) ? node.props : {};
  if (node.props !== undefined && !record(node.props)) {
    diag(ctx, path, effType, 'invalid props', 'degraded');
    props = typeof node.props === 'string' && 'text' in effDefs ? { text: node.props } : {};
  }
  let bad: string | undefined;
  for (const key of Object.keys(props)) {
    if (!Object.hasOwn(effDefs, key)) { diag(ctx, path, effType, `dropped unknown prop: ${key}`, isOpenOutput('preserveMetadataAndRefs') ? 'degraded' : 'pruned'); preserveMeta(ctx, node, `${key}: ${excerpt(props[key])}`); delete props[key]; continue; }
    props[key] = truncateProp(ctx, path, effType, key, effDefs[key], coercePropValue(effDefs[key], props[key]));
  }
  sanitizeControlProps(effType, props);

  // bind 逐项校验：坏绑定只处置本节点；guard 绑定坏→禁用该节点（fail-closed 到节点）。
  const bind: Rec = record(node.bind) ? node.bind : {};
  const hostExpressions = new Set<string>();
  const writer = WRITABLE_PROPS[effType];
  const mayReadHost = (key:string) => ctx.beforeHostData && isHostResultSlot(effType,key) && (!writer || !Object.hasOwn(bind,writer));
  if (node.bind !== undefined && !record(node.bind)) { diag(ctx, path, effType, 'invalid bind', 'pruned'); delete node.bind; }
  for (const [key, rawBinding] of Object.entries(bind)) {
    const dropBind = (reason: string) => {
      diag(ctx, path, effType, reason, key === 'disabled' ? 'disabled' : 'pruned');
      delete bind[key];
      if (key === 'disabled' && 'disabled' in effDefs) props.disabled = true;
    };
    if (effType === 'Scene' && key === 'mesh3d') { dropBind('literal geometry only'); continue; }
    if (!Object.hasOwn(effDefs, key) || key === 'action') { preserveMeta(ctx, node, `${key}: ${excerpt(rawBinding)}`); dropBind(`dropped unknown binding: ${key}`); continue; }
    if (!record(rawBinding) || Object.keys(rawBinding).length !== 1) { dropBind(`invalid binding: ${key}`); continue; }
    // A chart is a readout unless the live wire explicitly linked a blank
    // declared local string. Never infer an input key from plot data or a label.
    if (effType === 'FChart' && key === 'value' &&
        (ctx.creation || props.kind !== 'network' || typeof rawBinding.state !== 'string' || rawBinding.state === '行动' ||
          ctx.syntheticRefs.has(rawBinding.state) || ctx.scope.get(rawBinding.state) !== '')) {
      delete props.value;
      dropBind('chart selection requires a blank declared local string');
      continue;
    }
    // 只有纯 ref 可无损地还原为直接绑定，公式、常量和派生结果不能反推写入目标。
    const writable = WRITABLE_PROPS[effType] === key;
    const expr = rawBinding.expression;
    let binding = rawBinding;
    if (writable && record(expr) && Object.keys(expr).length === 1 && typeof expr.ref === 'string' &&
        (isOpenOutput('degradeExpressions') || isOpenOutput('preserveMetadataAndRefs'))) {
      binding = { state: expr.ref };
      bind[key] = binding;
      diag(ctx, path, effType, 'direct reference converted to state binding', 'degraded');
    }
    if (Object.hasOwn(binding, 'data')) continue; // 宿主数据绑定，展开在宿主边界，不在此判
    if (Object.hasOwn(binding, 'state')) {
      if (key === 'disabled' && (typeof binding.state !== 'string' || ctx.syntheticRefs.has(binding.state) || !ctx.scope.has(binding.state) || typeof ctx.scope.get(binding.state) !== 'boolean')) { dropBind('unresolved disabled state'); continue; }
      // 已声明的别名合法；只有字段名与写入目标一致，才可补齐遗漏的声明。
      if (writable && key === 'value' && binding.state !== props.name &&
        (typeof binding.state !== 'string' || !ctx.scope.has(binding.state) || ctx.syntheticRefs.has(binding.state))) {
        bad ??= 'ambiguous writable reference';
        continue;
      }
      if (writable && typeof binding.state === 'string' && !ctx.scope.has(binding.state)) {
        ensureRef(ctx, path, effType, binding.state, effType === 'Checkbox' ? [] : effType==='Slider'&&typeof props.min==='number'?props.min:typeof props[key] !== 'undefined' ? props[key] : '');
      }
      if (typeof binding.state !== 'string' || !ctx.scope.has(binding.state)) {
        // 可写/定量节点引未知键：整节点按档处置；展示可选绑定只丢绑定。
        if (WRITABLE_PROPS[effType] === key || QUANTITATIVE.has(effType)) bad ??= `unknown reference: ${String(binding.state)}`;
        else dropBind(`unknown reference: ${String(binding.state)}`);
      }
      continue;
    }
    if (Object.hasOwn(binding, 'expression')) {
      if (writable) {
        bad ??= `read-only expression on writable prop: ${key}`; continue;
      }
      const refs = collectExprRefs(binding.expression);
      const request = mayReadHost(key) && key === 'value' && (effType === 'Metric' || effType === 'Value') ? {pending:false} : undefined;
      const problem = key === 'disabled' && refs.some(r => ctx.syntheticRefs.has(r)) ? 'synthetic guard reference' : expressionProblem(binding.expression, ctx, 1, effType, key,request);
      if (!problem && request?.pending) hostExpressions.add(key);
      if (problem) {
        if (key !== 'disabled' && isOpenOutput('degradeExpressions') && !QUANTITATIVE.has(effType) && WRITABLE_PROPS[effType]!==key && !['number','boolean','Action'].includes(String(effDefs[key])) && !['open','index','visible','hidden','enabled'].includes(key)) {
          // Only presentation text may use a visible placeholder. No invented numeric facts or control bounds.
          delete bind[key];
          if (props[key] === undefined && ['string','string|number'].includes(String(effDefs[key]))) props[key] = '—';
          diag(ctx, path, effType, `expression degraded to fallback: ${key} (${problem})`, 'degraded');
        }
        else if (key === 'disabled' || QUANTITATIVE.has(effType) || (REQUIRED_PROPS[effType] ?? []).includes(key)) bad ??= `invalid expression: ${key} (${problem})`;
        else dropBind(`invalid expression: ${key} (${problem})`);
      }
      continue;
    }
    dropBind(`invalid binding: ${key}`);
  }
  // 与 inspectCreation 一致：创角答案只从同名信封字段取得，不能给玩家一个能拖却提交不了的控件。
  if (ctx.creation && effType !== 'FChart' && WRITABLE_PROPS[effType] === 'value' &&
      (!record(bind.value) || typeof props.name !== 'string' || bind.value.state !== props.name ||
       !ctx.autoState || !Object.hasOwn(ctx.autoState, props.name))) bad ??= 'unbound creation field';
  if (Object.keys(bind).length) node.bind = bind; else delete node.bind;

  // 必填与 prop 合法性（绑定值用初值代入核对，与校验层同口径）。
  const resolved: Rec = { ...props };
  const view:LocalState={has:k=>ctx.scope.has(k),get:k=>ctx.scope.get(k) as never,set:()=>false,snapshot:()=>({})};
  for (const [key, binding] of Object.entries(bind)) {
    if (record(binding) && typeof binding.state === 'string' && ctx.scope.has(binding.state)) resolved[key] = readPresentationBinding(effType,key,binding,view);
    else if (!hostExpressions.has(key) && record(binding) && 'expression' in binding) {
      const r = presentationExpression(effType,key,binding.expression,view);
      if (r.ok) resolved[key] = r.value;
    }
  }
  const cells = prepareCells(effType, props);
  if (cells === null || cells && (Object.hasOwn(bind, cells.field) ||
      cells.dependencies.some(key => !ctx.scope.has(key) || ctx.syntheticRefs.has(key) || Array.isArray(ctx.scope.get(key))))) {
    bad ??= 'invalid data expression';
  }
  for (const key of Object.keys(resolved)) {
    resolved[key] = coercePropValue(effDefs[key], resolved[key]);
    if (Object.hasOwn(effDefs, key) && !validField(effDefs[key], resolved[key], record, key === cells?.field)) {
      if ((REQUIRED_PROPS[effType] ?? []).includes(key) || ['disabled', 'hidden', 'visible', 'enabled', 'open','filterBy'].includes(key)) bad ??= `invalid guard prop: ${effType}.${key}`;
      else { diag(ctx, path, effType, `dropped invalid prop: ${key}`, 'pruned'); delete props[key]; delete resolved[key]; }
    }
  }
  let waitsForHost = false;
  for (const key of REQUIRED_PROPS[effType] ?? []) {
    if (Object.hasOwn(resolved,key)) continue;
    const source = bind[key];
    if (hostExpressions.has(key) || (mayReadHost(key) && record(source) && Object.keys(source).length === 1 &&
        typeof source.data === 'string' && source.data.trim() && source.data.length <= COMPOSITION_LIMITS.maxString)) {
      waitsForHost = true; // Expansion + final prune and validators still required.
      continue;
    }
    bad ??= `missing required prop: ${effType}.${key}`;
  }
  // Button action 引用未声明键/类型不符：只关该按钮。
  if (effType === 'Button' && record(props.action)) {
    const a = props.action;
    const step = a.type === 'updateLocalState' && Object.hasOwn(a, 'set');
    if (step) {
      const plan = prepareStep(a);
      if (!plan || ctx.creation || plan.some(({key,formula}) => !stepValue(ctx.scope.get(key))
          || ctx.syntheticRefs.has(key) || formula.dependencies.some(d => !ctx.scope.has(d) || ctx.syntheticRefs.has(d) || Array.isArray(ctx.scope.get(d))))) {
        bad ??= 'invalid local step';
      }
    }
    const write = a.type === 'updateLocalState' && !step ? a : a.type === 'submitIntent' && record(a.set) ? a.set : undefined;
    if (write) {
      if (typeof write.key === 'string' && !ctx.scope.has(write.key)) ensureRef(ctx, path, effType, write.key, Array.isArray(write.value) ? [] : typeof write.value === 'number' ? 0 : typeof write.value === 'boolean' ? false : '');
      const declared = typeof write.key === 'string' ? ctx.scope.get(write.key) : undefined;
      if (typeof write.key !== 'string' || !ctx.scope.has(write.key)
        || (Array.isArray(declared) ? !Array.isArray(write.value) : typeof declared !== typeof write.value || (declared === null) !== (write.value === null))) {
        bad ??= `invalid action state: Button.${String(write.key)}`;
      }
    }
  }
  // 表格行宽补齐/截断、图表标签对齐：确定性修复优先于处置。
  if (!bad && (effType === 'DataGrid' || effType === 'Table') && Array.isArray(resolved.columns) && Array.isArray(resolved.rows)) {
    const cols = (resolved.columns as Rec[]).map(c => String(c.key));
    props.rows = (resolved.rows as unknown[]).map(row => {
      const r = record(row) ? row : {};
      return Object.fromEntries(cols.map(k => [k, r[k] === undefined ? '' : r[k]]));
    });
    resolved.rows = props.rows;
  }
  if (!bad && !waitsForHost) {
    try {
      const problem = controlError(effType, resolved, 'render');
      // Keep a blocked, well-formed bound choice as a writer, not a
      // constant. Dropping it makes its unchosen author preset a real number.
      if (problem === 'no enabled options' && !ctx.creation &&
          (effType === 'Radio' || effType === 'Select' || effType === 'Segmented') &&
          record(bind.value) && typeof bind.value.state === 'string' &&
          !Object.hasOwn(bind,'options') && !Object.hasOwn(bind,'disabled') &&
          Array.isArray(props.options) && props.options.length) {
        props.disabled = true;
        diag(ctx,path,effType,problem,'disabled');
      } else if (problem) bad = `${problem}: ${effType}`;
    } catch { bad = `invalid control: ${effType}`; }
  }
  const metaNotes = (hasGuard(node) ? [] : ctx.metaByNode.get(node) ?? []).map(t => placeholder(t, '原文保留'));
  if (bad) return [...dispose(ctx, { ...node, props }, path, bad, children, ownKeys), ...metaNotes];

  node.props = props;
  if (!Object.keys(props).length) delete node.props;
  if (children.length) node.children = children; else delete node.children;
  void depth; void ancestors;
  return [node, ...metaNotes];
}
