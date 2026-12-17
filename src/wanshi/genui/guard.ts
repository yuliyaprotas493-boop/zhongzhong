// GenUI 内核 · 校验、确定性修复与限额
// 结构复用 DSH GenUI v0.13.0 `src/client/guard.ts` 的 processGenuiSpec / partialRepairGenuiSpec
// / validateCanonicalGenuiSpec 管线（归一 → 修复 → 校验 → 诊断 → 计数），
// 组件词表与修复分支按《种种》一期词汇重写（审计裁决：Schema 校验原样复用、组件表改写适配）。
//
// 回放幂等声明：本模块只产出“可渲染的规格”，不写任何游戏状态（stats/ledger/chronicle/
// cultivation/character/decisions 全不碰）。同一段原文在流式与回放里走同一条管线，
// 派生同一棵规格树；因此重放不会重复结算，也不会把 UI 数据写进权威状态。
import { COMPONENT_SCHEMAS, CHOICE_KINDS, FORM_KINDS, GENUI_LIMITS, GENUI_NATIVE_TYPES, TONE_VALUES, WHEN_OPS, CHOICE_ITEM_SCHEMA } from './schema';
import { normalizeGenuiSpec } from './normalize';
import { diagnoseUnknownGenuiFields, countGenuiNodes } from './diagnostics';
import { isComponentRoot, wrapSingleComponentRoot } from './spec';
import { asRecord as record } from './objects';
import type { GenuiDiagnostic, GenuiNode, GenuiSpec, GenuiValidation, GenuiWhen } from './types';

const str = (value: unknown, cap: number): string | undefined =>
  typeof value === 'string' ? value.slice(0, cap) : undefined;

const num = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;

const int = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : undefined;

const enu = <T extends string>(value: unknown, values: readonly T[]): T | undefined =>
  typeof value === 'string' && (values as readonly string[]).includes(value) ? value as T : undefined;

const isChoiceKind = (kind: string | undefined): boolean =>
  kind !== undefined && (CHOICE_KINDS as readonly string[]).includes(kind);

/** 去掉选项里的 “名字 :: 描述”，只留名字（供提交与比较用，展示层再拼回去）。 */
export function optionLabel(raw: string): string {
  const at = raw.indexOf('::');
  const label = (at >= 0 ? raw.slice(0, at) : raw).trim();
  return label || raw.trim();
}

/** 选项 “名字 :: 描述” 拆分。 */
export function splitOption(raw: string): { label: string; detail: string } {
  const at = raw.indexOf('::');
  if (at < 0) return { label: raw.trim(), detail: '' };
  return { label: raw.slice(0, at).trim(), detail: raw.slice(at + 2).trim() };
}

/** 修复条件显示对象；不合法返回 undefined（节点保持可见，不因一条坏条件消失）。 */
function repairWhen(value: unknown): GenuiWhen | undefined {
  const holder = record(value);
  if (holder === undefined) return undefined;
  const field = str(holder.field, 80)?.trim();
  const op = enu(holder.op, WHEN_OPS);
  if (!field || !op) return undefined;
  if (op === 'empty' || op === 'not-empty' || op === 'checked') return { field, op };
  if (op === 'in' || op === 'not-in') {
    if (!Array.isArray(holder.value)) return undefined;
    const values = holder.value.filter(entry => typeof entry === 'string' || typeof entry === 'number');
    return values.length ? { field, op, value: values.map(entry => String(entry)) } : undefined;
  }
  if (typeof holder.value !== 'string' && typeof holder.value !== 'number' && typeof holder.value !== 'boolean') return undefined;
  return { field, op, value: holder.value };
}

function repairOptions(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const option = entry.replace(/\s+/g, ' ').trim().slice(0, GENUI_LIMITS.maxString);
    if (!option || out.includes(option)) continue;
    out.push(option);
    if (out.length >= GENUI_LIMITS.maxOptions) break;
  }
  return out;
}

function repairChoiceItem(value: unknown): { title: string; detail?: string; tone?: string; opens?: boolean } | null {
  const holder = record(value);
  if (holder === undefined) return null;
  const title = str(holder.title, GENUI_LIMITS.maxTitle)?.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  const detail = str(holder.detail, GENUI_LIMITS.maxString)?.replace(/\s+/g, ' ').trim();
  const tone = enu(holder.tone, TONE_VALUES);
  const opens = holder.opens === true;
  return {
    title,
    ...(detail ? { detail } : {}),
    ...(tone ? { tone } : {}),
    ...(opens ? { opens: true } : {}),
  };
}

function repairStringList(value: unknown, cap: number, maxLen: number = GENUI_LIMITS.maxString): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    const text = typeof entry === 'string' ? entry.replace(/\s+/g, ' ').trim().slice(0, maxLen) : '';
    if (text) out.push(text);
    if (out.length >= cap) break;
  }
  return out;
}

function repairNode(value: unknown, depth: number): GenuiNode | null {
  if (depth > GENUI_LIMITS.maxDepth) return null;
  const holder = record(value);
  if (holder === undefined) return null;
  const type = typeof holder.type === 'string' ? holder.type : '';
  if (!GENUI_NATIVE_TYPES.has(type)) return null;
  const when = repairWhen(holder.when);
  const base: Record<string, unknown> = { type, ...(when ? { when } : {}) };
  switch (type) {
    case 'chapter': {
      const title = str(holder.title, GENUI_LIMITS.maxTitle)?.replace(/\s+/g, ' ').trim();
      return title ? { ...base, title } as GenuiNode : null;
    }
    case 'text': {
      const content = str(holder.content, GENUI_LIMITS.maxString)?.trim();
      return content ? { ...base, content } as GenuiNode : null;
    }
    case 'choices': {
      if (!Array.isArray(holder.items)) return null;
      const items = holder.items.slice(0, GENUI_LIMITS.maxChoices).map(repairChoiceItem).filter((item): item is NonNullable<typeof item> => item !== null);
      if (!items.length) return null;
      const title = str(holder.title, GENUI_LIMITS.maxTitle)?.replace(/\s+/g, ' ').trim();
      return { ...base, ...(title ? { title } : {}), items } as GenuiNode;
    }
    case 'form': {
      let kind = enu(holder.kind, FORM_KINDS);
      const options = repairOptions(holder.options);
      if (!kind) {
        kind = options && options.length ? 'schoice' : typeof holder.value === 'number' ? 'sliderpick' : 'inputline';
      }
      const title = str(holder.title, GENUI_LIMITS.maxTitle)?.replace(/\s+/g, ' ').trim();
      if (!title) return null;
      if (isChoiceKind(kind) && (!options || options.length === 0)) {
        // 选项缺光的单选/下拉/多选：退化成输入，表单仍然可用（创角层还会再按字段补齐）。
        kind = 'inputline';
      }
      const placeholder = str(holder.placeholder, 240)?.replace(/\s+/g, ' ').trim();
      const node: Record<string, unknown> = { ...base, kind, title };
      if (isChoiceKind(kind) && options) node.options = options;
      if (placeholder) node.placeholder = placeholder;
      if (kind === 'sliderpick') {
        const min = num(holder.min, -1_000_000, 1_000_000) ?? 0;
        const max = num(holder.max, -1_000_000, 1_000_000) ?? 100;
        const step = num(holder.step, 0.0001, 1000) ?? 1;
        const value = num(holder.value, Math.min(min, max), Math.max(min, max)) ?? min;
        node.min = Math.min(min, max);
        node.max = Math.max(min, max);
        node.step = step;
        node.value = value;
      }
      return node as unknown as GenuiNode;
    }
    case 'ledger': {
      const rows = repairStringList(holder.rows, GENUI_LIMITS.maxLedgerRows);
      return rows && rows.length ? { ...base, rows } as GenuiNode : null;
    }
    case 'dtable': {
      const head = repairStringList(holder.head, GENUI_LIMITS.maxTableCols, GENUI_LIMITS.maxTitle) ?? [];
      if (!Array.isArray(holder.rows)) return null;
      const rows: string[][] = [];
      for (const row of holder.rows.slice(0, GENUI_LIMITS.maxTableRows)) {
        if (!Array.isArray(row)) continue;
        const cells = row.slice(0, GENUI_LIMITS.maxTableCols).map(cell => String(cell ?? '').replace(/\s+/g, ' ').trim());
        if (cells.some(cell => cell)) rows.push(cells);
      }
      return rows.length ? { ...base, head, rows } as GenuiNode : null;
    }
    case 'card': {
      const name = str(holder.name, GENUI_LIMITS.maxTitle)?.replace(/\s+/g, ' ').trim();
      return name ? { ...base, name } as GenuiNode : null;
    }
    case 'gallery': {
      const names = repairStringList(holder.names, GENUI_LIMITS.maxGalleryNames, GENUI_LIMITS.maxTitle);
      return names && names.length ? { ...base, names } as GenuiNode : null;
    }
    case 'submit': {
      const label = str(holder.label, 40)?.replace(/\s+/g, ' ').trim() || '提交';
      return { ...base, label } as GenuiNode;
    }
    default:
      return null;
  }
}

/** 确定性修复：坏节点丢弃、好节点照常渲染（创角必需字段由宿主状态机再兜底）。 */
export function repairCanonicalGenuiSpec(value: unknown): GenuiSpec | null {
  const current = value;
  if (typeof current !== 'object' || current === null) return null;
  let root = current as Record<string, unknown>;
  if (isComponentRoot(root)) {
    const wrapped = wrapSingleComponentRoot(root);
    if (wrapped === null) return null;
    root = wrapped as unknown as Record<string, unknown>;
  }
  if (!Array.isArray(root.items)) return null;
  const items: GenuiNode[] = [];
  for (const item of root.items.slice(0, GENUI_LIMITS.maxNodes)) {
    const node = repairNode(item, 0);
    if (node !== null) items.push(node);
  }
  if (!items.length) return null;
  const title = str(root.title, GENUI_LIMITS.maxTitle)?.trim();
  const gap = num(root.gap, 0, 64);
  return { ...(title ? { title } : {}), ...(gap !== undefined ? { gap } : {}), items };
}

function validateFieldKind(value: unknown, kind: string): boolean {
  switch (kind) {
    case 'string': return typeof value === 'string';
    case 'string-or-null': return typeof value === 'string' || value === null;
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'array':
    case 'nodes': return Array.isArray(value);
    case 'object': return record(value) !== undefined;
    default: return true;
  }
}

const KIND_LABEL: Record<string, string> = {
  string: 'a string', 'string-or-null': 'a string or null', number: 'a finite number',
  boolean: 'a boolean', array: 'an array', nodes: 'an array of nodes', object: 'an object', unknown: 'any value',
};

function validateSchemaFields(value: Record<string, unknown>, at: string, required: readonly string[], fields: Readonly<Record<string, string>>, enums: Readonly<Record<string, readonly string[]>>, errors: string[]): void {
  for (const field of required) {
    if (!(field in value) || value[field] === undefined || value[field] === null) {
      errors.push(`${at}.${field} is required`);
    }
  }
  for (const [field, kind] of Object.entries(fields)) {
    if (!(field in value) || value[field] === undefined || value[field] === null) continue;
    if (!validateFieldKind(value[field], kind)) {
      errors.push(`${at}.${field} must be ${KIND_LABEL[kind] ?? kind}`);
      continue;
    }
    const allowed = enums[field];
    if (allowed && typeof value[field] === 'string' && !allowed.includes(value[field] as string)) {
      errors.push(`${at}.${field} must be one of: ${allowed.join(', ')}`);
    }
  }
}

function validateNode(value: unknown, depth: number, at: string, errors: string[]): void {
  if (depth > GENUI_LIMITS.maxDepth) {
    errors.push(`${at} exceeds max depth ${GENUI_LIMITS.maxDepth}`);
    return;
  }
  const holder = record(value);
  if (holder === undefined) {
    errors.push(`${at} must be an object`);
    return;
  }
  const type = typeof holder.type === 'string' ? holder.type : '';
  const definition = COMPONENT_SCHEMAS[type];
  if (definition === undefined) {
    errors.push(`${at}: unknown type '${type}'`);
    return;
  }
  validateSchemaFields(holder, at, definition.required, definition.fields, definition.enums, errors);
  if (type === 'choices') {
    if (Array.isArray(holder.items)) {
      holder.items.slice(0, GENUI_LIMITS.maxChoices).forEach((item, index) => {
        const itemHolder = record(item);
        if (itemHolder === undefined) {
          errors.push(`${at}.items[${index}] must be an object`);
          return;
        }
        validateSchemaFields(itemHolder, `${at}.items[${index}]`, CHOICE_ITEM_SCHEMA.required, CHOICE_ITEM_SCHEMA.fields, CHOICE_ITEM_SCHEMA.enums, errors);
      });
    }
  }
  if (type === 'dtable' && Array.isArray(holder.rows)) {
    holder.rows.slice(0, GENUI_LIMITS.maxTableRows).forEach((row, index) => {
      if (!Array.isArray(row)) errors.push(`${at}.rows[${index}] must be an array`);
    });
  }
  if (holder.when !== undefined) {
    const when = record(holder.when);
    if (when === undefined || typeof when.field !== 'string' || !(WHEN_OPS as readonly string[]).includes(String(when.op))) {
      errors.push(`${at}.when must be {field, op, value?}`);
    }
  }
}

/** 校验规范值（不做别名归一；调用方通常先走 normalize）。 */
export function validateCanonicalGenuiSpec(value: unknown): GenuiValidation {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null) return { ok: false, errors: ['spec root must be an object'] };
  let root = value as Record<string, unknown>;
  if (isComponentRoot(root)) {
    const wrapped = wrapSingleComponentRoot(root);
    if (wrapped === null) return { ok: false, errors: ['spec.items must be an array'] };
    root = wrapped as unknown as Record<string, unknown>;
  }
  if (!Array.isArray(root.items)) return { ok: false, errors: ['spec.items must be an array'] };
  validateSchemaFields(root, 'spec', ['items'], { version: 'number', title: 'string', gap: 'number', items: 'nodes' }, {}, errors);
  let count = 0;
  root.items.forEach((item, index) => {
    if (count >= GENUI_LIMITS.maxNodes) {
      if (count === GENUI_LIMITS.maxNodes) errors.push(`spec exceeds ${GENUI_LIMITS.maxNodes} nodes; tail elided`);
      count += 1;
      return;
    }
    count += 1;
    validateNode(item, 0, `items[${index}]`, errors);
  });
  const unique = [...new Set(errors)];
  return { ok: unique.length === 0, errors: unique };
}

/** 归一后再校验（模型写的别名不产生假错误）。 */
export function validateGenuiSpec(value: unknown): GenuiValidation {
  return validateCanonicalGenuiSpec(normalizeGenuiSpec(value).value);
}

export interface GenuiProcessResult {
  value: unknown;
  normalized: unknown;
  repaired: GenuiSpec | null;
  spec: GenuiSpec | null;
  errors: string[];
  warnings: GenuiDiagnostic[];
  declaredCount: number;
  renderedCount: number;
}

/**
 * 共享管线：别名归一 → 确定性修复 → 校验 → 诊断 → 计数。
 * 任何一步都不写游戏状态。
 */
export function processGenuiSpec(value: unknown): GenuiProcessResult {
  const normalized = normalizeGenuiSpec(value);
  const repaired = repairCanonicalGenuiSpec(normalized.value);
  const validation = validateCanonicalGenuiSpec(normalized.value);
  const declaredCount = countGenuiNodes(normalized.value, GENUI_LIMITS.maxNodes + 1);
  const renderedCount = repaired === null ? 0 : countGenuiNodes(repaired);
  const errors = validation.errors.filter(error => !error.includes(': unknown type '));
  if (declaredCount > renderedCount) {
    errors.push(`repair dropped ${declaredCount - renderedCount} declared node(s): declared ${declaredCount}, rendered ${renderedCount}`);
  }
  const warnings: GenuiDiagnostic[] = [...normalized.warnings, ...diagnoseUnknownGenuiFields(normalized.value)];
  return {
    value: normalized.value,
    normalized: normalized.value,
    repaired,
    spec: repaired,
    errors: [...new Set(errors)],
    warnings,
    declaredCount,
    renderedCount,
  };
}

/** 只有“预算/剪枝”类错误时算可渲染。 */
export function isIntentionalBudgetCut(processed: GenuiProcessResult): boolean {
  return processed.errors.length > 0
    && processed.errors.every(error => error.startsWith('repair dropped ') || error.startsWith('spec exceeds '))
    && processed.repaired !== null;
}

export function isRenderableProcess(processed: GenuiProcessResult): boolean {
  return processed.spec !== null && (processed.errors.length === 0 || isIntentionalBudgetCut(processed));
}

/**
 * 坏节点剪枝后再试一次：好节点照常渲染。
 * 注意：对创角必需字段，这一层剪枝不等于兜底——宿主状态机必须另外补齐（见 creationPlan）。
 */
export function partialRepairGenuiSpec(processed: GenuiProcessResult): GenuiSpec | null {
  if (isRenderableProcess(processed)) return processed.spec;
  if (processed.spec === null) return null;
  // repair 已经按类型逐节点丢弃；这里只确认“还有能渲染的节点”。
  return processed.renderedCount > 0 ? processed.spec : null;
}
