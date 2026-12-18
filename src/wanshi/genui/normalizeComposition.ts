// GenUI 宽容规范化：模型常见写法偏差在解析层接住，不逼模型一次写对。
// 只做确定性、无歧义的搬运：节点层参数收进 props、档位钳制、tone 别名、
// Table 简写展开、Value {ref} 转 bind 表达式、未知提交意图转方向、
// bind 简写（{ref}/裸 {op,args}/双层 {value:{…}}）、op 别名、props 与 bind 同键删字面、
// 信封层 derived 搬 root（正式模型量跑 68 样本归因，见 work/u05-fast-formal-model-report.md）。
// 复跑 305 样本再扩：derived/when 的 {expression} 包裹解包、derived 全树作用域、
// props 里绑定形搬 bind、Segmented 选项数越界转 Radio、数值/布尔字符串强制、options 字符串展开。
// V3 残余再扩（第四轮 47/66 归因）：结合律表达式拍平（深度）、数量 Radio/Segmented 转 Slider、
// 裸标量叶子、props 裸表达式、tone 绑定别名、无效 action 按钮/缺必填子节点丢弃、信封多余键丢弃。
// 不改语义、不编造内容；接不住的仍由校验拒绝。
import { component, definitions, WRITABLE_PROPS } from './fieldPolicy';
import { COMPONENT_REGISTRY } from './schema/registry';
import { REQUIRED_PROPS, STATE_KEY_PATTERN, EXPRESSION_OPS, COMPOSITION_LIMITS } from './schema/composition';
import { canonicalMaterialRefId } from './primitives/materialPresets';
import { sceneObjectToString, flattenSceneObjects } from './primitives/sceneObjectCodec';
import { lowerSceneAuthoringRows } from './primitives/sceneAuthoring';
import type { CompositionSpec } from './schema';
import { pruneCompositionSpec } from './pruneComposition';
import { prepareExpression } from './binding';

const ENUM_ALIASES: Record<string, Record<string, string>> = {
  surface: { default: 'surface' },
  style: { default: 'bold' },
  align: { middle: 'center' },
  layout: { vertical: 'column', horizontal: 'row' },
  size: { small: 'sm', medium: 'md', large: 'lg' },
};
const LIVE_ENUM_ALIASES: Record<string, Record<string, string>> = {
  surface: { default: 'surface', card: 'surface', white: 'surface', bg: 'paper', background: 'paper', transparent: 'none' },
  style: { default: 'bold', strong: 'bold', accent: 'accent', muted: 'muted' },
  align: { middle: 'center', top: 'start', bottom: 'end', left: 'start', right: 'end', baseline: 'center' },
  textAlign: { left: 'start', right: 'end', middle: 'center' },
  weight: { bold: 'strong', regular: 'normal', semibold: 'strong' },
  justify: { left: 'start', right: 'end', 'space-between': 'between', spaceBetween: 'between', around: 'between', evenly: 'between' },
  layout: { vertical: 'column', horizontal: 'row' },
  size: { small: 'sm', medium: 'md', large: 'lg', xs: 'sm', xl: 'lg' },
  variant: { accent: 'primary', solid: 'primary', filled: 'primary', outline: 'secondary', default: 'secondary', normal: 'secondary', text: 'ghost', link: 'ghost', subtle: 'ghost' },
  status: { ok: 'normal', good: 'active', positive: 'active', success: 'active', neutral: 'normal', default: 'normal', warning: 'caution', warn: 'caution', pending: 'caution', error: 'damaged', danger: 'damaged', negative: 'damaged', broken: 'damaged', failed: 'damaged' },
  maxWidth: { sm: 'narrow', md: 'prose', lg: 'wide', xl: 'full', '100%': 'full' },
  direction: { row: 'horizontal', column: 'vertical' },
  orientation: { row: 'horizontal', column: 'vertical' },
  form: { progress: 'bar', linear: 'bar', circle: 'ring', radial: 'ring', dots: 'ticks', segments: 'ticks' },
};
const LIVE_PROP_ALIASES: Record<string, Record<string, string>> = {
  Row: { alignItems: 'align', justifyContent: 'justify', flexWrap: 'wrap', flexGrow: 'grow', colSpan: 'span' },
  Column: { alignItems: 'align', justifyContent: 'justify', flexGrow: 'grow', colSpan: 'span' },
  Container: { flexGrow: 'grow', colSpan: 'span' },
  Flow: { alignItems: 'align', flexWrap: 'wrap' },
  Grid: { alignItems: 'align', cols: 'columns' },
  Stack: { alignItems: 'align' },
  Text: { content: 'text', value: 'text' },
  Title: { content: 'text', label: 'text', value: 'text' },
  Caption: { content: 'text', label: 'text', value: 'text' },
  Label: { content: 'text', value: 'text' },
  Quote: { content: 'text', value: 'text' },
  Emphasis: { content: 'text', value: 'text' },
  Button: { text: 'label', title: 'label' },
  Mark: { text: 'label', title: 'label', tone: 'status' },
  StatusBadge: { text: 'label', title: 'label' },
  Disclosure: { title: 'label', text: 'label', summary: 'label' },
  Collapse: { title: 'label', text: 'label', summary: 'label' },
  Overlay: { label: 'title', heading: 'title' },
  Popup: { label: 'title', heading: 'title' },
  Metric: { title: 'label', name: 'label' },
  Gauge: { title: 'label', name: 'label' },
  Progress: { title: 'label', name: 'label' },
  Inspect: { title: 'label', caption: 'note' },
  Material: { title: 'label' },
  Swatch: { title: 'label' },
  FChart: { title: 'label' },
  Scene: { title: 'label' },
};
const GLYPH_NAMES = new Set(['currency', 'key', 'letter', 'book', 'person', 'house', 'moon', 'sun', 'rain', 'water', 'leaf', 'fire', 'bag', 'clock', 'compass', 'mountain', 'lock', 'document', 'fabric', 'stone', 'tool', 'sword', 'food', 'pin', 'check', 'close', 'info', 'warning', 'help', 'search', 'chevron-left', 'chevron-right', 'chevron-down', 'plus', 'minus']);
const GLYPH_ALIASES: Record<string, string> = {
  user: 'person', avatar: 'person', people: 'person',
  coin: 'currency', money: 'currency', gold: 'currency', silver: 'currency',
  time: 'clock', timer: 'clock', hourglass: 'clock',
  map: 'pin', location: 'pin', marker: 'pin',
  alert: 'warning', warn: 'warning', exclamation: 'warning',
  file: 'document', note: 'document', page: 'document', scroll: 'document',
  home: 'house', building: 'house',
  flame: 'fire', drop: 'water',
  blade: 'sword', weapon: 'sword',
  gear: 'tool', settings: 'tool', wrench: 'tool', shield: 'tool',
  star: 'sun', sparkle: 'sun',
  'arrow-right': 'chevron-right', 'arrow-left': 'chevron-left', 'arrow-down': 'chevron-down',
};
const NODE_KEYS = new Set(['type', 'id', 'props', 'bind', 'children', 'state', 'when', 'derived', 'repeat']);
const ALL_PROP_NAMES = new Set(COMPONENT_REGISTRY.flatMap(entry => Object.keys(entry.props)));
const TONE_ALIASES: Record<string, Record<string, string>> = {
  StatusBadge: { info: 'pending', success: 'positive', warning: 'pending', muted: 'neutral', default: 'neutral', accent: 'pending', error: 'negative', danger: 'negative' },
  default: { info: 'accent', success: 'accent', warning: 'accent', neutral: 'muted', positive: 'accent', negative: 'accent', pending: 'muted' },
};
const KNOWN_INTENTS = new Set(['落笔定命', '确认行动']);
// op 别名：协议枚举全名作辅，解析器接住模型猜的缩写/符号（mul/sub/ne/> 等量跑实测写法）。
const OP_ALIASES: Record<string, string> = {
  mul: 'multiply', times: 'multiply', sub: 'subtract', minus: 'subtract', div: 'divide',
  plus: 'add', ne: 'neq', notEqual: 'neq', equals: 'eq',
  '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', '==': 'eq', '=': 'eq', '!=': 'neq',
  '&&': 'and', '||': 'or', '!': 'not',
};
const canonicalOp = (op: unknown): unknown => typeof op === 'string' ? OP_ALIASES[op] ?? op : op;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

type Definition = { value: unknown; scope: Map<string, Definition> };
// 与 Object.keys 的可枚举自有字段语义相同；不为每个子节点复制 props 和 bind 的键集。
const declares = (fields: unknown, key: string) => isRec(fields) && Object.prototype.propertyIsEnumerable.call(fields, key);
const validDerivedKey = new RegExp(STATE_KEY_PATTERN);
// Reserve suffix space before truncation; otherwise 64-character collisions never advance.
const suffixedKey = (base: string, index: number): string => { const suffix = `-${index}`; return base.slice(0, 64 - suffix.length) + suffix; };
const guardedProp = (prop: string): boolean => prop === 'disabled' || prop === 'when';
const guardAlias = (prop: string): boolean => ['disabled','when','hidden','visible','enabled','open','repeat'].includes(prop);

// 始终创建新树；循环引用保留 ref，交给既有校验拒绝。
// 展开预算防菱形派生链指数膨胀：超预算保留 ref，由既有校验拒绝，不拖垮解析。
const BOOL_OPS = new Set(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'and', 'or', 'not']);
const NEGATED: Record<string, string> = { gt: 'lte', gte: 'lt', lt: 'gte', lte: 'gt', eq: 'neq', neq: 'eq' };
function expandExpression(value: unknown, scope: Map<string, Definition>, historicalReplay: boolean, visiting = new Set<Definition>(), budget = { left: 1024 }): unknown {
  if (isRec(value) && Object.keys(value).length === 1 && 'expression' in value) return expandExpression(value.expression, scope, historicalReplay, visiting, budget);
  if (Array.isArray(value)) return value.map(v => expandExpression(v, scope, historicalReplay, visiting, budget));
  // 裸标量叶子（if 分支写 "accent" 不写 {literal}）：补 literal 包裹。
  if (!isRec(value)) return value === null || ['string', 'number', 'boolean'].includes(typeof value) ? { literal: value } : value;
  // literal 双层包裹 {literal:{value:x}}/{literal:{literal:x}} 解包。
  if (Object.keys(value).length === 1 && isRec(value.literal)
    && (Object.keys(value.literal).length === 1 && ('value' in value.literal || 'literal' in value.literal))) {
    return expandExpression({ literal: 'value' in value.literal ? value.literal.value : value.literal.literal }, scope, historicalReplay, visiting, budget);
  }
  if (Object.keys(value).length === 1 && typeof value.ref === 'string') {
    const def = scope.get(value.ref);
    if (def && !visiting.has(def) && budget.left > 0) {
      budget.left -= 1;
      const next = new Set(visiting); next.add(def);
      return expandExpression(def.value, def.scope, historicalReplay, next, budget);
    }
    return { ...value };
  }
  // 只递归 args 元素（裸标量在此补 literal）；ref/op/literal 字段值原样，不误包。
  const out: Rec = Object.fromEntries(Object.entries(value).map(([k, v]) => [k,
    k === 'op' ? canonicalOp(v)
    : k === 'args' && Array.isArray(v) ? v.map(a => a === null || ['string', 'number', 'boolean'].includes(typeof a) ? { literal: a } : expandExpression(a, scope, historicalReplay, visiting, budget))
    : v]));
  if (Object.keys(out).length !== 2 || !Array.isArray(out.args)) return out;
  const args = out.args;
  // The canonical evaluator owns grouping, arity and intermediate finite checks.
  // Reassociation changes floating-point results; not(not(x)) also changes type
  // when x is not a boolean. Retain the old transformations for old playback.
  if (!historicalReplay) return out;
  // lo > hi 时该式结果为 hi。
  if (out.op === 'clamp' && args.length === 3) return { op: 'min', args: [{ op: 'max', args: [args[0], args[1]] }, args[2]] };
  // 双重否定与 not(比较) 收敛：少一层深度，语义不变。
  if (out.op === 'not' && args.length === 1 && isRec(args[0]) && typeof args[0].op === 'string') {
    if (args[0].op === 'not' && Array.isArray(args[0].args) && args[0].args.length === 1) return args[0].args[0];
    if (NEGATED[args[0].op]) return { op: NEGATED[args[0].op], args: args[0].args };
  }
  // 布尔式乘/加常数（multiply(or(…),1) 当 disabled）：转 if(bool,k,0)，求值器数值 op 不收布尔。
  if ((out.op === 'multiply' || out.op === 'add') && args.length === 2) {
    const boolAt = args.findIndex(a => isRec(a) && typeof a.op === 'string' && BOOL_OPS.has(a.op));
    const litAt = 1 - boolAt;
    if (boolAt >= 0 && isRec(args[litAt]) && typeof args[litAt].literal === 'number'
      && (out.op === 'multiply' || args[litAt].literal === 0)) {
      return { op: 'if', args: [args[boolAt], out.op === 'multiply' ? args[litAt] : { literal: 1 }, { literal: 0 }] };
    }
  }
  // 结合律 op 拍平为 n 元（add(a,add(b,c))->add(a,b,c)；sum 并入 add）：V3 总价/总重
  // 与 disabled 合取靠嵌套二元堆深度，拍平后深度降 2–3 层；求值器 n 元同义。
  if (typeof out.op === 'string' && ['and', 'or', 'add', 'multiply', 'min', 'max', 'sum'].includes(out.op)) {
    const flat: unknown[] = [];
    for (const a of args) {
      if (isRec(a) && Array.isArray(a.args) && (a.op === out.op || (out.op === 'add' && a.op === 'sum') || (out.op === 'sum' && a.op === 'add'))) flat.push(...a.args);
      else flat.push(a);
    }
    if (flat.length === 1) return flat[0];
    return { op: out.op, args: flat };
  }
  if (out.op === 'subtract' && args.length > 2) return args.slice(1).reduce<unknown>((acc, a) => ({ op: 'subtract', args: [acc, a] }), args[0]);
  return out;
}

const unwrapExpression = (value: unknown): unknown =>
  isRec(value) && Object.keys(value).length === 1 && 'expression' in value ? value.expression : value;

function normalizeWhen(value: unknown): unknown | undefined {
  value = unwrapExpression(value);
  if (!isRec(value)) return undefined;
  const rec: Rec = typeof value.op === 'string' ? { ...value, op: canonicalOp(value.op) } : value;
  const keys = Object.keys(rec);
  if ((keys.length === 1 && (typeof rec.ref === 'string' || Object.hasOwn(rec, 'literal'))) ||
      (keys.length === 2 && typeof rec.op === 'string' && (EXPRESSION_OPS as readonly string[]).includes(rec.op) && Array.isArray(rec.args))) return rec;
  if (keys.length !== 3 || typeof rec.field !== 'string' || !validDerivedKey.test(rec.field) || typeof rec.op !== 'string' || !Object.hasOwn(rec, 'value')) return undefined;
  const scalar = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
  const comparison = (op: string, v: unknown) => ({ op, args: [{ ref: rec.field }, { literal: v }] });
  // 类型化比较，与旧 conditions.ts 的字符串强制比较有意不同。
  if (['eq','neq','gt','gte','lt','lte'].includes(rec.op) && scalar(rec.value)) return comparison(rec.op, rec.value);
  if ((rec.op === 'in' || rec.op === 'not-in') && Array.isArray(rec.value) && rec.value.length && rec.value.every(scalar)) {
    const op = rec.op === 'in' ? 'eq' : 'neq';
    const join = rec.op === 'in' ? 'or' : 'and';
    const items = rec.value.map(v => comparison(op, v));
    const fold = (start: number, end: number): unknown => end - start === 1 ? items[start] : (() => {
      const mid = start + Math.floor((end - start) / 2);
      return { op: join, args: [fold(start, mid), fold(mid, end)] };
    })();
    return fold(0, items.length);
  }
  // 不可映射的旧条件宽容降级为可见，保留节点。
  return undefined;
}

/** bind 值简写收敛为 {state}|{expression}：双层 {value:{…}} 解包、{ref}/{literal}/裸 {op,args} 转表达式、字符串作 state 键。接不住的原样留给校验拒绝。 */
function normalizeBinding(value: unknown): unknown {
  let b = value;
  // 双层包裹：bind.disabled 写成 {"value":{"expression":…}}（协议只示范 bind.value 时的高频误写）。
  while (isRec(b) && Object.keys(b).length === 1 && isRec(b.value)
    && ('state' in b.value || 'expression' in b.value || 'ref' in b.value || 'op' in b.value || 'literal' in b.value
      || 'data' in b.value || 'dataRef' in b.value)) b = b.value;
  if (typeof b === 'string' && validDerivedKey.test(b)) return { state: b };
  if (!isRec(b)) return b;
  const keys = Object.keys(b);
  if (keys.length === 1 && typeof b.ref === 'string') return { expression: { ref: b.ref } };
  if (keys.length === 1 && Object.hasOwn(b, 'literal')) return { expression: { literal: b.literal } };
  if (keys.length === 2 && typeof b.op === 'string' && Array.isArray(b.args)) return { expression: b };
  return b;
}

/* state 复合值 salvage（量跑实测：模型把 FChart 节点表/边表、选项表、分配表
   塞进 state 再 bind，validValue 只收标量/string[]，一键复合整树陪葬）。
   稳健性放解析器：复合值按绑定目标搬运——只读数组 prop 内联进 props（数据
   进存档 spec，不丢）、可写控件收敛为合法初值（玩家参数留在 state）、
   标量 prop 提取无歧义标量、无绑定复合拍平/JSON 保存在 state（提交快照
   带得走），实在接不住只丢该绑定不丢整树。非法键/祖先同名声明改名并同步
   引用，同属 state 声明整树拒绝一族。pre/post 各跑一遍：pre 认原始绑定形，
   post 认规范化后新生的绑定形（props 绑定形搬 bind、可写 ref 转 state）。 */
const validStateValue = (v: unknown): boolean =>
  v === null || typeof v === 'boolean'
  || (typeof v === 'number' && Number.isFinite(v))
  || (typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString)
  || (Array.isArray(v) && v.length <= COMPOSITION_LIMITS.maxOptions
    && v.every(x => typeof x === 'string' && x.length <= COMPOSITION_LIMITS.maxString));
function normalizeStateEntries(entries: unknown[], historicalReplay: boolean): Rec {
  const out: Rec = {};
  for (const entry of entries) {
    const key = isRec(entry) ? entry.key ?? entry.name : undefined;
    if (!isRec(entry) || typeof key !== 'string' || (!historicalReplay && (!Object.hasOwn(entry,'value') || Object.keys(entry).some(k=>!['key','name','value'].includes(k)) || (Object.hasOwn(entry,'key') && Object.hasOwn(entry,'name') && entry.key!==entry.name) || Object.hasOwn(out,key)))) {
      if (!historicalReplay) throw Error('ambiguous state entries');
      continue;
    }
    if (['__proto__','constructor','prototype'].includes(key)) throw Error('unsafe state key');
    out[key] = entry.value;
  }
  return out;
}
const isScalarValue = (v: unknown): v is string | number | boolean | null =>
  v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
  || (typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString);
const validStateKey = (k: string): boolean =>
  validDerivedKey.test(k) && !['__proto__', 'prototype', 'constructor'].includes(k);
const cloneJson = (v: unknown): unknown => {
  try { return JSON.parse(JSON.stringify(v)) as unknown; } catch { return undefined; }
};
const jsonPreserve = (v: unknown): string => {
  try {
    const s = JSON.stringify(v) ?? '';
    return s.length <= COMPOSITION_LIMITS.maxString ? s : `${s.slice(0, COMPOSITION_LIMITS.maxString - 1)}…`;
  } catch { return ''; }
};
const NO_SCALAR = Symbol('no-scalar');
/** 无歧义标量提取：单元素数组、{value/值/数量…}、单键对象；多义不猜。 */
function extractScalar(v: unknown): unknown {
  if (isScalarValue(v)) return v;
  if (Array.isArray(v)) return v.length === 1 ? extractScalar(v[0]) : NO_SCALAR;
  if (isRec(v)) {
    for (const k of ['value', '值', 'amount', 'count', '数量', 'num']) {
      if (k in v) { const s = extractScalar(v[k]); if (s !== NO_SCALAR) return s; }
    }
    const keys = Object.keys(v);
    if (keys.length === 1) return extractScalar(v[keys[0]!]);
  }
  return NO_SCALAR;
}
const readableText = (v: unknown): string => {
  if (isRec(v)) for (const k of ['label', 'text', 'name', 'title']) {
    if (typeof v[k] === 'string' && v[k]) return (v[k] as string).slice(0, COMPOSITION_LIMITS.maxString);
  }
  return jsonPreserve(v);
};
const edgeText = (v: Rec): string | undefined => {
  const pairs: [string, string][] = [['from', 'to'], ['source', 'target'], ['起点', '终点'], ['一方', '另一方'], ['a', 'b']];
  for (const [x, y] of pairs) {
    if ((typeof v[x] === 'string' || typeof v[x] === 'number') && (typeof v[y] === 'string' || typeof v[y] === 'number')) {
      const w = typeof v.weight === 'number' ? v.weight : typeof v.value === 'number' ? v.value : undefined;
      return `${String(v[x])}>${String(v[y])}${w === undefined ? '' : `:${w}`}`;
    }
  }
  return undefined;
};
/** 复合值按目标 prop 种类转换；转不出返回 undefined（调用方丢绑定保整树）。 */
function convertForArrayKind(kind: string, v: unknown, historicalReplay = false): unknown[] | undefined {
  const cap = kind === 'Series[]' ? COMPOSITION_LIMITS.maxSeries
    : kind === 'Column[]' ? COMPOSITION_LIMITS.maxColumns
    : kind === 'DataRow[]' ? COMPOSITION_LIMITS.maxRows : COMPOSITION_LIMITS.maxOptions;
  if (kind === 'string[]') {
    const one = (x: unknown): string | undefined =>
      typeof x === 'string' ? x.slice(0, COMPOSITION_LIMITS.maxString)
      : typeof x === 'number' || typeof x === 'boolean' ? String(x)
      : isRec(x) ? edgeText(x) ?? (sceneObjectToString(x) ?? undefined) ?? (typeof x.label === 'string' ? x.label : typeof x.name === 'string' ? x.name
        : typeof x.text === 'string' ? x.text : typeof x.value === 'string' ? x.value : undefined)
      : undefined;
    if (Array.isArray(v)) {
      const out = v.map(one);
      return out.every((x): x is string => x !== undefined) ? out.slice(0, cap) : undefined;
    }
    if (isRec(v)) { const s = one(v); return s !== undefined ? [s] : Object.keys(v).slice(0, cap); }
    const s = one(v); return s !== undefined ? [s] : undefined;
  }
  if (kind === 'Series[]') {
    const row = (label: unknown, values: unknown): Rec | undefined => {
      const nums = Array.isArray(values) ? values.map(x => typeof x === 'number' && Number.isFinite(x) ? x
          : typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : NaN).filter(Number.isFinite)
        : typeof values === 'number' && Number.isFinite(values) ? [values]
        : typeof values === 'string' && values.trim() !== '' && Number.isFinite(Number(values)) ? [Number(values)]
        // network 节点行只写 {label}：values 补 [0]（与 props Series 行清理同口径）。
        : values === undefined && typeof label === 'string' && label ? [0] : undefined;
      if (!historicalReplay && (values === undefined || (Array.isArray(values) && nums?.length !== values.length) || (nums && nums.length > COMPOSITION_LIMITS.maxOptions))) return undefined;
      return nums ? { label: typeof label === 'string' ? label : '', values: nums.slice(0, COMPOSITION_LIMITS.maxOptions) } : undefined;
    };
    if (Array.isArray(v)) {
      if (!historicalReplay && v.length > cap && !v.every(x => typeof x === 'number')) return undefined;
      if (v.length && v.every(x => typeof x === 'number') && (historicalReplay || (v.length <= COMPOSITION_LIMITS.maxOptions && v.every(Number.isFinite)))) return [{ label: '', values: (v as number[]).slice(0, COMPOSITION_LIMITS.maxOptions) }];
      const out = v.map(x => isRec(x) ? row(x.label ?? x.name, x.values ?? x.value ?? x.amount)
        : Array.isArray(x) ? row(x[0], x.slice(1)) : undefined);
      return out.length && out.every(Boolean) ? (out as Rec[]).slice(0, cap) : undefined;
    }
    if (isRec(v)) {
      const out = Object.entries(v).map(([k, x]) => row(k, x));
      if (!historicalReplay && out.length > cap) return undefined;
      return out.length && out.every(Boolean) ? (out as Rec[]).slice(0, cap) : undefined;
    }
    return undefined;
  }
  if (kind === 'Option[]') {
    const one = (x: unknown): Rec | undefined => {
      if (typeof x === 'string' || typeof x === 'number') return { value: String(x), label: String(x) };
      if (isRec(x)) {
        const value = typeof x.value === 'string' || typeof x.value === 'number' ? String(x.value)
          : typeof x.label === 'string' ? x.label : undefined;
        const label = typeof x.label === 'string' ? x.label : value;
        if (!historicalReplay && (Object.keys(x).some(k => !['value','label','disabled'].includes(k)) || (Object.hasOwn(x,'disabled') && typeof x.disabled !== 'boolean'))) return undefined;
        if (value && label) return { value, label, ...(typeof x.disabled === 'boolean' ? { disabled: x.disabled } : {}) };
      }
      return undefined;
    };
    if (!historicalReplay && isRec(v) && !Object.values(v).every(x=>typeof x==='string')) return undefined;
    const raw = Array.isArray(v) ? v.map(one)
      : isRec(v) ? Object.entries(v).map(([k, x]) => ({ value: k, label: typeof x === 'string' ? x : k }))
      : [one(v)];
    if (!raw.length || !raw.every(Boolean)) return undefined;
    if (!historicalReplay && (raw.length > cap || new Set((raw as Rec[]).map(o=>o.value)).size !== raw.length)) return undefined;
    const seen = new Set<string>(); const out: Rec[] = [];
    for (const o of raw as Rec[]) if (!seen.has(o.value as string)) { seen.add(o.value as string); out.push(o); }
    return out.length ? out.slice(0, cap) : undefined;
  }
  if (kind === 'Column[]') {
    const raw = Array.isArray(v) ? v.map(x => typeof x === 'string' ? { key: x, label: x }
        : isRec(x) && typeof x.key === 'string' ? { key: x.key, label: typeof x.label === 'string' ? x.label : x.key } : undefined)
      : isRec(v) ? Object.entries(v).map(([k, x]) => ({ key: k, label: typeof x === 'string' ? x : k })) : [];
    const seen = new Set<string>(); const out: Rec[] = [];
    for (const c of raw) if (c && validStateKey(c.key) && c.label && !seen.has(c.key)) { seen.add(c.key); out.push(c); }
    return out.length ? out.slice(0, cap) : undefined;
  }
  if (kind === 'DataRow[]') {
    const scalarize = (r: Rec): Rec => Object.fromEntries(Object.entries(r).map(([k, x]) =>
      [k, isScalarValue(x) && x !== null ? x : jsonPreserve(x)]));
    if (Array.isArray(v)) {
      if (!v.length) return [];
      if (v.every(isRec)) return (v as Rec[]).map(scalarize).slice(0, cap);
      if (v.every(x => Array.isArray(x) || isScalarValue(x))) return v.slice(0, cap) as unknown[];
      return undefined;
    }
    if (isRec(v)) return [scalarize(v)];
    return undefined;
  }
  return undefined;
}
type StateDecl = {
  container: Rec; key: string; ancestorKeys: Set<string>;
  binds: { node: Rec; prop: string; via: 'bind' | 'props' }[];
  refs: { obj: Rec; nested: boolean }[];
  actions: Rec[];
  // Formula targets need key renaming, but are not literal writes. Treating
  // them as missing literal values aborted normalization of later siblings.
  stepTargets?: Rec[];
};
function salvageCompositeState(root: unknown, envelopeState: Rec, historicalReplay: boolean): void {
  if (!isRec(root)) return;
  // state 容器本身写成数组 [{key,value}]：收敛为对象；其它形状丢容器保整树。
  const ensureContainer = (holder: Rec): Rec | undefined => {
    if (holder.state === undefined) return undefined;
    if (isRec(holder.state)) return holder.state;
    if (Array.isArray(holder.state)) {
      const out = normalizeStateEntries(holder.state, historicalReplay);
      holder.state = out; return out;
    }
    if (!historicalReplay) throw Error('invalid state container');
    delete holder.state; return undefined;
  };
  const decls: StateDecl[] = [];
  const declOf = (chain: Rec[], key: string): StateDecl | undefined => {
    for (let i = chain.length - 1; i >= 0; i--) {
      const found = decls.find(d => d.container === chain[i] && d.key === key);
      if (found) return found;
    }
    return undefined;
  };
  const collectRefs = (value: unknown, chain: Rec[], nested: boolean): void => {
    if (Array.isArray(value)) { value.forEach(x => collectRefs(x, chain, true)); return; }
    if (!isRec(value)) return;
    if (Object.keys(value).length === 1 && typeof value.ref === 'string') {
      declOf(chain, value.ref)?.refs.push({ obj: value, nested });
      return;
    }
    for (const x of Object.values(value)) collectRefs(x, chain, true);
  };
  const bindingKey = (b: unknown): string | undefined => {
    let x = b;
    while (isRec(x) && Object.keys(x).length === 1 && isRec(x.value)
      && ('state' in x.value || 'expression' in x.value || 'ref' in x.value)) x = x.value;
    if (typeof x === 'string') return x;
    if (isRec(x) && Object.keys(x).length === 1 && typeof x.state === 'string') return x.state;
    return undefined;
  };
  const walk = (node: unknown, chain: Rec[], ancestorKeys: Set<string>): void => {
    if (!isRec(node) || typeof node.type !== 'string') return;
    const own = ensureContainer(node);
    const myChain = own ? [...chain, own] : chain;
    if (own) for (const key of Object.keys(own)) {
      decls.push({ container: own, key, ancestorKeys: new Set(ancestorKeys), binds: [], refs: [], actions: [] });
    }
    const myAncestorKeys = new Set(ancestorKeys);
    if (own) for (const key of Object.keys(own)) myAncestorKeys.add(key);
    if (isRec(node.bind)) for (const [prop, b] of Object.entries(node.bind)) {
      const key = bindingKey(b);
      if (key !== undefined) declOf(myChain, key)?.binds.push({ node, prop, via: 'bind' });
      else collectRefs(b, myChain, false);
    }
    if (isRec(node.props)) {
      for (const [prop, v] of Object.entries(node.props)) {
        if (prop === 'action') continue;
        if (Array.isArray(v) && ((node.type === 'FChart' && prop === 'data') || (node.type === 'DataGrid' && prop === 'rows'))) {
          // Only the cell contents are expressions; a column literally named ref remains plain data.
          for (const row of v) if (isRec(row)) collectRefs(prop === 'data' ? row.values : Object.values(row), myChain, true);
        }
        const key = bindingKey(v);
        if (key !== undefined && isRec(v)) declOf(myChain, key)?.binds.push({ node, prop, via: 'props' });
      }
      const action = node.props.action;
      if (isRec(action) && action.type === 'updateLocalState' && typeof action.key === 'string') {
        declOf(myChain, action.key)?.actions.push(action);
      } else if (isRec(action) && action.type === 'updateLocalState' && Array.isArray(action.set)) {
        for (const item of action.set) if (isRec(item) && typeof item.key === 'string') {
          const target = declOf(myChain, item.key);
          if (target) (target.stepTargets ??= []).push(item);
          collectRefs(item.expression, myChain, false);
        }
      }
    }
    if ('when' in node) collectRefs(node.when, myChain, false);
    if (isRec(node.derived)) for (const v of Object.values(node.derived)) collectRefs(v, myChain, false);
    const children = Array.isArray(node.children) ? node.children : isRec(node.children) ? [node.children] : [];
    for (const child of children) walk(child, myChain, myAncestorKeys);
  };
  for (const key of Object.keys(envelopeState)) {
    decls.push({ container: envelopeState, key, ancestorKeys: new Set(), binds: [], refs: [], actions: [] });
  }
  walk(root, [envelopeState], new Set(Object.keys(envelopeState)));
  // 非法键/祖先同名：改名并同步全部引用（绑定、表达式 ref、动作键）。
  const sanitizeKey = (key: string): string => {
    let s = key.replace(/[^A-Za-z0-9_\-\u4e00-\u9fff]/gu, '-').replace(/^-+|-+$/g, '').slice(0, 64);
    if (!s || !/^[A-Za-z\u4e00-\u9fff]/u.test(s)) s = `键${s}`.slice(0, 64);
    return s;
  };
  for (const decl of decls) {
    if (validStateKey(decl.key) && !decl.ancestorKeys.has(decl.key)) continue;
    // 祖先同名时信封键是原主，只改后声明的节点键；信封自身 ancestorKeys 为空。
    let next = sanitizeKey(decl.key);
    let i = 2;
    if (next === decl.key) next = suffixedKey(next, i++);
    while (Object.hasOwn(decl.container, next) || decl.ancestorKeys.has(next)) next = suffixedKey(sanitizeKey(decl.key), i++);
    const value = decl.container[decl.key];
    delete decl.container[decl.key];
    decl.container[next] = value;
    for (const b of decl.binds) {
      if (b.via === 'bind' && isRec(b.node.bind)) {
        const cur = b.node.bind[b.prop];
        b.node.bind[b.prop] = typeof cur === 'string' ? next : { state: next };
      } else if (isRec(b.node.props)) b.node.props[b.prop] = { state: next };
    }
    for (const r of decl.refs) r.obj.ref = next;
    for (const a of decl.actions) a.key = next;
    for (const item of decl.stepTargets ?? []) item.key = next;
    decl.key = next;
  }
  // 复合值与标量声明的去向逐个裁决；合法标量/string[] 且无数组 prop 绑定者不动。
  const propsJson = new Set<string>();
  const collectProps = (node: unknown): void => {
    if (!isRec(node)) return;
    if (isRec(node.props)) for (const v of Object.values(node.props)) {
      try { const s = JSON.stringify(v); if (s) propsJson.add(s); } catch { /* 循环引用不入集 */ }
    }
    if (Array.isArray(node.children)) node.children.forEach(collectProps);
  };
  collectProps(root);
  const preserveSibling = (decl: StateDecl, original: unknown): void => {
    const extra = isRec(original) && Object.keys(original).length > 1;
    if (!extra) return;
    const key = `${decl.key}-原文`.slice(0, 64);
    if (!Object.hasOwn(decl.container, key)) decl.container[key] = jsonPreserve(original);
  };
  const preserveComposite = (decl: StateDecl, original: unknown, allowFlatten = true): void => {
    // 分配表 {甲:10,乙:20} 拍平为逐项键，提交快照可读、玩家参数不丢；
    // 标量混合数组收敛 string[]；其余 JSON 原文保存在本键。
    if (allowFlatten && isRec(original)) {
      const entries = Object.entries(original);
      if (entries.length && entries.length <= COMPOSITION_LIMITS.maxOptions
        && entries.every(([, x]) => isScalarValue(x))) {
        const flat = entries.map(([k, x]) => [`${decl.key}-${sanitizeKey(k)}`.slice(0, 64), x] as const);
        if (flat.every(([k]) => k !== decl.key && !Object.hasOwn(decl.container, k))) {
          delete decl.container[decl.key];
          for (const [k, x] of flat) decl.container[k] = x;
          return;
        }
      }
    }
    if (Array.isArray(original) && original.length <= COMPOSITION_LIMITS.maxOptions
      && original.every(x => isScalarValue(x) && x !== null)) {
      decl.container[decl.key] = original.map(x => String(x).slice(0, COMPOSITION_LIMITS.maxString));
      return;
    }
    decl.container[decl.key] = jsonPreserve(original);
  };
  for (const decl of decls) {
    const original = decl.container[decl.key];
    const arrayBinds = decl.binds.filter(b => {
      const kind = (definitions(b.node.type as string) ?? {})[b.prop];
      return typeof kind === 'string' && kind.endsWith('[]') && WRITABLE_PROPS[b.node.type as string] !== b.prop;
    });
    if (validStateValue(original) && !arrayBinds.length && !decl.actions.some(a => !validStateValue(a.value))) continue;
    let inlined = false;
    let resolved = false;
    const dropBind = (b: StateDecl['binds'][number]): void => {
      if (!historicalReplay) throw Error('unresolved composite binding');
      if (b.via === 'bind' && isRec(b.node.bind)) delete b.node.bind[b.prop];
      else if (isRec(b.node.props)) delete b.node.props[b.prop];
    };
    for (const b of decl.binds) {
      const type = b.node.type as string;
      const kind = (definitions(type) ?? {})[b.prop];
      if (kind === undefined || kind === 'Action') continue;
      const props: Rec = isRec(b.node.props) ? b.node.props : {};
      const required = (REQUIRED_PROPS[type as keyof typeof REQUIRED_PROPS] ?? []).includes(b.prop);
      if (typeof kind === 'string' && kind.endsWith('[]')) {
        if (WRITABLE_PROPS[type] === b.prop) {
          const converted = convertForArrayKind('string[]', original, historicalReplay);
          if (converted) { decl.container[decl.key] = converted; resolved = true; }
          else dropBind(b);
          continue;
        }
        const converted = convertForArrayKind(kind, original, historicalReplay);
        if (converted !== undefined) {
          props[b.prop] = cloneJson(converted);
          b.node.props = props;
          if (b.via === 'bind' && isRec(b.node.bind)) delete b.node.bind[b.prop];
          inlined = true;
        } else {
          dropBind(b);
          if (required && !(b.prop in props) && ['Series[]', 'DataRow[]', 'string[]'].includes(kind)) {
            props[b.prop] = []; b.node.props = props;
          }
        }
        continue;
      }
      const extracted = extractScalar(original);
      let coerced: unknown = NO_SCALAR;
      if (extracted !== NO_SCALAR) {
        if (Array.isArray(kind)) coerced = kind.includes(extracted as never) ? extracted
          : kind.includes(String(extracted) as never) ? String(extracted) : NO_SCALAR;
        else if (kind === 'string') coerced = extracted === null ? '' : String(extracted).slice(0, COMPOSITION_LIMITS.maxString);
        else if (kind === 'string|number') coerced = typeof extracted === 'string' || typeof extracted === 'number' ? extracted : String(extracted);
        else if (kind === 'number') coerced = typeof extracted === 'number' ? extracted
          : typeof extracted === 'string' && extracted.trim() !== '' && Number.isFinite(Number(extracted)) ? Number(extracted) : NO_SCALAR;
        else if (kind === 'boolean') coerced = typeof extracted === 'boolean' ? extracted
          : extracted === 'true' ? true : extracted === 'false' ? false : NO_SCALAR;
      }
      if (coerced !== NO_SCALAR) { decl.container[decl.key] = coerced; resolved = true; continue; }
      if (!historicalReplay && guardedProp(b.prop)) throw Error('unresolved guard state');
      dropBind(b);
      if (kind === 'string' || kind === 'string|number') {
        props[b.prop] = readableText(original); b.node.props = props; inlined = true;
      } else if (required && !(b.prop in props)) {
        props[b.prop] = Array.isArray(kind) ? kind[0] : kind === 'boolean' ? false : 0;
        b.node.props = props;
      }
    }
    if (resolved || validStateValue(decl.container[decl.key])) {
      if (!validStateValue(original)) preserveSibling(decl, original);
      // 动作值复合/类型不符：收敛到与声明同型，不整树拒绝。
      const declared = decl.container[decl.key];
      for (const a of decl.actions) {
        if (validStateValue(a.value)
          && (Array.isArray(declared) ? Array.isArray(a.value)
            : declared === null ? a.value === null
            : a.value !== null && !Array.isArray(a.value) && typeof a.value === typeof declared)) continue;
        if (!historicalReplay) throw Error('unresolved local action value');
        const ex = extractScalar(a.value);
        a.value = Array.isArray(declared) ? (convertForArrayKind('string[]', a.value, historicalReplay) ?? [])
          : declared === null ? null
          : ex !== NO_SCALAR && typeof ex === typeof declared ? ex
          : typeof declared === 'string' ? jsonPreserve(a.value)
          : typeof declared === 'number' ? (typeof ex === 'number' ? ex : 0)
          : ex === true;
      }
      continue;
    }
    if (inlined && !decl.refs.length && !decl.actions.length) { delete decl.container[decl.key]; continue; }
    if (!inlined && !decl.refs.length && !decl.actions.length && !decl.binds.length) {
      // 无绑定复合若与树上 props 字面逐字重复（数据已展示），删键无损；
      // 否则拍平/JSON 保存，玩家参数进提交快照。
      let dup = false;
      try { dup = propsJson.has(JSON.stringify(original) ?? ''); } catch { dup = false; }
      if (dup) { delete decl.container[decl.key]; continue; }
    }
    if (decl.refs.length) {
      const extracted = extractScalar(original);
      if (extracted !== NO_SCALAR && isScalarValue(extracted)) {
        decl.container[decl.key] = extracted;
        preserveSibling(decl, original);
        continue;
      }
      preserveComposite(decl, original, false);
      // 嵌套表达式里的 ref 求不出数：换字面 0 保整式；裸 ref 保留，展示 JSON 原文。
      // A nonnumeric relation must never become an invented zero in a new work.
      if (historicalReplay) { for (const r of decl.refs) if (r.nested) { delete r.obj.ref; r.obj.literal = 0; } }
      else if (decl.refs.some(r => r.nested)) throw Error('unresolved composite relation');
      continue;
    }
    preserveComposite(decl, original, decl.actions.length === 0);
    const declared = decl.container[decl.key];
    for (const a of decl.actions) {
      if (!validStateValue(a.value) || typeof a.value !== typeof declared || Array.isArray(a.value) !== Array.isArray(declared)) {
        if (!historicalReplay) throw Error('unresolved local action value');
        a.value = Array.isArray(declared) ? (convertForArrayKind('string[]', a.value, historicalReplay) ?? [])
          : typeof declared === 'string' ? jsonPreserve(a.value) : a.value;
      }
    }
  }
}

/* bind 目标非法/不存在 salvage（compact 量跑实测 NET 两例：props 已写字面值
   却另加 bind:{data:{state:"关系网.数据"}}，点号路径 Invalid reference 整树
   回退；另一例 props 无字面、数据在嵌套 state 关系.节点 里）。
   裁决：props 有字面值且 bind 目标非法/未声明 → 丢 bind 保字面（只读）；
   点号路径能在 state 树里解析 → 只读内联进 props、可写拍平声明新键保
   玩家参数；宿主路径（stats.财产 等）误写成 state → 转 data 只读绑定；
   未声明只读无字面 → 丢 bind、必填补种类默认值；未声明可写 → 自动声明
   初值保交互捕获（丢 bind 会让控件选择进不了提交）。派生名绑定不碰
   （normalizeNode 转表达式）。pre/post 各跑一遍，pre 必须在 composite
   salvage 之前，否则嵌套 state 先被 JSON 化、路径解析不回来。 */
const HOST_DATA_ROOTS = new Set(['character', 'dash', 'stats', 'ledger', 'tujian']);
function salvageInvalidBinds(root: unknown, envelopeState: Rec, historicalReplay: boolean): void {
  if (!isRec(root)) return;
  const derivedNames = new Set<string>();
  // 可写控件 props.name 计数：bind 键写错/未声明时，唯一 name 即字段身份
  // （创角灵根 bind 到「不存在的键」应回正为灵根，否则提交答案错键）；
  // name 重复时不用，免多个控件共享同一 state。
  const writableNameCounts = new Map<string, number>();
  const collectDerived = (n: unknown): void => {
    if (!isRec(n)) return;
    if (isRec(n.derived)) for (const k of Object.keys(n.derived)) derivedNames.add(k);
    if (typeof n.type === 'string' && WRITABLE_PROPS[n.type] !== undefined
      && isRec(n.props) && typeof n.props.name === 'string') {
      writableNameCounts.set(n.props.name, (writableNameCounts.get(n.props.name) ?? 0) + 1);
    }
    if (Array.isArray(n.children)) n.children.forEach(collectDerived);
  };
  collectDerived(root);
  const sanitize = (key: string): string => {
    let s = key.replace(/[^A-Za-z0-9_\-\u4e00-\u9fff]/gu, '-').replace(/^-+|-+$/g, '').slice(0, 64);
    if (!s || !/^[A-Za-z\u4e00-\u9fff]/u.test(s)) s = `键${s}`.slice(0, 64);
    return s;
  };
  const resolvePath = (chain: Rec[], key: string): { found: boolean; value?: unknown } => {
    const segments = key.split('.');
    if (segments.length < 2 || segments.some(s => !s)) return { found: false };
    for (let i = chain.length - 1; i >= 0; i--) {
      if (!Object.hasOwn(chain[i]!, segments[0]!)) continue;
      let cur: unknown = chain[i]![segments[0]!];
      for (const seg of segments.slice(1)) {
        if (isRec(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
        else if (Array.isArray(cur) && /^\d+$/.test(seg) && Number(seg) < cur.length) cur = cur[Number(seg)];
        else return { found: false };
      }
      return { found: true, value: cur };
    }
    return { found: false };
  };
  const inlineValue = (kind: unknown, value: unknown): { ok: boolean; value?: unknown } => {
    if (typeof kind === 'string' && kind.endsWith('[]')) {
      const converted = convertForArrayKind(kind, value, historicalReplay);
      return converted !== undefined ? { ok: true, value: cloneJson(converted) } : { ok: false };
    }
    const extracted = extractScalar(value);
    if (Array.isArray(kind)) {
      return extracted !== NO_SCALAR && kind.includes(extracted as never)
        ? { ok: true, value: extracted } : { ok: false };
    }
    if (kind === 'string' || kind === 'string|number') {
      return { ok: true, value: extracted !== NO_SCALAR
        ? (kind === 'string|number' && typeof extracted === 'number' ? extracted : String(extracted ?? ''))
        : readableText(value) };
    }
    if (kind === 'number') {
      const n = typeof extracted === 'number' ? extracted
        : typeof extracted === 'string' && extracted.trim() !== '' && Number.isFinite(Number(extracted)) ? Number(extracted) : NaN;
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
    }
    if (kind === 'boolean') {
      return typeof extracted === 'boolean' ? { ok: true, value: extracted }
        : extracted === 'true' ? { ok: true, value: true }
        : extracted === 'false' ? { ok: true, value: false } : { ok: false };
    }
    return { ok: false };
  };
  const defaultFor = (kind: unknown): unknown =>
    typeof kind === 'string' && kind.endsWith('[]') ? []
    : Array.isArray(kind) ? kind[0]
    : kind === 'boolean' ? false
    : kind === 'number' ? 0 : '';
  const walk = (node: unknown, chain: Rec[]): void => {
    if (!isRec(node) || typeof node.type !== 'string') return;
    const own = isRec(node.state) ? node.state : undefined;
    const myChain = own ? [...chain, own] : chain;
    const type = node.type;
    const props: Rec = isRec(node.props) ? node.props : {};
    const declared = (key: string): boolean => myChain.some(c => Object.hasOwn(c, key));
    // 一条绑定（bind[prop] 或 props[prop] 里的 {state} 形）的裁决；
    // 返回 undefined=删除该绑定，'keep'=不动，其余为替换后的绑定值。
    const judge = (prop: string, key: string, literal: unknown, hasLiteral: boolean): unknown => {
      if (declared(key) || derivedNames.has(key)) return 'keep';
      // Never replace an unresolved visibility/disabled guard with an enabling default.
      if (!historicalReplay && guardAlias(prop)) return 'keep';
      const kind = (definitions(type) ?? {})[prop];
      const writable = WRITABLE_PROPS[type] === prop;
      const resolved = resolvePath(myChain, key);
      if (writable) {
        if (!historicalReplay) return 'keep';
        // 可写永不丢捕获：拍平/消毒出合法键自动声明，初值取字面（合法时）
        // 或路径解析值（收敛合法形），否则种类默认。
        const nameKey = typeof props.name === 'string' && validStateKey(props.name)
          && writableNameCounts.get(props.name) === 1 ? props.name : undefined;
        let flat = nameKey ?? sanitize(key.split('.').join('-'));
        let i = 2;
        while (!nameKey && declared(flat) && envelopeState[flat] === undefined) flat = suffixedKey(sanitize(key.split('.').join('-')), i++);
        if (!Object.hasOwn(envelopeState, flat)) {
          const seed: { ok: boolean; value?: unknown } = resolved.found ? inlineValue(kind, resolved.value) : { ok: false };
          const seeded = hasLiteral && validStateValue(literal) ? literal
            : seed.ok && validStateValue(seed.value) ? seed.value
            : type === 'Checkbox' ? []
            : type === 'Slider' ? (typeof props.min === 'number' ? props.min : 0)
            : type === 'Input' && props.type === 'number' ? 0 : '';
          envelopeState[flat] = cloneJson(seeded);
        }
        return { state: flat };
      }
      if (hasLiteral && historicalReplay) return undefined; // 历史回放沿用字面降级
      if (resolved.found) {
        const inlined = inlineValue(kind, resolved.value);
        if (inlined.ok) { props[prop] = inlined.value; node.props = props; return undefined; }
      }
      if (key.includes('.') && HOST_DATA_ROOTS.has(key.split('.')[0]!)) return { data: key };
      if (!historicalReplay) return 'keep';
      const required = (REQUIRED_PROPS[type as keyof typeof REQUIRED_PROPS] ?? []).includes(prop);
      if (required && kind !== undefined && (historicalReplay || (kind !== 'number' && kind !== 'string|number' && kind !== 'Series[]'))) { props[prop] = defaultFor(kind); node.props = props; }
      return undefined;
    };
    const stateKeyOf = (b: unknown): string | undefined => {
      let x = b;
      while (isRec(x) && Object.keys(x).length === 1 && isRec(x.value) && 'state' in x.value) x = x.value;
      if (typeof x === 'string') return x;
      if (isRec(x) && Object.keys(x).length === 1 && typeof x.state === 'string') return x.state;
      return undefined;
    };
    if (isRec(node.bind)) {
      for (const [prop, b] of Object.entries(node.bind)) {
        const key = stateKeyOf(b);
        if (key !== undefined) {
          const verdict = judge(prop, key, props[prop], prop in props);
          if (verdict === undefined) delete node.bind[prop];
          else if (verdict !== 'keep') node.bind[prop] = verdict;
          continue;
        }
        // 表达式绑定：点号 ref 能解析为标量就落字面；含非法/未声明 ref
        // 且 props 有字面值时丢 bind 保字面，无字面留给校验（不猜式子）。
        if (isRec(b) && 'expression' in b) {
          let badRef = false;
          const fixRefs = (v: unknown): void => {
            if (Array.isArray(v)) { v.forEach(fixRefs); return; }
            if (!isRec(v)) return;
            if (Object.keys(v).length === 1 && typeof v.ref === 'string') {
              const ref = v.ref;
              if (declared(ref) || derivedNames.has(ref)) return;
              const resolved = resolvePath(myChain, ref);
              const extracted = resolved.found ? extractScalar(resolved.value) : NO_SCALAR;
              if (extracted !== NO_SCALAR && isScalarValue(extracted)) {
                delete v.ref; v.literal = extracted;
              } else badRef = true;
              return;
            }
            Object.values(v).forEach(fixRefs);
          };
          fixRefs(b.expression);
          if (badRef && prop in props && historicalReplay) delete node.bind[prop];
        }
      }
    }
    // props 里 {state:键} 绑定形（normalizeNode 会搬 bind）：非法目标先裁决，
    // 否则搬过去后字面已删、只能补默认值丢数据。
    if (isRec(node.props)) {
      for (const [prop, v] of Object.entries(node.props)) {
        if (prop === 'action' || !isRec(v) || Object.keys(v).length !== 1 || typeof v.state !== 'string') continue;
        if (isRec(node.bind) && prop in node.bind) continue; // bind 胜出，props 形将被删
        const verdict = judge(prop, v.state, undefined, false);
        if (verdict === undefined) { if (!(prop in props) || props[prop] === v) delete props[prop]; }
        else if (verdict !== 'keep') props[prop] = verdict;
      }
    }
    const children = Array.isArray(node.children) ? node.children : isRec(node.children) ? [node.children] : [];
    for (const child of children) walk(child, myChain);
  };
  walk(root, [envelopeState]);
}

function normalizeNode(node: unknown, specState: Rec, outerScope: Map<string, Definition>, hasSubmit: boolean, historicalReplay: boolean): void {
  if (!isRec(node) || typeof node.type !== 'string') return;
  const scope = new Map(outerScope);
  if (isRec(node.derived)) {
    for (const [name, value] of Object.entries(node.derived)) {
      if (validDerivedKey.test(name)) scope.set(name, { value: unwrapExpression(value), scope });
    }
  }
  delete node.derived;
  // repeat 对象形 {data:路径}/{dataRef:路径} 收敛为字符串路径；展开在宿主边界（hostData），
  // 解析层无宿主数据，只放行不展开，模板子树照常规范化。
  if (isRec(node.repeat)) {
    const path = typeof node.repeat.data === 'string' ? node.repeat.data
      : typeof node.repeat.dataRef === 'string' ? node.repeat.dataRef : undefined;
    if (path === undefined) { if (!historicalReplay) throw Error('invalid repeat'); delete node.repeat; } else node.repeat = path;
  } else if (node.repeat !== undefined && typeof node.repeat !== 'string') { if (!historicalReplay) throw Error('invalid repeat'); delete node.repeat; }
  if ('when' in node) {
    const when = normalizeWhen(node.when);
    if (when === undefined) { if (historicalReplay) delete node.when; }
    else node.when = expandExpression(when, scope, historicalReplay);
  }
  // A live legacy table already becomes a DataGrid. Resolve it before
  // pruning unknown attributes, or a row predicate can be silently stripped.
  let type = node.type;
  if (!historicalReplay && type==='Table' && [node,node.props,node.bind].some(v=>isRec(v)&&Object.hasOwn(v,'filterBy'))) {
    type='DataGrid'; node.type=type;
  }
  const fields = definitions(type);
  const names = fields ? Object.keys(fields) : [];
  const required: readonly string[] = REQUIRED_PROPS[type as keyof typeof REQUIRED_PROPS] ?? [];
  if (fields) {
    const props: Rec = isRec(node.props) ? node.props : {};
    const propAliases = !historicalReplay ? LIVE_PROP_ALIASES[type] : undefined;
    for (const key of Object.keys(node)) {
      if (NODE_KEYS.has(key)) continue;
      if (Object.hasOwn(fields, key)) {
        // 两套冲突条件不能合并。保留冲突键交给节点修剪整支丢弃，不影响后续兄弟。
        if (!historicalReplay && (guardAlias(key) || key==='filterBy') && Object.hasOwn(props,key) && JSON.stringify(props[key])!==JSON.stringify(node[key])) return;
        if (!(key in props)) props[key] = node[key];
        delete node[key];
      } else if (!historicalReplay && guardAlias(key)) {
        throw Error('unresolved node guard');
      } else if (propAliases && propAliases[key] && Object.hasOwn(fields, propAliases[key])) {
        const target = propAliases[key];
        if (!(target in props) && !(isRec(node.bind) && target in node.bind)) props[target] = node[key];
        delete node[key];
      } else if (ALL_PROP_NAMES.has(key)) {
        // 该参数不属于此组件（如 Column 的 padding）：装饰性误放，丢弃不整树失败。
        delete node[key];
      }
    }
    if (propAliases) {
      for (const [aliasKey, target] of Object.entries(propAliases)) {
        if (aliasKey in props && Object.hasOwn(fields, target)) {
          if (!(target in props) && !(isRec(node.bind) && target in node.bind)) props[target] = props[aliasKey];
          delete props[aliasKey];
        }
      }
    }
    if (Object.keys(props).length) node.props = props;
    // props 层未知参数（模型猜的名字）：丢弃不整树失败；必填参数都在注册表内，不受影响。
    for (const key of Object.keys(props)) if (!Object.hasOwn(fields, key)) {
      if (!historicalReplay && guardAlias(key)) throw Error('unresolved property guard');
      delete props[key];
    }
    // gap/padding 是档位 0–4，模型常写像素值，钳到上限。
    for (const key of ['gap', 'padding'] as const) {
      const v = props[key];
      if (typeof v === 'number' && Number.isFinite(v)) props[key] = Math.max(0, Math.min(4, Math.round(v > 4 ? 4 : v)));
    }
    if (!historicalReplay) {
      if (['Container', 'Row', 'Column'].includes(type)) {
        if (props.grow === true) props.grow = 1;
        else if (props.grow === false) delete props.grow;
        else if (typeof props.grow === 'number' && Number.isFinite(props.grow)) {
          if (props.grow <= 0) delete props.grow;
          else props.grow = Math.max(1, Math.min(3, Math.round(props.grow)));
        }
        if (typeof props.span === 'number' && Number.isFinite(props.span)) {
          if (props.span <= 0) delete props.span;
          else props.span = Math.max(1, Math.min(4, Math.round(props.span)));
        }
      }
      if (type === 'Container' && typeof props.maxWidth === 'number' && Number.isFinite(props.maxWidth)) {
        props.maxWidth = props.maxWidth <= 480 ? 'narrow' : props.maxWidth <= 720 ? 'prose' : props.maxWidth <= 960 ? 'wide' : 'full';
      }
      if (type === 'Grid') {
        if (typeof props.columns === 'number' && Number.isFinite(props.columns)) {
          props.columns = Math.max(1, Math.min(4, Math.round(props.columns)));
        } else if (props.columns === undefined && !(isRec(node.bind) && 'columns' in node.bind)) {
          props.columns = 2;
        }
      }
    }
    // tone 别名收敛到注册表枚举。
    if (typeof props.tone === 'string') {
      const aliases = TONE_ALIASES[type] ?? TONE_ALIASES.default;
      if (aliases[props.tone]) props.tone = aliases[props.tone];
    }
    // Table/DataGrid 简写：columns 字符串数组、rows 数组行。
    if (type === 'Table' || type === 'DataGrid') {
      if (Array.isArray(props.columns) && props.columns.every(c => typeof c === 'string')) {
        const labels = props.columns as string[];
        // A positional heading is display copy, not a state key. Only alias
        // unambiguous literal matrices; never guess fields in object rows.
        const positional = !historicalReplay && Array.isArray(props.rows) && props.rows.every(Array.isArray)
          && !isRec(node.bind) && new Set(labels).size === labels.length;
        const taken = new Set<unknown>([...labels, props.filterBy, props.orderBy]);
        let serial = 0;
        props.columns = labels.map(label => {
          if (!positional || validStateKey(label) || ['__proto__','prototype','constructor'].includes(label)) return { key: label, label };
          let key: string;
          do { key = 'col' + (++serial); } while (taken.has(key));
          if (props.filterBy === label) props.filterBy = key;
          if (props.orderBy === label) props.orderBy = key;
          return { key, label };
        });
      }
      if (historicalReplay && Array.isArray(props.rows)) {
        props.rows = (props.rows as unknown[]).map(row => isRec(row)
          ? Object.fromEntries(Object.entries(row).map(([k, v]) => [k,
              isRec(v) && typeof v.ref === 'string' ? (specState[v.ref] ?? '')
              : isRec(v) ? '' : v]))
          : row);
      }
      if (Array.isArray(props.columns) && Array.isArray(props.rows)) {
        const keys = (props.columns as unknown[]).map(c => isRec(c) && typeof c.key === 'string' ? c.key : '');
        // Leave malformed rows invalid for local pruning, without aborting
        // normalization of the next sibling.
        const wrongWidth = !historicalReplay && props.rows.some(row =>
          Array.isArray(row) ? row.length !== keys.length : typeof row === 'string' && keys.length !== 1);
        if (!wrongWidth) props.rows = (props.rows as unknown[]).map(row =>
          Array.isArray(row) || typeof row === 'string' ? Object.fromEntries(keys.map((k, i) => [k, Array.isArray(row) ? row[i] ?? '' : i === 0 ? row : ''])) : row);
      }
      if (!historicalReplay && scope.size && Array.isArray(props.rows)) {
        // Rows are read-only expressions, like Metric and when. Expand the
        // same named aliases before prepareCells validates references; never
        // interpret a heading, literal cell or another prop as an expression.
        const budget = { left: 1024 };
        props.rows = props.rows.map((row, index) =>
          index >= COMPOSITION_LIMITS.maxRows || !isRec(row) ? row :
          Object.fromEntries(Object.entries(row).map(([key, cell]) => [key,
            isRec(cell) ? expandExpression(cell, scope, false, new Set(), budget) : cell])));
      }
    }
    // props 里写绑定形（disabled:{expression:…}、value:{ref}/{state}）：搬到 bind，bind 已有则 bind 胜出。
    for (const key of Object.keys(props)) {
      const v = props[key];
      if (key === 'action') continue;
      // props 整串占位 "{data:.name}"（确认轮实测）：无歧义 DataRef，搬 bind。
      const placeholder = typeof v === 'string' ? v.match(/^\{data:"?([^{}"]+)"?\}$/) : null;
      if (placeholder) {
        const bind: Rec = isRec(node.bind) ? node.bind : {};
        if (!(key in bind)) bind[key] = { data: placeholder[1] };
        node.bind = bind;
        delete props[key];
        continue;
      }
      if (!isRec(v)) continue;
      const ks = Object.keys(v);
      // props 里写 DataRef（value/text:{data:路径}，repeat 量跑 13/13 check 失败同形）：搬 bind，宿主展开。
      if (ks.length === 1 && (typeof v.data === 'string' || typeof v.dataRef === 'string')) {
        const bind: Rec = isRec(node.bind) ? node.bind : {};
        if (!(key in bind)) bind[key] = { data: typeof v.data === 'string' ? v.data : v.dataRef };
        node.bind = bind;
        delete props[key];
        continue;
      }
      // 绑定形四种：{expression}/{ref}/{state} 单键、裸 {op,args}、裸 {literal}（disabled 直接写表达式是 V3 高频）。
      const bareExpr = (ks.length === 2 && typeof v.op === 'string' && Array.isArray(v.args)) || (ks.length === 1 && 'literal' in v);
      if (bareExpr || (ks.length === 1 && ('expression' in v || typeof v.ref === 'string' || typeof v.state === 'string'))) {
        const bind: Rec = isRec(node.bind) ? node.bind : {};
        if (!(key in bind)) bind[key] = 'state' in v && ks.length === 1 ? { state: v.state } : { expression: 'expression' in v && ks.length === 1 ? v.expression : bareExpr ? v : { ref: v.ref } };
        node.bind = bind;
        delete props[key];
      }
    }
    // 数值/布尔字符串强制（模型把数字写成 "100"）；options 字符串展开、数值 value 转字符串。
    for (const key of names) {
      const def = fields[key];
      if (!(key in props)) continue;
      const v = props[key];
      if (def === 'number' && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) props[key] = Number(v);
      // 数值 prop 写成说明文字（delta:"上限 50"）：非必填丢弃，不整树失败。
      else if (def === 'number' && typeof v !== 'number' && !required.includes(key)) delete props[key];
      else if (def === 'boolean' && typeof v === 'string') {
        const token=v.trim().toLowerCase();
        if (historicalReplay || ['true','false','on','off','yes','no'].includes(token)) props[key] = !['false','none','off','no',''].includes(token);
      }
      else if (def === 'boolean' && typeof v === 'number' && (historicalReplay || v===0 || v===1)) props[key] = v !== 0;
      else if (def === 'string' && (typeof v === 'number' || typeof v === 'boolean')) props[key] = String(v);
      else if (def === 'Option[]' && Array.isArray(v)) {
        props[key] = v.map(o => typeof o === 'string' ? { value: o, label: o }
          : isRec(o) ? { ...o, ...(typeof o.value === 'number' ? { value: String(o.value) } : {}), ...(o.label === undefined && typeof o.value === 'string' ? { label: o.value } : {}) } : o);
      }
    }
    if (props.tone === 'default' && type !== 'StatusBadge' && (historicalReplay || !['Text','Title','Caption','Metric'].includes(type))) delete props.tone;
    // 仅历史回放沿用旧数组动作兼容；新作品交给现有校验拒绝歧义。
    if (historicalReplay && Array.isArray(props.action)) {
      const acts = props.action.filter(isRec);
      props.action = acts.find(a => a.type === 'submitIntent') ?? acts[0];
      if (!props.action) delete props.action;
    }
    // Checkbox 绑字符串 state 是单选误写：转 Radio。
    if (type === 'Checkbox' && isRec(node.bind) && isRec(node.bind.value) && typeof node.bind.value.state === 'string'
      && typeof specState[node.bind.value.state] === 'string') node.type = 'Radio';
    // Chart data 数字数组简写 -> Series[]。
    if (type === 'Chart' && Array.isArray(props.data) && props.data.every(v => typeof v === 'number')) {
      props.data = [{ label: '', values: props.data }];
    }
    // 单选控件把选项写成子卡片（Radio children=[Card>Label]）：子卡首个 Label/Text 作选项。
    if (['Radio', 'Segmented', 'Select', 'Checkbox'].includes(type) && !Array.isArray(props.options) && Array.isArray(node.children)) {
      const firstText = (n: unknown): string | undefined => {
        if (!isRec(n)) return undefined;
        if (isRec(n.props) && typeof n.props.text === 'string' && n.props.text.trim()) return n.props.text;
        if (Array.isArray(n.children)) for (const c of n.children) { const t = firstText(c); if (t) return t; }
        return undefined;
      };
      const simpleLabel = (n:unknown):boolean => isRec(n) && Object.keys(n).every(k=>['type','props','children'].includes(k)) && (
        (['Label','Text'].includes(String(n.type)) && isRec(n.props) && Object.keys(n.props).length===1 && typeof n.props.text==='string' && n.props.text.trim()!=='' && n.children===undefined) ||
        (['Card','Container','Row','Column'].includes(String(n.type)) && (n.props===undefined || (isRec(n.props)&&Object.keys(n.props).length===0)) && Array.isArray(n.children)&&n.children.length===1&&simpleLabel(n.children[0])));
      const labels = (node.children as unknown[]).map(firstText).filter((t): t is string => !!t);
      if (!historicalReplay && (!node.children.every(simpleLabel) || new Set(labels).size !== labels.length)) {
        // 不能把带条件、动作或重名的子项拍成无条件选项。取消无效控件的写入，
        // 仅保留可核对的说明文字和原 when；父级自带 guard 时，修剪层禁止提升。
        if (isRec(node.bind) && Object.keys(node.bind).length === 1 && 'value' in node.bind) delete node.bind;
        node.children = node.children.filter(child => {
          if (!isRec(child) || !['Text', 'Label'].includes(String(child.type))) return false;
          const { when, ...label } = child;
          return simpleLabel(label);
        });
      } else if (labels.length) { props.options = labels.map(t => ({ value: t, label: t })); delete node.children; }
    }
    // 数量用 Radio/Segmented/Select 选（选项全数值、绑数值/空串 state）：转 Slider。
    // Radio value 只收字符串、state 却是数值供总价表达式用，两头必坏一头；Slider 两头都通。
    if (['Radio', 'Segmented', 'Select'].includes(type) && Array.isArray(props.options) && isRec(node.bind)
      && isRec(node.bind.value) && typeof node.bind.value.state === 'string'
      && (typeof specState[node.bind.value.state] === 'number' || specState[node.bind.value.state] === '')) {
      const values = (props.options as unknown[]).map(o => isRec(o) ? Number(o.value) : NaN);
      const sorted = [...values].sort((a, b) => a - b);
      const diffs = sorted.slice(1).map((v, i) => v - sorted[i]);
      // A slider cannot encode disabled options, descriptive labels or an unselected value.
      const lossless = typeof specState[node.bind.value.state] === 'number' && Object.keys(props).every(k=>['name','label','options','unit','disabled'].includes(k)) && (props.options as unknown[]).every((o,i) =>
        isRec(o) && Object.keys(o).every(k => ['label','value','disabled'].includes(k)) &&
        (o.disabled === undefined || o.disabled === false) && o.label === o.value &&
        typeof o.value === 'string' && String(values[i]) === o.value && values[i] === sorted[i]);
      if ((historicalReplay || lossless) && values.length >= 2 && values.every(Number.isFinite) && diffs.every(d => d > 0 && Math.abs(d - diffs[0]) < 1e-9)) {
        const name = typeof props.name === 'string' && props.name ? props.name : node.bind.value.state;
        node.type = 'Slider';
        node.props = { name, label: typeof props.label === 'string' ? props.label : name, min: sorted[0], max: sorted[sorted.length - 1], step: diffs[0],
          ...(typeof props.unit === 'string' ? { unit: props.unit } : {}), ...(typeof props.disabled === 'boolean' ? { disabled: props.disabled } : {}) };
        if (specState[node.bind.value.state] === '') specState[node.bind.value.state] = sorted[0];
      }
    }
    // Segmented 只收 2–4 选项：单选/多选越界转 Radio（同为单选语义，不丢选项）。
    if (node.type === 'Segmented' && Array.isArray(props.options) && (props.options.length < 2 || props.options.length > 4)) node.type = 'Radio';
    // Value 把 {ref} 写进 props.value：转 bind 表达式。
    if (type === 'Value' && isRec(props.value) && typeof props.value.ref === 'string') {
      const bind: Rec = isRec(node.bind) ? node.bind : {};
      if (!('value' in bind)) bind.value = { expression: { ref: props.value.ref } };
      node.bind = bind;
      delete props.value;
    }
    // 原创意图归一（正式模式）：自拟 submitIntent 名转方向，宿主统一确认行动。
    const action = props.action;
    if (type === 'Button' && isRec(action) && action.type === 'updateLocalState' && Array.isArray(action.set)) {
      for (const item of action.set) if (isRec(item) && Object.hasOwn(item,'expression')) {
        item.expression = expandExpression(item.expression, scope, historicalReplay);
      }
    }
    if (type === 'Button' && isRec(action) && action.type === 'submitIntent'
      && Object.keys(action).length === 3 && typeof action.value === 'string'
      && Object.hasOwn(action, 'intent') && action.intent === action.value) delete action.intent;
    if (type === 'Button' && isRec(action) && action.type === 'submitIntent'
      && typeof action.value === 'string' && action.value.trim() && !KNOWN_INTENTS.has(action.value)) {
      const chosen = action.value;
      if (historicalReplay) {
        if (!('行动' in specState) || specState['行动'] === '') specState['行动'] = chosen;
      } else {
        if (!('行动' in specState)) specState['行动'] = '';
        if (typeof specState['行动'] === 'string') {
          // 模型自带 set（参数）不覆盖：方向并入同一 set 数组一起落。
          const prior = Array.isArray(action.set) ? action.set.filter(x => isRec(x) && x.key !== '行动')
            : isRec(action.set) && action.set.key !== '行动' ? [action.set] : [];
          action.set = prior.length ? [...prior, { key: '行动', value: chosen }] : { key: '行动', value: chosen };
        }
      }
      action.value = '确认行动';
    }
  }
  if (fields && isRec(node.props)) {
    // 枚举值不在注册表内：已知别名收敛，其余非必填直接丢弃，不整树失败。
    const enumMap = historicalReplay ? ENUM_ALIASES : LIVE_ENUM_ALIASES;
    for (const key of names) {
      const def = fields[key];
      if (!Array.isArray(def) || !(key in node.props)) continue;
      const v = node.props[key];
      if (def.includes(v as never)) continue;
      const alias = typeof v === 'string' ? (enumMap[key]?.[v] ?? ENUM_ALIASES[key]?.[v]) : undefined;
      if (alias && def.includes(alias as never)) node.props[key] = alias;
      else if (!required.includes(key)) delete node.props[key];
    }
  }
  // bind.action 是动作误放进 bind：搬回 props.action。
  if (isRec(node.bind) && isRec(node.bind.action)) {
    const props: Rec = isRec(node.props) ? node.props : {};
    if (!('action' in props)) props.action = node.bind.action;
    node.props = props; delete node.bind.action;
  }
  // bind.when 是条件误放进 bind：搬回 node.when。
  if (isRec(node.bind) && 'when' in node.bind) {
    if (!historicalReplay && 'when' in node) return; // 保留非法 bind.when，由修剪层隔离整支。
    if (!('when' in node)) { const raw = unwrapExpression(isRec(node.bind.when) ? node.bind.when.expression ?? node.bind.when : node.bind.when); const w = normalizeWhen(raw); if (w !== undefined) node.when = expandExpression(w, scope, historicalReplay); else if (!historicalReplay) node.when = raw === undefined ? null : raw; }
    delete node.bind.when;
  }
  // Table/DataGrid rows/columns 绑到 state 数组：静态数据搬 props，删 bind 与该 state 键。
  if ((type === 'Table' || type === 'DataGrid') && isRec(node.bind)) {
    for (const key of ['rows', 'columns']) {
      const b = node.bind[key];
      if (isRec(b) && typeof b.state === 'string' && Array.isArray(specState[b.state])) {
        if (!historicalReplay) throw Error('unresolved table state binding');
        const props: Rec = isRec(node.props) ? node.props : {};
        if (!(key in props)) props[key] = specState[b.state];
        node.props = props; delete node.bind[key]; delete specState[b.state];
      }
    }
  }
  // 空白数字 Input 是未回答；Slider 才有确定的区间起点。
  // bind 简写收敛 + props/bind 同键删字面（bind 胜出，初值由 state 决定，无歧义）。
  if (isRec(node.bind)) {
    for (const key of Object.keys(node.bind)) {
      let b = node.bind[key];
      // bind {dataRef:路径} -> {data:路径}（DataRef 别名收敛，展开在宿主边界）
      if (isRec(b) && Object.keys(b).length === 1 && typeof b.dataRef === 'string') b = { data: b.dataRef };
      // bind {derived:名} -> 表达式引用；{derived:{op,…}} 对象形同理（强模型实测）
      if (isRec(b) && Object.keys(b).length === 1 && typeof b.derived === 'string') b = { expression: { ref: b.derived } };
      if (isRec(b) && Object.keys(b).length === 1 && isRec(b.derived)) b = { expression: b.derived };
      b = normalizeBinding(b);
      if (isRec(b) && Object.keys(b).length === 1 && typeof b.dataRef === 'string') b = { data: b.dataRef };
      // bind {state:派生名}：派生不是 state，转表达式引用（复跑 Unknown reference 主因）
      if (isRec(b) && typeof b.state === 'string' && !(b.state in specState) && scope.has(b.state)) b = { expression: { ref: b.state } };
      // 可写 prop 绑表达式 {ref:state键} -> state 绑定；复杂表达式且 name 是 state 键 -> 绑 name
      const writable = WRITABLE_PROPS[type] === 'value' && key === 'value';
      if (writable && isRec(b) && isRec(b.expression)) {
        const e = b.expression;
        if (Object.keys(e).length === 1 && typeof e.ref === 'string' && e.ref in specState) b = { state: e.ref };
        else if (historicalReplay && isRec(node.props) && typeof node.props.name === 'string' && node.props.name in specState) b = { state: node.props.name };
      }
      // 复杂 prop（Table rows/columns、options、data）绑表达式求不出数组：丢 bind，props 字面胜出。
      const kind = (definitions(type) ?? {})[key];
      if (typeof kind === 'string' && kind.endsWith('[]') && isRec(b) && 'expression' in b) { if (!historicalReplay) throw Error('unresolved array expression'); delete node.bind[key]; continue; }
      // tone 绑定表达式里的别名字面量按本组件枚举收敛（Progress muted->default 等）。
      if (key === 'tone' && Array.isArray(kind) && isRec(b) && 'expression' in b) {
        const aliases = TONE_ALIASES[type] ?? TONE_ALIASES.default;
        const fix = (x: string): string => kind.includes(x as never) ? x
          : aliases[x] && kind.includes(aliases[x] as never) ? aliases[x]
          : kind.includes('default' as never) ? 'default' : kind[0] as string;
        const mapLit = (v: unknown): unknown => Array.isArray(v) ? v.map(mapLit)
          : isRec(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'literal' && typeof x === 'string' ? fix(x) : mapLit(x)])) : v;
        b = { expression: mapLit(b.expression) };
      }
      node.bind[key] = b;
    }
    if (isRec(node.props)) for (const key of Object.keys(node.bind)) {
      if (!historicalReplay && guardAlias(key) && Object.hasOwn(node.props,key)) throw Error('conflicting bound guard');
      delete node.props[key];
    }
  }
  // A numeric input's blank must survive live normalization. Historical normalization retains its old behavior.
  if (isRec(node.bind) && isRec(node.bind.value) && typeof node.bind.value.state === 'string'
    && specState[node.bind.value.state] === ''
    && (node.type === 'Slider' || (historicalReplay && node.type === 'Input' && isRec(node.props) && node.props.type === 'number'))) {
    specState[node.bind.value.state] = node.type === 'Slider' && isRec(node.props) && typeof node.props.min === 'number' ? node.props.min : 0;
  }
  // bind 键写错位：文本类组件 bind.value 实际是数值展示，转 Value 组件。
  if (isRec(node.bind) && fields && !Object.hasOwn(fields, 'value') && (Object.hasOwn(fields, 'text') || Object.hasOwn(fields, 'label')) && 'value' in node.bind) {
    node.type = 'Value';
    node.props = { unit: '' };
    node.bind = { value: node.bind.value };
  }
  // 文本/icon 位绑数值表达式（Text text=剩余量、StatusBadge icon=剩余灵石）：转 Value 展示数值。
  if (isRec(node.bind) && ['Text', 'Label', 'Caption', 'Title', 'StatusBadge'].includes(node.type as string)) {
    for (const key of ['text', 'icon']) {
      const b = node.bind[key];
      if (!isRec(b) || !('expression' in b) || !isRec(b.expression)) continue;
      const rootOp = typeof b.expression.op === 'string' ? b.expression.op : '';
      if (['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'sum', 'clamp'].includes(rootOp)) {
        node.type = 'Value';
        node.props = { unit: '' };
        node.bind = { value: b };
        break;
      }
    }
  }
  // bind 键不属于本组件（猜的参数名）：丢该绑定，不整树 invalid binding。
  if (isRec(node.bind)) {
    const defs = definitions(node.type as string);
    if (defs) for (const key of Object.keys(node.bind)) if (!(key in defs) || key === 'action') {
      if (!historicalReplay && guardAlias(key)) throw Error('unresolved binding guard');
      delete node.bind[key];
    }
  }
  if (isRec(node.bind)) for (const [key, binding] of Object.entries(node.bind)) {
    if (!isRec(binding) || !('expression' in binding)) continue;
    binding.expression = expandExpression(binding.expression, scope, historicalReplay);
    const e = binding.expression;
    const kind = (definitions(node.type as string) ?? {})[key];
    const rootOp = isRec(e) && typeof e.op === 'string' ? e.op : '';
    // 布尔 prop 绑数值式（multiply(or,1) 转 if 后仍数值）：neq(式,0) 收敛为布尔。
    if (kind === 'boolean' && (['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'sum', 'clamp'].includes(rootOp)
      || (rootOp === 'if' && isRec(e) && Array.isArray(e.args) && (e.args as unknown[]).slice(1).every(a => isRec(a) && typeof a.literal === 'number')))) {
      binding.expression = { op: 'neq', args: [e, { literal: 0 }] };
    }
    // 数值 prop 绑布尔式：if(式,1,0)。
    if (kind === 'number' && BOOL_OPS.has(rootOp)) binding.expression = { op: 'if', args: [e, { literal: 1 }, { literal: 0 }] };
  }
  // 空 bind {}（量跑实测 Switcher/Text 写 bind:{}，或 bind.action/when 搬走后剩空壳）：
  // 无绑定语义，剥掉；否则无 runtime 的静态/历史渲染误报 invalid or unsupported bindings 整树陪葬。
  if (isRec(node.bind) && Object.keys(node.bind).length === 0) delete node.bind;
  if (isRec(node.when) && typeof node.when.op === 'string' && ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'sum', 'clamp'].includes(node.when.op)) {
    node.when = { op: 'neq', args: [node.when, { literal: 0 }] };
  }
  // 必填 prop 缺省补齐（Slider 缺 step/min/max、控件缺 name、Button 缺 label 等）：
  // 确定性默认值，不编造内容；补不出的（Image src）留给子节点丢弃/校验。
  if (fields) {
    const props: Rec = isRec(node.props) ? node.props : {};
    const bindState = isRec(node.bind) && isRec(node.bind.value) && typeof node.bind.value.state === 'string' ? node.bind.value.state : undefined;
    const hasBind = (k: string) => isRec(node.bind) && k in node.bind;
    const t = node.type as string;
    if (WRITABLE_PROPS[t] === 'value' && (t !== 'FChart' || bindState !== undefined) && typeof props.name !== 'string' && !hasBind('name')) props.name = bindState ?? '输入';
    if (t === 'Slider' && historicalReplay) {
      if (typeof props.min !== 'number' && !hasBind('min')) props.min = 0;
      if ((typeof props.step !== 'number' || props.step <= 0) && !hasBind('step')) props.step = 1;
      if ((typeof props.max !== 'number' || props.max <= (typeof props.min === 'number' ? props.min : 0)) && !hasBind('max')) {
        const cur = bindState !== undefined && typeof specState[bindState] === 'number' ? specState[bindState] as number : 0;
        props.max = Math.max((typeof props.min === 'number' ? props.min : 0) + (typeof props.step === 'number' ? props.step : 1) * 10, cur, 100);
      }
      // 初值不在 step 网格/越界：钳到网格（渲染器 invalid slider 整树拒绝）。
      if (bindState !== undefined && typeof specState[bindState] === 'number' && typeof props.min === 'number' && typeof props.max === 'number' && typeof props.step === 'number') {
        const min = props.min as number, max = props.max as number, step = props.step as number;
        const clamped = Math.min(max, Math.max(min, specState[bindState] as number));
        specState[bindState] = min + Math.round((clamped - min) / step) * step;
      }
    }
    if (['Text', 'Title', 'Caption', 'Label', 'Emphasis'].includes(t) && !('text' in props) && !(isRec(node.bind) && 'text' in node.bind)) props.text = typeof props.label === 'string' ? props.label : '';
    if (historicalReplay && t === 'Value' && !('value' in props) && !(isRec(node.bind) && 'value' in node.bind)) props.value = 0;
    if (historicalReplay && (t === 'Progress' || t === 'Gauge')) { if (!('value' in props) && !hasBind('value')) props.value = 0; if ((typeof props.max !== 'number' || props.max <= 0) && !hasBind('max')) props.max = 100; }
    if (t === 'Grid' && typeof props.columns !== 'number' && !hasBind('columns')) props.columns = 2;
    if (t === 'Button') {
      if (typeof props.label !== 'string') props.label = isRec(props.action) && typeof props.action.value === 'string' ? props.action.value : '确认行动';
      if (historicalReplay && !('action' in props) && KNOWN_INTENTS.has(props.label as string)) props.action = { type: 'submitIntent', value: props.label };
    }
    if (t === 'Table' || t === 'DataGrid') {
      if (!Array.isArray(props.columns) && !hasBind('columns') && Array.isArray(props.rows) && isRec(props.rows[0])) props.columns = Object.keys(props.rows[0]).map(k => ({ key: k, label: k }));
      if (historicalReplay && !Array.isArray(props.rows) && !hasBind('rows') && Array.isArray(props.columns)) props.rows = [];
    }
    if (t === 'Chart') {
      if (typeof props.kind !== 'string' && !hasBind('kind')) props.kind = 'bar';
      if (historicalReplay && !Array.isArray(props.data) && !hasBind('data')) props.data = [{ label: '', values: [0] }];
      if ((!Array.isArray(props.labels) || !props.labels.length) && !hasBind('labels') && Array.isArray(props.data)) {
        const len = Math.max(1, ...((props.data as unknown[]).map(d => isRec(d) && Array.isArray(d.values) ? d.values.length : 0)));
        props.labels = Array.from({ length: len }, () => '');
      }
    }
    if ((t === 'FChart' || t === 'Chart') && Array.isArray(props.data)) {
      // Series 行高频偏差：network 节点只写 {label}、waterfall 行多带 value 键，
      // 只留 label/values；仅历史回放保留旧缺失数值默认。
      props.data = props.data.map(row => isRec(row)
        ? { label: typeof row.label === 'string' ? row.label : '', values: Array.isArray(row.values) ? row.values : historicalReplay ? [0] : row.values }
        : row);
    }
    if (t === 'Scene') {
      for (const key of ['params', 'readouts', 'relations', 'tracks'] as const) {
        if (Array.isArray(props[key])) props[key] = lowerSceneAuthoringRows(key, props[key]) ?? props[key];
      }
    }
    if (t === 'Scene' && Array.isArray(props.objects)) {
      // objects 对象条目形转字符串形（校验只认 string[]，量跑实测整树拒绝主因之一）；
      // 转不了的原样保留，交给校验拒绝，不猜坐标。
      props.objects = (flattenSceneObjects(props.objects) ?? props.objects).map(entry =>
        typeof entry === 'string' ? entry : sceneObjectToString(entry) ?? entry);
    }
    if ((t === 'Icon' || t === 'Glyph') && typeof props.name !== 'string') props.name = 'info';
    if (t === 'Mark' && typeof props.status !== 'string') props.status = 'unknown';
    if (t === 'Shape' && typeof props.kind !== 'string') props.kind = 'circle';
    if ((t === 'Collapse' || t === 'Disclosure') && typeof props.label !== 'string') props.label = '';
    if ((t === 'Popup' || t === 'Overlay') && typeof props.title !== 'string') props.title = '';
    if (t === 'Inspect' && typeof props.label !== 'string') props.label = '';
    // Material refId 裸名/别名/中文名归一为预设池标准 id（量跑实测高频写法）；
    // 无歧义才改写，撞名裸名（cotton/black）与未知 id 原样保留、只作标识文本。
    if (t === 'Material' && typeof props.refId === 'string') {
      const canonical = canonicalMaterialRefId(props.refId);
      if (canonical && canonical !== props.refId) props.refId = canonical;
    }
    if (t === 'Image' && typeof props.alt !== 'string') props.alt = '';
    if (Object.keys(props).length) node.props = props;
  }
  if (isRec(node.children)) node.children = [node.children];
  // 叶子组件带 children（Text children:[] 等）：丢弃，不整树失败。
  if (Array.isArray(node.children) && component(node.type as string)?.children === false) {
    // 叶子带 children 不再整树拒：live 留给末尾修剪 pass 提升为兄弟并记诊断；
    // 历史回放沿用丢弃（旧存档形状不变）。
    if (historicalReplay) delete node.children;
  }
  if (Array.isArray(node.children)) {
    // 单个坏子节点抛错只隔离自己（live）：此前一个 Checkbox 数组表达式绑
    // 中断整树规范化，后面兄弟的 derived/bind 全没展开、被修剪误杀。
    // 只隔离这一类非安全错误；guard/隐藏类抛错仍整树失败（私文隔离边界）。
    for (const child of node.children) {
      try { normalizeNode(child, specState, scope, hasSubmit, historicalReplay); }
      catch (error) {
        if (historicalReplay || !(error instanceof Error) || error.message !== 'unresolved array expression') throw error;
      }
    }
    // 子节点缺必填 prop、或 Button action 无效且另有提交按钮：丢该子节点保整树
    // （预设按钮 updateLocalState 写表达式/多键对象是高频，整树陪葬不值）。
    node.children = node.children.filter(child => {
      if (!isRec(child) || typeof child.type !== 'string') return true;
      // 未知类型子节点（如 {type:"derived",derived:{…}} 伪节点，派生已进全局作用域）：丢弃保整树。
      if (!component(child.type)) return !historicalReplay; // live 留给修剪 pass 三档处置+诊断；历史回放沿用丢弃
      const required = REQUIRED_PROPS[child.type as keyof typeof REQUIRED_PROPS] ?? [];
      // 缺必填子节点 live 一律留给末尾修剪 pass：展示剪/定量占位/权威禁用，
      // 并记 pruned 诊断——不藏坏操作与缺失测量，也不整树陪葬。
      if (!historicalReplay) return true;
      if (!required.every(k => declares(child.props, k) || declares(child.bind, k))) return false;
      if (child.type === 'Button' && hasSubmit && isRec(child.props)) {
        const a = child.props.action;
        const valid = isRec(a) && ((a.type === 'submitIntent' && typeof a.value === 'string' && a.value.trim() !== '')
          || (a.type === 'updateLocalState' && Array.isArray(a.set))
          || (a.type === 'updateLocalState' && typeof a.key === 'string' && a.key in specState
            && (a.value === null || ['string', 'number', 'boolean'].includes(typeof a.value)
              || (Array.isArray(a.value) && a.value.every(v => typeof v === 'string')))));
        if (!valid) return false;
      }
      return true;
    });
  }
}

/**
 * 隔离旧件转新原语（绽令 2026-12-12 待整改区）：模型误写旧件或宽容层内部
 * 转出的 Value 等，在进渲染器前收敛到替代原语，live 渲染门只拒无等价映射的
 * Icon/Image/Shape/Carousel/Chart（词表/语义不等价，不猜）。props 只做确定性
 * 改名/丢弃无对应键，bind 原样保留（value/open 等键名两边一致）。
 */
function convertLegacyToNew(n: unknown, historicalReplay = false): void {
  if (!isRec(n)) return;
  const props: Rec = isRec(n.props) ? n.props : {};
  switch (n.type) {
    case 'Value':
      n.type = 'Metric';
      if (typeof props.unit === 'string' && props.unit) props.note = props.unit;
      delete props.unit; delete props.tone;
      if (isRec(n.bind)) delete n.bind.tone;
      if (typeof props.label !== 'string') props.label = '';
      n.props = props; break;
    case 'Progress':
      n.type = 'Gauge'; delete props.tone; n.props = props;
      if (isRec(n.bind)) delete n.bind.tone;
      break;
    case 'Chart': {
      // FChart 无 bar/line/pie/radar 同形 kind：数据与标签原样保留，kind 取最接近的
      // 展示形（bar/line->stack 堆叠柱、pie->ring 环、radar->matrix 矩阵），不丢数值。
      n.type = 'FChart';
      const kindMap: Record<string, string> = { bar: 'stack', line: 'stack', pie: 'ring', radar: 'matrix' };
      props.kind = kindMap[props.kind as string] ?? 'stack';
      if (typeof props.label !== 'string') props.label = '';
      delete props.max; delete props.height; delete props.tone;
      n.props = props;
      if (isRec(n.bind)) { delete n.bind.max; delete n.bind.tone; delete n.bind.height; }
      break;
    }
    case 'Table': n.type = 'DataGrid'; break;
    case 'Card': n.type = 'Container'; props.surface ??= 'surface'; n.props = props; break;
    case 'Popup': n.type = 'Overlay'; break;
    case 'Segmented': n.type = 'Radio'; break;
    case 'Collapse': n.type = 'Disclosure'; delete props.icon; n.props = props; if (isRec(n.bind)) delete n.bind.icon; break;
    case 'List': n.type = 'Sequence'; break;
    case 'StatusBadge': {
      n.type = 'Mark';
      const toneMap: Record<string, string> = { neutral: 'normal', positive: 'active', negative: 'damaged', pending: 'caution' };
      if (typeof props.tone === 'string' && toneMap[props.tone]) props.status = toneMap[props.tone];
      if (typeof props.status !== 'string') props.status = 'unknown';
      delete props.tone; delete props.icon;
      if (isRec(n.bind)) { delete n.bind.tone; delete n.bind.icon; }
      n.props = props; break;
    }
    case 'Icon': {
      if (historicalReplay) break;
      n.type = 'Glyph';
      if (typeof props.name === 'string') {
        const raw = props.name.trim().toLowerCase();
        props.name = GLYPH_NAMES.has(raw) ? raw : (GLYPH_ALIASES[raw] ?? 'info');
      } else if (!(isRec(n.bind) && 'name' in n.bind)) {
        props.name = 'info';
      }
      n.props = props; break;
    }
    case 'Shape': {
      if (historicalReplay) break;
      n.type = 'Motif';
      const shapeMap: Record<string, string> = { circle: 'ring', dot: 'ring', line: 'flow', arrow: 'flow', rect: 'facet', triangle: 'strata' };
      props.name = typeof props.kind === 'string' && shapeMap[props.kind] ? shapeMap[props.kind] : 'facet';
      delete props.kind; delete props.tone; delete props.label;
      if (isRec(n.bind)) { delete n.bind.kind; delete n.bind.tone; delete n.bind.label; }
      n.props = props; break;
    }
    case 'Carousel': {
      if (historicalReplay) break;
      n.type = 'Switcher';
      const kids = Array.isArray(n.children) ? n.children : [];
      if (!Array.isArray(props.labels) || !props.labels.length) {
        props.labels = (kids.length ? kids : [null]).map((child, idx) => {
          if (isRec(child) && isRec(child.props) && typeof child.props.text === 'string' && child.props.text.trim()) return child.props.text.trim().slice(0, 20);
          return `第${idx + 1}页`;
        });
      }
      delete props.loop; delete props.controls; delete props.height;
      if (isRec(n.bind)) { delete n.bind.loop; delete n.bind.controls; delete n.bind.height; }
      n.props = props; break;
    }
  }
  if (Array.isArray(n.children)) n.children.forEach(c => convertLegacyToNew(c, historicalReplay));
}

/** 模型预填清零（live 专用，历史回放不碰玩家已选值）：供给明写初值留空不预选，
 *  强模型实测仍预选报告档位/陪护拉满——程序保障，不靠模型自觉。
 *  只清决定类控件（单选/多选/输入/滑杆）绑定的 state 初值与字面 props.value；
 *  只读事实（预算/余量）不动。滑杆回最小档；数值/布尔单选保留类型声明，当前选择由房间清空。 */
const DECISION_TYPES = new Set(['Radio', 'Select', 'Segmented', 'Checkbox', 'Input', 'Textarea', 'Slider']);
const TYPED_CHOICE_TYPES = new Set(['Radio', 'Select', 'Segmented']);
type AuthoredFilterSeeds = WeakMap<Rec, Map<string,string>>;
function validFilterOption(options: unknown, selected: string): boolean {
  if (!Array.isArray(options) || options.length < 2 || options.length > COMPOSITION_LIMITS.maxOptions) return false;
  const unique = new Set<string>();
  let present = false, enabled = 0;
  for (const option of options) {
    if (!isRec(option) || typeof option.value !== 'string' || unique.has(option.value) ||
        typeof option.label !== 'string' || !option.label.trim() ||
        (option.disabled !== undefined && typeof option.disabled !== 'boolean')) return false;
    unique.add(option.value);
    if (!option.disabled) { enabled++; if (option.value === selected) present = true; }
  }
  return present && enabled >= 2;
}
// A closed life fence with no outward action may edit a visible authored
// document. Prove unique text writers and a matching text readout by actual
// owner room, including inactive branches. Ambiguous or over-budget => blank.
function localPresentationDefaults(root: unknown, envelopeState: Rec, filters?: AuthoredFilterSeeds): Map<Rec, Set<string>> | undefined {
  type Fields = { writer: number; text: boolean; read: boolean; filter: boolean; condition: boolean };
  const seen = new Map<Rec, Map<string, Fields>>();
  let count = 0;
  function walk(value: unknown, rooms: Rec[], depth: number, ancestorsVisible = true): boolean {
    if (++count > COMPOSITION_LIMITS.maxNodes || depth > COMPOSITION_LIMITS.maxDepth || !isRec(value)) return false;
    const node = value;
    const props = isRec(node.props) ? node.props : {};
    if (node.repeat !== undefined || Object.hasOwn(props,'draftRowFields')) return false;
    if (Object.hasOwn(node,'action') || (Object.hasOwn(props,'action')
      && (!isRec(props.action) || props.action.type !== 'updateLocalState'))) return false;
    const scope = isRec(node.state) ? [...rooms,node.state] : rooms;
    function field(key: unknown): Fields | undefined {
      if (typeof key !== 'string' || key === '行动') return;
      const holder = scope.findLast(room => Object.hasOwn(room,key));
      if (!holder || typeof holder[key] !== 'string' || !holder[key] ||
        (holder[key] as string).length > COMPOSITION_LIMITS.maxString) return;
      let entries = seen.get(holder);
      if (!entries) { entries=new Map(); seen.set(holder,entries); }
      let f=entries.get(key);
      if (!f) { f={writer:0,text:false,read:false,filter:false,condition:false}; entries.set(key,f); }
      return f;
    }
    if (filters && (node.type==='Text' || node.type==='Caption' || node.type==='Title')) {
      for (const ref of prepareExpression(node.when)?.dependencies ?? []) {
        const f=field(ref); if (f) f.condition=true;
      }
    }
    if (typeof node.type === 'string' && isRec(node.bind)) {
      const writable = WRITABLE_PROPS[node.type];
      const b = writable && node.bind[writable];
      if (isRec(b) && Object.keys(b).length === 1) {
        const f=field(b.state);
        if (f) {
          f.writer++;
          f.text=(node.type==='Input'||node.type==='Textarea') && props.type!=='number';
          if (filters && (node.type==='Radio' || node.type==='Select') && typeof b.state==='string' &&
              ancestorsVisible && node.when===undefined && props.disabled!==true && !Object.hasOwn(node.bind,'disabled')) {
            const key=b.state, holder=scope.findLast(room=>Object.hasOwn(room,key));
            const authored=holder && filters.get(holder)?.get(key);
            f.filter=typeof authored==='string' && holder?.[key]===authored && validFilterOption(props.options,authored);
          }
        }
      }
      const bText=node.type==='Text' && node.bind.text;
      if (isRec(bText) && Object.keys(bText).length === 1) {
        const refs=typeof bText.state==='string' ? [bText.state]
          : prepareExpression(bText.expression)?.dependencies ?? [];
        for (const ref of refs) { const f=field(ref); if(f)f.read=true; }
      }
    }
    if (isRec(props.action)) { const f=field(props.action.key); if(f)f.writer++; }
    const display=typeof node.type==='string'?WRITABLE_PROPS[node.type]:undefined;
    const childVisible=ancestorsVisible && node.when===undefined && display!=='open' && display!=='index';
    return node.children === undefined || Array.isArray(node.children) && node.children.every(child => walk(child,scope,depth+1,childVisible));
  }
  if (!walk(root,[envelopeState],1)) return;
  const keep = new Map<Rec,Set<string>>();
  for (const [owner, entries] of seen) for (const [k,f] of entries)
    if (f.writer===1 && (f.text && f.read || f.filter && f.condition)) {
    let keys=keep.get(owner); if (!keys) { keys=new Set(); keep.set(owner,keys); }
    keys.add(k);
  }
  return keep.size ? keep : undefined;
}
function clearModelPrefill(root: unknown, envelopeState: Rec, expressionOnly = false, keep?: Map<Rec,Set<string>>): void {
  const emptyFor = (type: string, current: unknown, props: Rec): unknown =>
    type === 'Slider' ? (typeof props.min === 'number' && Number.isFinite(props.min) ? props.min : 0)
    : type === 'Checkbox' ? (Array.isArray(current) ? [] : typeof current === 'boolean' ? false : '')
    // Keep the bound key's declared scalar type. RoomState initializes this
    // single-choice value as unanswered, never as the model's sample value.
    : TYPED_CHOICE_TYPES.has(type) && (typeof current === 'number' || typeof current === 'boolean') ? current
    : '';
  const walk = (node: unknown, rooms: Rec[]): void => {
    if (!isRec(node)) return;
    const own = isRec(node.state) ? node.state : undefined;
    const stack = own ? [...rooms, own] : rooms;
    const holderOf = (key: string): Rec | undefined => {
      for (let i = stack.length - 1; i >= 0; i--) if (Object.hasOwn(stack[i]!, key)) return stack[i];
      return undefined;
    };
    const type = typeof node.type === 'string' ? node.type : '';
    if (DECISION_TYPES.has(type)) {
      const props: Rec = isRec(node.props) ? node.props : {};
      const bind: Rec = isRec(node.bind) ? node.bind : {};
      const value = bind.value;
      if (isRec(value) && typeof value.state === 'string' && !expressionOnly) {
        const holder = holderOf(value.state);
        if (holder && !keep?.get(holder)?.has(value.state)) holder[value.state] = emptyFor(type, holder[value.state], props);
      } else if (isRec(value) && (isRec(value.expression) || isRec(value.derived))) {
        const e = (isRec(value.expression) ? value.expression : value.derived) as Rec;
        // 可写位绑 {ref:state键}（嵌套房键此前漏转）：转直绑并清初值。
        if (Object.keys(e).length === 1 && typeof e.ref === 'string' && holderOf(e.ref)) {
          bind.value = { state: e.ref }; node.bind = bind;
          const holder = holderOf(e.ref)!;
          holder[e.ref] = emptyFor(type, holder[e.ref], props);
        } else if (e.op === 'if' && Array.isArray(e.args) && e.args.length === 3
          && isRec(e.args[0]) && typeof e.args[0].ref === 'string' && holderOf(e.args[0].ref)) {
          // if(开关;非空字面;空字面) 形预填开关：关掉开关，联动读数随之回空，
          // 不改绑定形状（Checkbox 绑布尔开关的派生形）。
          const lit = (a: unknown): unknown => isRec(a) && Object.keys(a).length === 1 && 'literal' in a ? a.literal : undefined;
          const isEmpty = (v: unknown): boolean => v === '' || v === false || v === 0 || v === null || (Array.isArray(v) && !v.length);
          const [a, b] = [lit(e.args[1]), lit(e.args[2])];
          if (a !== undefined && b !== undefined && isEmpty(a) !== isEmpty(b)) {
            const holder = holderOf(e.args[0].ref)!;
            const cur = holder[e.args[0].ref];
            holder[e.args[0].ref] = typeof cur === 'boolean' ? false : typeof cur === 'number' ? 0 : Array.isArray(cur) ? [] : '';
          }
        }
      } else if (!expressionOnly && !('value' in bind) && 'value' in props) {
        props.value = emptyFor(type, props.value, props);
        node.props = props;
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(c => walk(c, stack));
  };
  walk(root, [envelopeState]);
}

/** Keep the incomplete frame and its linked figures on the same
 * unchosen baseline as the complete editor. Never write into the input
 * buffer, previously published frames or the compiler's shared subtrees. */
export function neutralPreview(spec: CompositionSpec): CompositionSpec {
  const detached = structuredClone(spec);
  clearModelPrefill(detached.root, detached.state ?? {});
  return detached;
}

/** Scene 语义名别名（live 专用）：模型在 objects 里写 $buy_f 而非 $input1，
 *  bind.input1 已声明来源名时无歧义映射回 $inputN；本地 params 同名优先不改。 */
/** beauty-02：宿主兜底人话标签（live 专用）。控件没有 props.label 时，认领紧邻其前的
 *  纯展示中文短文本（Text/Caption/Label/Title）作可见标签，并移除该文本节点避免重复；
 *  找不到就交给原语层用 placeholder 或中文兜底词。英文 key 永不进界面。 */
const LABEL_SOURCE_TYPES = new Set(['Text', 'Caption', 'Label', 'Title']);
const FIELD_LABEL_TYPES = new Set(['Input', 'Textarea', 'Radio', 'Checkbox', 'Select', 'Segmented', 'Slider']);
const isHumanLabel = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 24 && /[\u3400-\u9fff]/.test(v) && !/[。！？；\n]/.test(v.trim());
function adoptSiblingLabels(root: unknown): void {
  const walk = (node: unknown): void => {
    if (!isRec(node)) return;
    const children = node.children;
    if (!Array.isArray(children)) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!isRec(child) || typeof child.type !== 'string' || !FIELD_LABEL_TYPES.has(child.type)) continue;
      const props = isRec(child.props) ? child.props : {};
      if (typeof props.label === 'string' && props.label.trim()) continue;
      const prev = children[i - 1];
      if (!isRec(prev) || typeof prev.type !== 'string' || !LABEL_SOURCE_TYPES.has(prev.type)) continue;
      if (prev.bind !== undefined || prev.id !== undefined || prev.state !== undefined || prev.when !== undefined) continue;
      const prevProps = isRec(prev.props) ? prev.props : {};
      const text = typeof prevProps.text === 'string' ? prevProps.text : typeof prevProps.value === 'string' ? prevProps.value : '';
      if (!isHumanLabel(text)) continue;
      props.label = text.trim().replace(/[：:]\s*$/, '');
      child.props = props;
      children.splice(i - 1, 1);
      i--;
    }
    children.forEach(walk);
  };
  walk(root);
}

function rewriteSceneInputAliases(root: unknown): void {
  const walk = (node: unknown): void => {
    if (!isRec(node)) return;
    if (node.type === 'Scene' && isRec(node.props) && (isRec(node.bind) || isRec(node.props))) {
      const props = node.props;
      const params = new Set((Array.isArray(props.params) ? props.params : [])
        .map(p => typeof p === 'string' ? p.split('=')[0]?.trim() : '').filter(Boolean));
      const aliases = new Map<string, string>();
      for (let i = 1; i <= 8; i++) {
        const b = (isRec(node.bind) ? node.bind[`input${i}`] : undefined) ?? props[`input${i}`];
        if (!isRec(b)) continue;
        const name = typeof b.state === 'string' ? b.state
          : typeof b.derived === 'string' ? b.derived
          : isRec(b.expression) && Object.keys(b.expression).length === 1 && typeof b.expression.ref === 'string' ? b.expression.ref
          : undefined;
        if (!name || params.has(name) || /^input[1-8]$/.test(name)) continue;
        if (!aliases.has(name)) aliases.set(name, `input${i}`);
        // derived 名带 _num 后缀、objects 里写去后缀形（实测 report_days_num/$report_days）
        const stripped = name.replace(/_(num|val|value)$/, '');
        if (stripped !== name && !params.has(stripped) && !aliases.has(stripped)) aliases.set(stripped, `input${i}`);
      }
      if (aliases.size) {
        const rewrite = (text: string): string => {
          let out = text;
          for (const [name, input] of aliases) {
            const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            out = out.replace(new RegExp(`\\$${escaped}(?![\\p{L}\\p{N}_-])`, 'gu'), `$${input}`);
          }
          return out;
        };
        for (const key of ['objects', 'readouts', 'relations', 'tracks'] as const) {
          if (Array.isArray(props[key])) props[key] = (props[key] as unknown[]).map(v => typeof v === 'string' ? rewrite(v) : v);
        }
      }
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(root);
}

// Runtime provenance only. A model-authored child with the same shape must
// never be treated as a split root. No marker on the wire or in old receipts.
const rootSpills = new WeakMap<object, readonly string[]>();
export function rootOverflowFields(spec: object) { return rootSpills.get(spec); }

/** 根房溢出 relief（live）：信封+root.state 共用一房上限 8，模型写满 8 键时
 *  宿主再加「行动」键会把整围栏撑死（实测仙侠）。超限声明挪进子层包装房，
 *  后代照常可见，间距沿用根 gap；根自身 bind/when 引用的键不挪。 */
function relieveRootRoomOverflow(root: unknown, envelopeState: Rec): string[] | undefined {
  if (!isRec(root) || !Array.isArray(root.children) || !root.children.length) return;
  const rootState: Rec = isRec(root.state) ? root.state : {};
  const total = Object.keys(envelopeState).length + Object.keys(rootState).length;
  if (total <= 8) return;
  const rootRefs = JSON.stringify([root.bind ?? null, root.when ?? null, isRec(root.props) ? root.props.action ?? null : null]);
  const moved: Rec = {};
  let overflow = total - 8;
  for (const holder of [rootState, envelopeState]) {
    for (const key of Object.keys(holder).reverse()) {
      if (!overflow) break;
      if (rootRefs.includes(`"${key}"`)) continue;
      moved[key] = holder[key]; delete holder[key]; overflow--;
    }
    if (!overflow) break;
  }
  if (!Object.keys(moved).length) return;
  if (!Object.keys(rootState).length) delete root.state;
  const gap = isRec(root.props) && typeof root.props.gap === 'number' ? root.props.gap : 2;
  root.children = [{ type: 'Column', props: { gap }, state: moved, children: root.children }];
  return Object.keys(moved).reverse();
}

/** 原地规范化信封 spec（调用方传入刚解析的对象）；返回同一引用。 */
export function normalizeCompositionSpec<T>(spec: T, historicalReplay = false, closedLifeDraft = false): T {
  if (!isRec(spec)) return spec;
  const rec = spec as Rec;
  // 信封多余键（顶层 bind/when 等误放）丢弃；derived 下面搬 root。
  for (const k of Object.keys(rec)) if (!['schema', 'version', 'state', 'root', 'derived'].includes(k)) {
    if (!historicalReplay && ['when','disabled','repeat','bind','hidden','visible'].includes(k)) throw Error('unresolved envelope guard');
    delete rec[k];
  }
  // Keep only directly declared string settings from the original room, not
  // synthesized defaults invented by salvage/scope normalization.
  const filterSeeds:AuthoredFilterSeeds|undefined=closedLifeDraft&&!historicalReplay?new WeakMap():undefined;
  let filterTree=filterSeeds!==undefined;
  const sourceRoom=(room: unknown): void => {
    if (!filterSeeds || !isRec(room)) return;
    const strings=new Map<string,string>();
    for (const [key,value] of Object.entries(room)) if (typeof value==='string' && value) strings.set(key,value);
    if (strings.size) filterSeeds.set(room,strings);
  };
  sourceRoom(rec.state);
  // state 容器写成 [{key,value}] 数组形：收敛为对象，不整树拒绝。
  if (Array.isArray(rec.state)) {
    rec.state = normalizeStateEntries(rec.state, historicalReplay);
  }
  // 不凭空加 state:{}（回放夹具逐字比对）；仅意图转换需要时才建。
  const state: Rec = isRec(rec.state) ? rec.state : {};
  // derived 塞进 state 里（state.derived={…}）：搬出到信封层，下面再搬 root。
  if (isRec(state.derived)) {
    rec.derived = { ...state.derived, ...(isRec(rec.derived) ? rec.derived : {}) };
    delete state.derived;
  }
  // 信封层 derived：模型把派生写在顶层而非节点上，搬到 root（root 同名优先），作用域覆盖整树。
  if (isRec(rec.derived) && isRec(rec.root)) {
    rec.root.derived = { ...rec.derived, ...(isRec(rec.root.derived) ? rec.root.derived : {}) };
    delete rec.derived;
  }
  // derived 全树作用域：模型常把 derived 挂在 Card 上、却在兄弟 Button 里引用合计；
  // 先收集全树 derived 作根作用域（近处同名仍覆盖），不改求值语义、只扩可见范围。
  const globalScope = new Map<string, Definition>();
  const collect = (n: unknown): void => {
    if (!isRec(n)) { filterTree=false; return; }
    if (filterTree) {
      const type=typeof n.type==='string' ? n.type : '';
      const props=isRec(n.props)?n.props:{};
      // Reject an action anywhere in the original tree, including disabled
      // or hidden branches that the compiler might remove later.
      if (!component(type) || type==='Image' || type==='Media' || type==='Button' ||
          Object.hasOwn(n,'action') || Object.hasOwn(props,'action') ||
          (isRec(n.bind) && Object.hasOwn(n.bind,'action')) ||
          n.repeat!==undefined || Object.hasOwn(props,'draftRowFields') ||
          (n.children!==undefined && !Array.isArray(n.children))) filterTree=false;
      else sourceRoom(n.state);
    }
    if (isRec(n.derived)) for (const [name, value] of Object.entries(n.derived)) {
      if (validDerivedKey.test(name) && !globalScope.has(name)) globalScope.set(name, { value: unwrapExpression(value), scope: globalScope });
    }
    if (Array.isArray(n.children)) n.children.forEach(collect);
  };
  collect(rec.root);
  let hasSubmit = false;
  const scanSubmit = (n: unknown): void => {
    if (!isRec(n)) return;
    if (n.type === 'Button' && isRec(n.props) && isRec(n.props.action) && n.props.action.type === 'submitIntent') hasSubmit = true;
    if (Array.isArray(n.children)) n.children.forEach(scanSubmit);
    else if (isRec(n.children)) scanSubmit(n.children);
  };
  if (historicalReplay) scanSubmit(rec.root);
  // 预填先清一遍（原始绑定形，salvage 可能丢掉可写表达式绑、开关就漏清），
  // 规范化后再清一遍兜底新生的绑定形。
  if (!historicalReplay) { clearModelPrefill(rec.root, state, true); rewriteSceneInputAliases(rec.root); adoptSiblingLabels(rec.root); }
  try {
    salvageInvalidBinds(rec.root, state, historicalReplay);
    salvageCompositeState(rec.root, state, historicalReplay);
    normalizeNode(rec.root, state, globalScope, hasSubmit, historicalReplay);
    salvageInvalidBinds(rec.root, state, historicalReplay);
    salvageCompositeState(rec.root, state, historicalReplay);
    convertLegacyToNew(rec.root, historicalReplay);
  } catch (error) {
    // 规范化中途的 guard/歧义类 throw 不再整封拒（live）：已规范化的部分保留，
    // 旧件转换补跑，剩余坏节点交末尾修剪 pass 按节点处置。历史回放保持原口径。
    if (historicalReplay || error instanceof Error && /conflicting bound guard|invalid repeat/.test(error.message)) throw error;
    try { convertLegacyToNew(rec.root, historicalReplay); } catch { /* 修剪 pass 兜底 */ }
  }
  // 重复 id 后来者加后缀（同名警报卡写两遍）：canonical 校验不因重名整树拒绝。
  const seenIds = new Set<string>();
  const dedupeIds = (n: unknown): void => {
    if (!isRec(n)) return;
    if (typeof n.id === 'string') {
      if (seenIds.has(n.id)) { let i = 2; while (seenIds.has(`${n.id}-${i}`)) i++; n.id = `${n.id}-${i}`; }
      seenIds.add(n.id as string);
    }
    if (Array.isArray(n.children)) n.children.forEach(dedupeIds);
  };
  dedupeIds(rec.root);
  if (!isRec(rec.state) && Object.keys(state).length) rec.state = state;
  if (!historicalReplay) {
    // 设计默认值供给：容器默认 gap 档 2、带 surface 的 Container 默认 padding 档 3；
    // 模型显式写 0 才贴紧。默认值即设计，不增加提示词。
    const defaults = (n: unknown): void => {
      if (!isRec(n)) return;
      const props: Rec = isRec(n.props) ? n.props : {};
      const bound = (k: string) => isRec(n.bind) && k in n.bind;
      if (['Row', 'Column', 'Grid', 'Flow'].includes(n.type as string) && props.gap === undefined && !bound('gap')) props.gap = 2;
      if (n.type === 'Container' && (props.surface === 'surface' || props.surface === 'paper') && props.padding === undefined && !bound('padding')) props.padding = 3;
      if (Object.keys(props).length) n.props = props;
      if (Array.isArray(n.children)) n.children.forEach(defaults);
    };
    defaults(rec.root);
    clearModelPrefill(rec.root, state, false, closedLifeDraft ? localPresentationDefaults(rec.root,state,filterTree ? filterSeeds : undefined) : undefined);
    rewriteSceneInputAliases(rec.root);
    adoptSiblingLabels(rec.root);
    const fields = relieveRootRoomOverflow(rec.root, state);
    if (fields) rootSpills.set(rec, fields);
    // 节点级修剪 pass（index 之前）：坏节点只剪自己，整树活下来。
    pruneCompositionSpec(rec,{beforeHostData:true});
  }
  return spec;
}

/** S1 增量编译：只规范化单节点自身（children 已由编译器逐个编译复用，不重走子树）。
 *  预览专用——落定仍走 normalizeCompositionSpec 全量（derived 全树作用域等语义不打折）。 */
export function normalizeNodeShallow<T>(node: T, state: Record<string, unknown> = {}): T {
  if (!isRec(node)) return node;
  const children = (node as Rec).children;
  const shallow: Rec = { ...(node as Rec) };
  delete shallow.children;
  normalizeNode(shallow, state as Rec, new Map(), false, false);
  convertLegacyToNew(shallow);
  if (children !== undefined) shallow.children = children;
  return shallow as T;
}
