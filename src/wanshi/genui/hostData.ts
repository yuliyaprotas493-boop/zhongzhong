// GenUI 组合语言扩展（契约顺序 when→derived→repeat→DataRef）：repeat 集合渲染 +
// DataRef 宿主数据引用。与 derived 同路子：在宿主边界展开成普通节点，渲染器/校验/
// 授权层零改动。展开只产字面 props 与本地 state 初值，不产新动作、不授新意图
// （零授权）；DataRef 只读，写不回宿主数据。
//
// 语法（协议教学同口径）：
// - bind {"value":{"data":"stats.wealth"}}：宿主可见事实路径，只读展示；
//   可写 prop（Slider/Radio 等 value）转为以宿主值为初值的本地 state 绑定，
//   玩家改的是本地草稿，不是宿主数据。
// - 节点 "repeat":"dash.items"：节点本身作模板按集合逐项克隆，模板内
//   bind {"text":{"data":".name"}} 引当前项字段，{data:"."} 引整项（标量集合）。
// - 模板内引用的信封 state 键逐项改名 键-序号 并逐项播种初值（每项一份草稿）；
//   节点自带 state（房状态）靠克隆后的房间隔离，不改名。
// - 跨项聚合：树外表达式（derived 内联后同形）引模板数值键原键，展开期改写为
//   逐项键的 sum（嵌套 repeat 取叶键、空集合为 literal 0）；模板内引用已逐项
//   改名，不聚合。非数值键不聚合、原键保留（sum 字符串必整树拒绝，不误伤）。
//   树外引模板数据字段名（如 derived sum(ref val)，量跑实测写法）改写为逐项
//   数值合计字面量；state 同名键优先，隐藏字段不收集。
// - 逐项加权聚合（数量×单价）：树外 multiply 的两个以上因子都是逐项向量
//   （模板 state 键 / 模板数据字段名 / {data:".字段"} 叶子，或其逐项运算式）
//   时改写为逐项乘积再 sum（点积），不再误算成「合计×合计」；divide 向量/向量
//   同理逐项相除再 sum；min/max 单向量因子取逐项极值。向量×标量仍是合计×标量。
//   表达式内 {data:".字段"} 叶子在模板内逐项落字面量（模板小计 derived
//   multiply(ref 数量,{data:".price"}) 内联后树外引用即点积、模板内引用逐项算）。
//
// 安全：路径段与展开值双层剔除 hidden/private/secret/幕后/隐藏 字段（生产调用方
// 传 visibleFacts 已过滤一层，这里再滤一层，传原始状态也不漏）；
// __proto__/constructor/prototype 路径段一律不解析。集合上限 50 项（截断），
// 克隆节点总量超预算整树拒绝（fail-closed，与 derived 展开预算同口径）。
// 回放语义：展开用当前存档可见事实（实时面板口径），历史消息的 repeat/DataRef
// 显示当前数据而非当时快照；validated 回执门控不变，意图授权不因展开复活。
import { definitions, WRITABLE_PROPS as WRITABLE } from './fieldPolicy';
import { COMPOSITION_LIMITS, STATE_KEY_PATTERN } from './schema/composition';
import { FCHART_SLICE_LIMITS } from './schema/structuralDetail';
import { activeStateLimits, isOpenOutput } from '../core/openOutputConfig';
import { authoredArtifactMark } from './artifactSource';
import { missingPublicOperand } from './binding';

// Only visual result slots. An asset, action, guard or writable choice never
// bypasses a validation step just because it names host data.
const HOST_READOUTS: Readonly<Record<string,readonly string[]>> = Object.freeze({
  Text:['text'], Title:['text'], Caption:['text'], Label:['text'], Quote:['text'], Emphasis:['text'],
  Metric:['value'], Value:['value'], Gauge:['value','max'], Progress:['value','max'], FChart:['data'],
  DataGrid:['rows','columns'], Table:['rows','columns'],
});
export function isHostResultSlot(type:string, prop:string):boolean {
  return Object.hasOwn(HOST_READOUTS,type) && HOST_READOUTS[type].includes(prop);
}
// Rendering provenance only: raw model input, state and receipts cannot forge it.
const archiveCurrentFacts = new WeakSet<object>();
export const isArchiveCurrentFact = (node:object) => archiveCurrentFacts.has(node);


type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const HIDDEN_KEY = /hidden|private|secret/i;
const isHiddenKey = (key: string) => HIDDEN_KEY.test(key) || key.startsWith('幕后') || key.startsWith('隐藏');
const FORBIDDEN_SEGMENT = new Set(['__proto__', 'constructor', 'prototype']);
const validKey = new RegExp(STATE_KEY_PATTERN);
export const REPEAT_LIMITS = {
  get maxItems() { return activeStateLimits().maxRepeatItems; },
  get maxClonedNodes() { return activeStateLimits().maxRepeatClonedNodes; },
};

function stripHidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripHidden);
  if (!isRec(value)) return value;
  const out: Rec = {};
  for (const [key, v] of Object.entries(value)) if (!isHiddenKey(key)) out[key] = stripHidden(v);
  return out;
}

/** 路径解析：普通路径对宿主事实，'.字段' 对当前 repeat 项，'.' 是整项。任一段隐藏/禁用/缺失即未解析。 */
function resolvePath(path: unknown, facts: unknown, item: unknown): { found: boolean; value?: unknown } {
  if (typeof path !== 'string' || path === '') return { found: false };
  let base: unknown = facts;
  let rest = path;
  if (path === '.') return item === undefined ? { found: false } : { found: true, value: item };
  if (path.startsWith('.')) { base = item; rest = path.slice(1); }
  if (base === undefined) return { found: false };
  let cur: unknown = base;
  for (const segment of rest.split('.')) {
    if (segment === '' || isHiddenKey(segment) || FORBIDDEN_SEGMENT.has(segment)) return { found: false };
    if (Array.isArray(cur)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return { found: false };
      cur = cur[Number(segment)];
    } else if (isRec(cur) && Object.hasOwn(cur, segment)) cur = cur[segment];
    else return { found: false };
    if (cur === undefined) return { found: false };
  }
  return { found: true, value: cur };
}

const trunc = (s: string) => s.length > COMPOSITION_LIMITS.maxString ? s.slice(0, COMPOSITION_LIMITS.maxString) : s;
const scalarOf = (v: unknown): string | number | boolean | undefined =>
  typeof v === 'string' ? trunc(v)
  : typeof v === 'number' && Number.isFinite(v) ? v
  : typeof v === 'boolean' ? v : undefined;

/** 数组字面按 prop 种类清洗：只留渲染器收的形状，隐藏字段先剔。 */
function arrayLiteral(kind: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const items = value.slice(0, REPEAT_LIMITS.maxItems);
  switch (kind) {
    case 'string[]':
      return items.flatMap(v => { const s = scalarOf(v); return s === undefined ? [] : [String(s)]; });
    case 'Option[]': {
      const seen = new Set<string>(); const out: Rec[] = [];
      for (const v of items) {
        const option = typeof v === 'string' ? { value: trunc(v), label: trunc(v) }
          : isRec(v) && scalarOf(v.value) !== undefined
            ? { value: String(scalarOf(v.value)), label: trunc(typeof v.label === 'string' ? v.label : String(scalarOf(v.value))), ...(v.disabled === true ? { disabled: true } : {}) }
            : undefined;
        if (option && option.value !== '' && !seen.has(option.value)) { seen.add(option.value); out.push(option); }
      }
      return out;
    }
    case 'DataRow[]':
      return items.flatMap(v => {
        if (!isRec(v)) return [];
        const row: Rec = {};
        for (const [k, x] of Object.entries(stripHidden(v) as Rec)) { const s = scalarOf(x); if (s !== undefined) row[k] = s; }
        return [row];
      });
    case 'Column[]':
      return items.flatMap(v => isRec(v) && typeof v.key === 'string' && validKey.test(v.key)
        ? [{ key: v.key, label: trunc(typeof v.label === 'string' ? v.label : v.key) }] : []);
    case 'Series[]':
      return items.flatMap(v => isRec(v) && Array.isArray(v.values)
        ? [{ label: trunc(typeof v.label === 'string' ? v.label : ''), values: v.values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).slice(0, COMPOSITION_LIMITS.maxOptions) }] : []);
    default: return [];
  }
}

/** 未解析/类型不合时的空值：必填 prop 不缺席，保留未知，不编造数值。 */
function emptyLiteral(kind: unknown): unknown {
  if (Array.isArray(kind)) return kind[0];
  switch (kind) {
    case 'number': return null;
    case 'string|number': return '—';
    case 'boolean': return false;
    case 'string[]': case 'Option[]': case 'Column[]': case 'DataRow[]': case 'Series[]': return [];
    default: return '';
  }
}

function literalFor(kind: unknown, value: unknown): unknown {
  if (Array.isArray(kind)) return kind.includes(value as never) ? value : kind[0];
  if (kind === 'Slice') {
    // F slice 联动帧：只透传 group + frames 的 id/label/rows{label,values}，其余剥离。
    if (!isRec(value) || typeof value.group !== 'string' || !Array.isArray(value.frames)) return undefined;
    return {
      group: trunc(value.group),
      frames: value.frames.slice(0, FCHART_SLICE_LIMITS.frames).flatMap(f => isRec(f) && typeof f.id === 'string' && Array.isArray(f.rows)
        ? [{ id: trunc(f.id), label: trunc(typeof f.label === 'string' ? f.label : ''), rows: f.rows.slice(0, FCHART_SLICE_LIMITS.rows).flatMap(r => isRec(r)
            ? [{ label: trunc(typeof r.label === 'string' ? r.label : ''), values: Array.isArray(r.values) ? r.values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).slice(0, COMPOSITION_LIMITS.maxOptions) : typeof r.value === 'number' && Number.isFinite(r.value) ? [r.value] : [] }]
            : []) }]
        : []),
    };
  }
  if (typeof kind === 'string' && kind.endsWith('[]')) return arrayLiteral(kind, value);
  const s = scalarOf(value);
  if (s === undefined) return emptyLiteral(kind);
  if (kind === 'number') return typeof s === 'number' ? s : typeof s==='string'&&s.trim()!==''&&Number.isFinite(Number(s)) ? Number(s) : null;
  if (kind === 'boolean') return typeof s === 'boolean' ? s : s !== '' && s !== 0;
  if (kind === 'string') return String(s);
  return s; // string|number 原样
}

interface Ctx {
  facts: unknown;
  strictGuards: boolean;
  archived: boolean;
  state: Rec;
  envelopeKeys: Set<string>;
  ids: Set<string>;
  clonedNodes: number;
  /** 只在 repeat 模板内被引用的信封键：展开后删原键，防树外 derived 读到未克隆的原值。 */
  repeatOnlyKeys: Set<string>;
  /** 模板数值键 → 逐项克隆键（跨项聚合改写用；空集合登记空表，改写为 0）。 */
  cloneMap: Map<string, string[]>;
  /** 模板数据字段名 → 逐项数值（derived 引字段名/加权聚合用；缺失项占位 undefined 保对齐）。 */
  fieldMap: Map<string, (number | undefined)[]>;
  /** 信封原始 state 键：字段聚合不抢同名 state 键。 */
  originalKeys: Set<string>;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const dataPathOf = (binding: unknown): string | undefined =>
  isRec(binding) && Object.keys(binding).length === 1
    ? typeof binding.data === 'string' ? binding.data : typeof binding.dataRef === 'string' ? binding.dataRef : undefined
    : undefined;
const repeatPathOf = (node: Rec): string | undefined =>
  typeof node.repeat === 'string' ? node.repeat : dataPathOf(node.repeat);

/** 收集子树引用的信封 state 键（bind state / updateLocalState / 表达式 ref），房状态遮蔽的不算。 */
function collectStateRefs(node: unknown, ctx: Ctx, into: Set<string>, shadowed = new Set<string>()): void {
  if (!isRec(node)) return;
  const scope = new Set(shadowed);
  if (isRec(node.state)) for (const k of Object.keys(node.state)) scope.add(k);
  const ref = (k: unknown) => { if (typeof k === 'string' && ctx.envelopeKeys.has(k) && !scope.has(k)) into.add(k); };
  const expr = (e: unknown): void => {
    if (!isRec(e)) return;
    if (Object.keys(e).length === 1 && 'ref' in e) ref(e.ref);
    if (Array.isArray(e.args)) e.args.forEach(expr);
  };
  if (isRec(node.bind)) for (const b of Object.values(node.bind)) {
    if (isRec(b) && typeof b.state === 'string') ref(b.state);
    if (isRec(b) && 'expression' in b) expr(b.expression);
  }
  expr(node.when);
  if (isRec(node.props) && isRec(node.props.action) && node.props.action.type === 'updateLocalState') {
    ref(node.props.action.key);
    if (Array.isArray(node.props.action.set)) for (const item of node.props.action.set) if (isRec(item)) {
      ref(item.key); expr(item.expression);
    }
  }
  if (Array.isArray(node.children)) for (const c of node.children) collectStateRefs(c, ctx, into, scope);
}

/** 克隆内信封键引用改名加后缀；房状态遮蔽的键不动（克隆房间天然隔离）。 */
function suffixStateRefs(node: Rec, suffix: string, ctx: Ctx, shadowed = new Set<string>()): void {
  const scope = new Set(shadowed);
  if (isRec(node.state)) for (const k of Object.keys(node.state)) scope.add(k);
  const renamed = (k: unknown): string | undefined =>
    typeof k === 'string' && ctx.envelopeKeys.has(k) && !scope.has(k) ? `${k}${suffix}` : undefined;
  const expr = (e: unknown): void => {
    if (!isRec(e)) return;
    if (Object.keys(e).length === 1 && 'ref' in e) { const r = renamed(e.ref); if (r) e.ref = r; }
    if (Array.isArray(e.args)) e.args.forEach(expr);
  };
  if (isRec(node.bind)) for (const b of Object.values(node.bind)) {
    if (!isRec(b)) continue;
    const r = renamed(b.state); if (r) b.state = r;
    if ('expression' in b) expr(b.expression);
  }
  expr(node.when);
  if (isRec(node.props) && isRec(node.props.action) && node.props.action.type === 'updateLocalState') {
    const r = renamed(node.props.action.key); if (r) node.props.action.key = r;
    if (Array.isArray(node.props.action.set)) for (const item of node.props.action.set) if (isRec(item)) {
      const target = renamed(item.key); if (target) item.key = target;
      expr(item.expression);
    }
  }
  if (typeof node.id === 'string') {
    let id = `${node.id}${suffix}`;
    while (ctx.ids.has(id)) id = `${id}-x`;
    node.id = id; ctx.ids.add(id);
  }
  if (Array.isArray(node.children)) for (const c of node.children) if (isRec(c)) suffixStateRefs(c, suffix, ctx, scope);
}

function countNodes(node: unknown): number {
  if (!isRec(node)) return 0;
  return 1 + (Array.isArray(node.children) ? node.children.reduce((n, c) => n + countNodes(c), 0) : 0);
}

/** 可写 prop 的 DataRef：宿主值作本地 state 初值播种，绑定改指本地键（只读宿主、可改草稿）。 */
function seedWritable(node: Rec, prop: string, value: unknown, suffix: string, ctx: Ctx): boolean {
  const props: Rec = isRec(node.props) ? node.props : {};
  const name = typeof props.name === 'string' && validKey.test(props.name) ? props.name : undefined;
  if (!name) return false;
  const type = node.type as string;
  let initial: unknown;
  if (type === 'Checkbox') {
    if (!Array.isArray(value)) return false;
    initial = arrayLiteral('string[]', value);
  } else if (type === 'Slider' || type === 'Carousel' || (type === 'Input' && props.type === 'number')) {
    // Null/blank/boolean host data is not a confirmed numeric value.
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!Number.isFinite(n)) return false;
    initial = type === 'Slider' && typeof props.min === 'number' && typeof props.max === 'number'
      ? Math.min(props.max, Math.max(props.min, n)) : n;
  } else if (['Collapse','Popup','Disclosure','Overlay'].includes(type)) {
    if (typeof value !== 'boolean') return false;
    initial = value;
  } else {
    const s = scalarOf(value);
    if (s === undefined) return false;
    initial = String(s);
  }
  const key = `${name}${suffix}`;
  if (!validKey.test(key)) return false;
  ctx.state[key] = initial;
  ctx.envelopeKeys.add(key);
  // 模板内播种的数值键同样可被树外 derived 聚合（原键未声明时靠此登记）。
  if (suffix && typeof initial === 'number') {
    if (!ctx.cloneMap.has(name)) ctx.cloneMap.set(name, []);
    ctx.cloneMap.get(name)!.push(key);
    ctx.repeatOnlyKeys.add(name);
  }
  const bind: Rec = isRec(node.bind) ? node.bind : {};
  bind[prop] = { state: key };
  node.bind = bind;
  return true;
}

/** 展开一个节点，返回 0..N 个普通节点（repeat 克隆、未解析集合为 0）。 */
function expandNode(node: unknown, item: unknown, suffix: string, ctx: Ctx, parentWork = false): Rec[] {
  if (!isRec(node) || typeof node.type !== 'string') return isRec(node) ? [node] : [];
  const archiveWork = ctx.archived && (parentWork || authoredArtifactMark(node) === 'document');
  const repeatPath = repeatPathOf(node);
  if (repeatPath !== undefined) {
    const resolved = resolvePath(repeatPath, ctx.facts, item);
    const items = resolved.found && Array.isArray(resolved.value)
      ? resolved.value.slice(0, REPEAT_LIMITS.maxItems) : [];
    const templateRefs = new Set<string>();
    collectStateRefs(node, ctx, templateRefs);
    for (const k of templateRefs) {
      ctx.repeatOnlyKeys.add(k);
      // 数值键登记聚合表（初值即类型事实）；非数值键不登记，树外引用原样保留。
      if (typeof ctx.state[k] === 'number' && !ctx.cloneMap.has(k)) ctx.cloneMap.set(k, []);
    }
    // 模板数据字段收集（derived 引字段名聚合）：只扫本层模板 bind，不进嵌套 repeat
    // （内层 .字段相对内层项）；隐藏字段不收集，数值逐项登记。
    const templateFields = new Set<string>();
    const scanFields = (n: unknown, root = false): void => {
      if (!isRec(n) || (!root && repeatPathOf(n) !== undefined)) return;
      if (isRec(n.bind)) for (const binding of Object.values(n.bind)) {
        const path = dataPathOf(binding);
        const field = path?.match(/^\.([A-Za-z\u4e00-\u9fff][A-Za-z0-9_\-\u4e00-\u9fff]*)$/)?.[1];
        if (field && !isHiddenKey(field)) templateFields.add(field);
      }
      if (Array.isArray(n.children)) n.children.forEach(child => scanFields(child));
    };
    scanFields(node, true);
    // 全部可见数值字段登记（不只模板 bind 引过的）：树外 multiply(ref 数量, ref price)
    // 的 price 可能从未在模板里出现。note 私记不登记（visibleFacts 已投影，这里再挡一层），
    // 隐藏字段 stripHidden 已剔。缺失/非数值项占位 undefined，逐项对齐不串位。
    const numericFields = new Set(templateFields);
    const cleaned = items.map(entry => stripHidden(entry));
    for (const clean of cleaned) if (isRec(clean)) {
      for (const [field, v] of Object.entries(clean)) {
        if (field !== 'note' && typeof v === 'number' && Number.isFinite(v)) numericFields.add(field);
      }
    }
    for (const field of numericFields) if (!ctx.fieldMap.has(field)) ctx.fieldMap.set(field, []);
    for (const clean of cleaned) {
      for (const field of numericFields) {
        const v = isRec(clean) ? clean[field] : undefined;
        ctx.fieldMap.get(field)!.push(typeof v === 'number' && Number.isFinite(v) ? v : undefined);
      }
    }
    const templateNodes = countNodes(node);
    const out: Rec[] = [];
    for (let i = 0; i < items.length; i++) {
      const entry = items[i];
      ctx.clonedNodes += templateNodes;
      if (ctx.clonedNodes > REPEAT_LIMITS.maxClonedNodes) {
        if (isOpenOutput('relaxLimits') || isOpenOutput('degradeBadNodes')) break;
        throw Error('repeat budget exceeded');
      }
      const itemSuffix = `${suffix}-${i}`;
      const copy = clone(node);
      delete copy.repeat;
      suffixStateRefs(copy, itemSuffix, ctx);
      for (const k of templateRefs) {
        ctx.state[`${k}${itemSuffix}`] = clone(ctx.state[k]);
        ctx.envelopeKeys.add(`${k}${itemSuffix}`);
        ctx.cloneMap.get(k)?.push(`${k}${itemSuffix}`);
      }
      out.push(...expandNode(copy, stripHidden(entry), itemSuffix, ctx, archiveWork));
    }
    return out;
  }
  // DataRef bind 展开为字面 prop（或可写 prop 的本地初值绑定）。
  if (isRec(node.bind)) {
    const defs = definitions(node.type) ?? {};
    for (const [prop, binding] of Object.entries(node.bind)) {
      const path = dataPathOf(binding);
      if (path === undefined) continue;
      const resolved = resolvePath(path, ctx.facts, item);
      if (ctx.strictGuards && prop === 'disabled' && (!resolved.found || typeof resolved.value !== 'boolean')) throw Error('unresolved disabled data');
      const writable = WRITABLE[node.type] === prop;
      if (writable && resolved.found && seedWritable(node, prop, resolved.value, suffix, ctx)) continue;
      const props: Rec = isRec(node.props) ? node.props : {};
      props[prop] = prop === 'disabled' && (!resolved.found || typeof resolved.value !== 'boolean') ? true : resolved.found ? literalFor(defs[prop], stripHidden(resolved.value)) : emptyLiteral(defs[prop]);
      node.props = props;
      const value = props[prop];
      if (archiveWork && resolved.found && !writable && isHostResultSlot(node.type,prop) &&
          (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' && value.trim() && value !== '—' || Array.isArray(value) && value.length > 0)) {
        archiveCurrentFacts.add(node);
      }
      delete node.bind[prop];
    }
    if (Object.keys(node.bind).length === 0) delete node.bind;
  }
  // 表达式内 {data:路径} 叶子（模板小计 multiply(ref 数量,{data:".price"})）：
  // 模板内逐项落字面量；树外相对路径 .字段 是逐项向量，留给聚合改写（点积），
  // 不在此误落 0；绝对路径对宿主事实落字面量。未解析/隐藏保留 null；未解析的门控不能开放。
  let missingGuard = false;
  const resolveExprData = (expr: unknown, guard = false, priceReadout = false): unknown => {
    if (!isRec(expr)) return expr;
    const path = dataPathOf(expr);
    if (path !== undefined) {
      if (path.startsWith('.') && item === undefined) { if (guard) { if(ctx.strictGuards) throw Error('unresolved guard data'); missingGuard=true; } return expr; }
      const resolved = resolvePath(path, ctx.facts, item);
      const scalar = resolved.found ? scalarOf(stripHidden(resolved.value)) : undefined;
      if (guard && scalar === undefined) { if(ctx.strictGuards) throw Error('unresolved guard data'); missingGuard=true; }
      if (priceReadout) {
        if (scalar === undefined) return missingPublicOperand();
        if (archiveWork) archiveCurrentFacts.add(node);
      }
      return { literal: scalar ?? null };
    }
    if (Array.isArray(expr.args)) return { ...expr, args: expr.args.map(arg => resolveExprData(arg, guard,priceReadout)) };
    return expr;
  };
  if (isRec(node.bind)) for (const [prop, binding] of Object.entries(node.bind)) {
    if (isRec(binding) && 'expression' in binding) { missingGuard=false; binding.expression = resolveExprData(binding.expression, prop === 'disabled', prop === 'value' && (node.type === 'Metric' || node.type === 'Value')); if(missingGuard) binding.expression={literal:true}; }
  }
  if ('when' in node) { missingGuard=false; node.when = resolveExprData(node.when, true); if(missingGuard) node.when={literal:false}; }
  if (Array.isArray(node.children)) {
    node.children = node.children.flatMap(child => expandNode(child, item, suffix, ctx, archiveWork));
  }
  return [node];
}

/** 聚合叶键：嵌套 repeat 的中间键继续展开到最终逐项键，去重保序。 */
function aggregateLeaves(key: string, ctx: Ctx, seen = new Set<string>()): string[] {
  const clones = ctx.cloneMap.get(key);
  if (!clones) return [key];
  if (seen.has(key)) return [];
  seen.add(key);
  return [...new Set(clones.flatMap(cloneKey => aggregateLeaves(cloneKey, ctx, seen)))];
}

/** 逐项向量：模板 state 键的克隆键表 / 模板数据字段的逐项值 / {data:".字段"} 叶子，
 *  或其逐项运算式（add/subtract/multiply/divide/min/max/clamp/if 逐项对齐，标量广播）。
 *  不是逐项向量返回 null。长度不齐按最短对齐（不同集合的向量相乘不编造缺项）。 */
function vectorOf(expr: unknown, ctx: Ctx, shadowed: Set<string>): unknown[] | null {
  if (!isRec(expr)) return null;
  if (Object.keys(expr).length === 1 && typeof expr.ref === 'string' && !shadowed.has(expr.ref)) {
    if (ctx.cloneMap.has(expr.ref)) return aggregateLeaves(expr.ref, ctx).map(leaf => ({ ref: leaf }));
    if (ctx.fieldMap.has(expr.ref) && !ctx.originalKeys.has(expr.ref)) {
      return ctx.fieldMap.get(expr.ref)!.map(v => ({ literal: v ?? null }));
    }
    return null;
  }
  const path = dataPathOf(expr);
  if (path !== undefined) {
    const field = path.match(/^\.([A-Za-z\u4e00-\u9fff][A-Za-z0-9_\-\u4e00-\u9fff]*)$/)?.[1];
    if (field && ctx.fieldMap.has(field) && !isHiddenKey(field)) {
      return ctx.fieldMap.get(field)!.map(v => ({ literal: v ?? null }));
    }
    return null;
  }
  if (typeof expr.op === 'string' && Array.isArray(expr.args)
    && ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'clamp', 'if'].includes(expr.op)) {
    const exprArgs = expr.args as unknown[];
    const parts = exprArgs.map(arg => vectorOf(arg, ctx, shadowed));
    if (!parts.some(part => part !== null)) return null;
    const length = Math.min(...parts.filter((part): part is unknown[] => part !== null).map(part => part.length));
    return Array.from({ length }, (_, i) => ({
      op: expr.op,
      args: exprArgs.map((arg, j) => parts[j] ? parts[j]![i] : rewriteAggregate(arg, ctx, shadowed)),
    }));
  }
  return null;
}

/** 树外表达式引模板数值键 → 逐项 sum；空集合 literal 0，单项直引叶键省一层深度。
 *  逐项加权：multiply 两因子以上是逐项向量 → 逐项乘积再 sum（数量×单价点积）；
 *  divide 向量/向量 → 逐项相除再 sum；min/max 单向量因子 → 逐项极值。
 *  向量×标量、合计±标量等既有口径不变（先合计再运算）。 */
function rewriteAggregate(expr: unknown, ctx: Ctx, shadowed: Set<string>): unknown {
  if (!isRec(expr)) return expr;
  if (Object.keys(expr).length === 1 && typeof expr.ref === 'string'
    && ctx.cloneMap.has(expr.ref) && !shadowed.has(expr.ref)) {
    const leaves = aggregateLeaves(expr.ref, ctx);
    if (leaves.length === 0) return { literal: 0 };
    if (leaves.length === 1) return { ref: leaves[0] };
    return { op: 'sum', args: leaves.map(leaf => ({ ref: leaf })) };
  }
  // derived 引模板数据字段名（sum(ref val)）：逐项数值合计字面量；state 同名优先。
  if (Object.keys(expr).length === 1 && typeof expr.ref === 'string'
    && ctx.fieldMap.has(expr.ref) && !ctx.originalKeys.has(expr.ref) && !shadowed.has(expr.ref)) {
    const values=ctx.fieldMap.get(expr.ref)!;
    if(values.some(v=>v===undefined))return {literal:null};
    const total=values.reduce((acc:number,v)=>acc+v!,0);
    return {literal:Number.isFinite(total)?total:null};
  }
  // 表达式 {data:".字段"} 叶子树外单独出现：与引字段名同口径，逐项合计字面量；
  // 绝对路径对宿主事实落字面量（未规范化 derived 里也会走到这里）。
  const dataPath = dataPathOf(expr);
  if (dataPath !== undefined) {
    const vector = vectorOf(expr, ctx, shadowed);
    if (vector) {const values=vector.map(leaf=>(leaf as Rec).literal);return {literal:values.every(v=>typeof v==='number')?values.reduce<number>((acc,v)=>acc+(v as number),0):null};}
    if (dataPath.startsWith('.')) return { literal: null };
    const resolved = resolvePath(dataPath, ctx.facts, undefined);
    const scalar = resolved.found ? scalarOf(stripHidden(resolved.value)) : undefined;
    return { literal: scalar ?? null };
  }
  if (Array.isArray(expr.args)) {
    const exprArgs = expr.args as unknown[];
    const vectors = exprArgs.map(arg => vectorOf(arg, ctx, shadowed));
    const vectorCount = vectors.filter(v => v !== null).length;
    // 空集合向量因子：合计为 0，乘积为 0（另一因子是未登记字段名时也不留悬空 ref）。
    // 逐项加权点积：multiply(数量, 单价) → sum(数量-0×单价0, 数量-1×单价1, …)；
    // 标量因子照常改写后整体乘上。
    if (expr.op === 'multiply' && vectors.some(v => v !== null && v.length === 0)) return { literal: 0 };
    if (expr.op === 'multiply' && vectorCount >= 2) {
      const length = Math.min(...vectors.filter((v): v is unknown[] => v !== null).map(v => v.length));
      if (length === 0) return { literal: 0 };
      const terms = Array.from({ length }, (_, i) => ({
        op: 'multiply',
        args: exprArgs.map((arg, j) => vectors[j] ? vectors[j]![i] : rewriteAggregate(arg, ctx, shadowed)),
      }));
      return terms.length === 1 ? terms[0] : { op: 'sum', args: terms };
    }
    // divide(逐项向量, 逐项向量)：逐项相除再 sum（均价类写 derived 总价/合计，不走这里）。
    if (expr.op === 'divide' && vectorCount >= 2) {
      const length = Math.min(...vectors.filter((v): v is unknown[] => v !== null).map(v => v.length));
      if (length === 0) return { literal: 0 };
      const terms = Array.from({ length }, (_, i) => ({
        op: 'divide',
        args: exprArgs.map((arg, j) => vectors[j] ? vectors[j]![i] : rewriteAggregate(arg, ctx, shadowed)),
      }));
      return terms.length === 1 ? terms[0] : { op: 'sum', args: terms };
    }
    // min/max(逐项向量) 单因子：逐项极值（此前是极值(合计)=合计，无意义）。
    if ((expr.op === 'min' || expr.op === 'max') && exprArgs.length === 1 && vectors[0]) {
      if (vectors[0].length === 0) return { literal: 0 };
      return vectors[0].length === 1 ? vectors[0][0] : { op: expr.op, args: vectors[0] };
    }
    const args = exprArgs.map(arg => rewriteAggregate(arg, ctx, shadowed));
    // 父级已是 sum/add 时拍平子 sum，不堆表达式深度（求值器 n 元同义）。
    if (expr.op === 'sum' || expr.op === 'add') {
      const flat = args.flatMap(arg => isRec(arg) && arg.op === 'sum' && Array.isArray(arg.args) ? arg.args : [arg]);
      return { ...expr, args: flat };
    }
    return { ...expr, args };
  }
  return expr;
}

/** 全树改写 bind 表达式 / when / 未规范化 derived；房状态遮蔽的键不改（引的是房内键）。 */
function rewriteAggregates(node: unknown, ctx: Ctx, shadowed = new Set<string>()): void {
  if (!isRec(node) || (ctx.cloneMap.size === 0 && ctx.fieldMap.size === 0)) return;
  const scope = new Set(shadowed);
  if (isRec(node.state)) for (const k of Object.keys(node.state)) scope.add(k);
  if (isRec(node.bind)) for (const binding of Object.values(node.bind)) {
    if (isRec(binding) && 'expression' in binding) binding.expression = rewriteAggregate(binding.expression, ctx, scope);
  }
  if ('when' in node) node.when = rewriteAggregate(node.when, ctx, scope);
  if (isRec(node.derived)) for (const name of Object.keys(node.derived)) {
    node.derived[name] = rewriteAggregate(node.derived[name], ctx, scope);
  }
  if (Array.isArray(node.children)) for (const child of node.children) rewriteAggregates(child, ctx, scope);
}

/**
 * 原地展开信封 spec 的 repeat/DataRef（调用方传入刚解析/规范化的对象）。
 * facts 须是宿主可见事实（visibleFacts）；传 {} 时 repeat 为空、DataRef 为空值，
 * 供流式预览出骨架。无 repeat/DataRef 的 spec 原样返回（幂等，重复展开无副作用）。
 */
export function expandHostData<T>(spec: T, facts: unknown, strictGuards = false, archived = false): T {
  if (!isRec(spec) || !isRec(spec.root)) return spec;
  const rec = spec as Rec;
  const state: Rec = isRec(rec.state) ? rec.state : {};
  const ctx: Ctx = {
    // Only DataRef/repeat resolution touches the visible world snapshot.
    get facts() { return typeof facts === 'function' ? facts() : facts ?? {}; },
    state,
    strictGuards, archived,
    envelopeKeys: new Set(Object.keys(state)),
    ids: new Set(),
    clonedNodes: 0,
    repeatOnlyKeys: new Set(),
    cloneMap: new Map(),
    fieldMap: new Map(),
    originalKeys: new Set(Object.keys(state)),
  };
  const collectIds = (n: unknown): void => {
    if (!isRec(n)) return;
    if (typeof n.id === 'string') ctx.ids.add(n.id);
    if (Array.isArray(n.children)) n.children.forEach(collectIds);
  };
  collectIds(rec.root);
  // 树外（非 repeat 模板）引用的键保留原键；只在模板内引用的展开后删原键。
  const outsideRefs = new Set<string>();
  const scanOutside = (n: unknown): void => {
    if (!isRec(n) || repeatPathOf(n) !== undefined) return;
    const refs = new Set<string>();
    collectStateRefs({ ...n, children: undefined }, ctx, refs);
    refs.forEach(k => outsideRefs.add(k));
    if (Array.isArray(n.children)) n.children.forEach(scanOutside);
  };
  scanOutside(rec.root);
  const roots = expandNode(rec.root, undefined, '', ctx);
  rec.root = roots.length === 1 ? roots[0] : { type: 'Column', children: roots };
  // 跨项聚合：树外 derived/表达式引模板原键改写逐项 sum（模板内已改名，不受影响）。
  rewriteAggregates(rec.root, ctx);
  // 只删最终树已无人引用的模板原键/中间键；仍被引用的一律保留。
  // 已聚合的键树外表达式引用已被改写，不因 outsideRefs 保留原键（防读到未克隆原值）；
  // bind {state} 等非表达式引用仍在 finalRefs 里，原键保留。
  const finalRefs = new Set<string>();
  collectStateRefs(rec.root, ctx, finalRefs);
  for (const k of ctx.repeatOnlyKeys) {
    if (!finalRefs.has(k) && (!outsideRefs.has(k) || ctx.cloneMap.has(k))) delete state[k];
  }
  if (Object.keys(state).length) rec.state = state;
  return spec;
}
