// GenUI 内核 · 别名归一
// 结构复用 DSH GenUI v0.13.0 `src/client/genui-runtime/normalize.ts`：
// 只做确定性别名与结构归一（不改类型、不做资源限额、不做安全过滤），
// 组件词表换成本仓 schema.ts。归一后的值同时喂给校验、修复与诊断。
import { COMPONENT_SCHEMAS, CHOICE_KINDS, FORM_KINDS } from './schema';
import type { ComponentSchema } from './schema';
import { isComponentRoot } from './spec';
import { asRecord as record } from './objects';
import type { GenuiDiagnostic, GenuiNode } from './types';

function isNode(value: unknown): value is Record<string, unknown> {
  const candidate = record(value);
  return candidate !== undefined && typeof candidate.type === 'string';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** 选项对象 → “名字 :: 描述”字符串（模型两种写法都收）。 */
function optionText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  const holder = record(value);
  if (holder === undefined) return undefined;
  const label = text(holder.label) ?? text(holder.title) ?? text(holder.name) ?? text(holder.text);
  if (label === undefined || label.trim() === '') return undefined;
  const detail = text(holder.detail) ?? text(holder.desc) ?? text(holder.description) ?? text(holder.note);
  return detail && detail.trim() ? `${label.trim()} :: ${detail.trim()}` : label.trim();
}

function optionList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    const option = optionText(entry);
    if (option !== undefined && !out.includes(option)) out.push(option);
  }
  return out;
}

function normalizeAliasFields(value: Record<string, unknown>, path: string, type: string, warnings: GenuiDiagnostic[]): Record<string, unknown> {
  const definition = COMPONENT_SCHEMAS[type];
  if (definition === undefined) return value;
  const out: Record<string, unknown> = { ...value };
  for (const [alias, canonical] of Object.entries(definition.aliases)) {
    if (!(alias in out)) continue;
    const aliasPath = `${path}.${alias}`;
    const keptCanonical = canonical in out;
    if (!keptCanonical) out[canonical] = out[alias];
    delete out[alias];
    warnings.push({
      kind: 'alias', path: aliasPath, type, field: alias, canonical,
      message: keptCanonical
        ? `${aliasPath} is ignored because canonical field '${canonical}' is present`
        : `${aliasPath} normalized/adopted as '${canonical}'`,
    });
  }
  for (const [field, values] of Object.entries(definition.valueAliases)) {
    const written = out[field];
    if (typeof written !== 'string') continue;
    const canonical = values[written];
    if (canonical === undefined || canonical === written) continue;
    out[field] = canonical;
    warnings.push({
      kind: 'alias', path: `${path}.${field}`, type, field, canonical,
      message: `${path}.${field} '${written}' normalized to '${canonical}'`,
    });
  }
  return out;
}

/** 选项组条目：字符串 → {title}；对象按别名收成 {title, detail, tone, opens}。 */
function normalizeChoiceItems(value: unknown, path: string, warnings: GenuiDiagnostic[]): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry, index) => {
    if (typeof entry === 'string') {
      const title = entry.trim();
      return title ? { title } : entry;
    }
    const holder = record(entry);
    if (holder === undefined) return entry;
    const out: Record<string, unknown> = { ...holder };
    const aliases: Record<string, string> = {
      label: 'title', name: 'title', text: 'title', desc: 'detail', description: 'detail',
    };
    for (const [alias, canonical] of Object.entries(aliases)) {
      if (!(alias in out) || canonical in out) continue;
      out[canonical] = out[alias];
      delete out[alias];
      warnings.push({
        kind: 'alias', path: `${path}[${index}].${alias}`, type: 'choices', field: alias, canonical,
        message: `${path}[${index}].${alias} normalized/adopted as '${canonical}'`,
      });
    }
    return out;
  });
}

function normalizeTableRows(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map(row => {
    if (Array.isArray(row)) return row;
    if (typeof row === 'string') return row.split('|').map(cell => cell.trim()).filter(cell => cell !== '');
    return row;
  });
}

function normalizeNode(value: unknown, path: string, warnings: GenuiDiagnostic[]): unknown {
  if (!isNode(value)) return value;
  const type = value.type as string;
  const definition: ComponentSchema | undefined = COMPONENT_SCHEMAS[type];
  // 未知类型保持不透明，交给 guard 丢弃并诊断，不在这里改写。
  if (definition === undefined) return value;
  const out = normalizeAliasFields(value, path, type, warnings);

  if (type === 'form') {
    const options = optionList(out.options);
    if (options !== undefined) out.options = options;
    // 缺 kind 或写错 kind 时按字段推断（v0.14 的「缺类型节点合法推断」思路）。
    if (typeof out.kind !== 'string' || !(FORM_KINDS as readonly string[]).includes(out.kind)) {
      const inferred = Array.isArray(out.options) && out.options.length > 0
        ? 'schoice'
        : typeof out.placeholder === 'string' || typeof out.value === 'number'
          ? 'sliderpick'
          : 'inputline';
      out.kind = inferred;
      warnings.push({
        kind: 'alias', path: `${path}.kind`, type, field: 'kind', canonical: inferred,
        message: `${path}.kind is missing or unknown; inferred '${inferred}'`,
      });
    }
  } else if (type === 'choices') {
    out.items = normalizeChoiceItems(out.items, `${path}.items`, warnings);
  } else if (type === 'dtable') {
    if (out.head !== undefined) out.head = Array.isArray(out.head) ? out.head.map(cell => String(cell).trim()) : out.head;
    if (out.rows !== undefined) out.rows = normalizeTableRows(out.rows);
  } else if (type === 'gallery') {
    if (Array.isArray(out.names)) out.names = out.names.map(name => String(name).trim()).filter(Boolean);
  } else if (type === 'submit') {
    if (out.label === undefined) out.label = '提交';
  }
  return out;
}

/**
 * 归一原始 GenUI 值。
 * @param value 原始规格或裸组件。
 * @returns 规范字段命名的值与稳定别名诊断。
 */
export function normalizeGenuiSpec(value: unknown): { value: unknown; warnings: GenuiDiagnostic[] } {
  const warnings: GenuiDiagnostic[] = [];
  if (typeof value === 'string') {
    // 双重编码：整份规格被当成 JSON 字符串塞进来，解一层。
    try {
      const decoded: unknown = JSON.parse(value);
      if (record(decoded) !== undefined || Array.isArray(decoded)) {
        value = decoded;
        warnings.push({ kind: 'alias', path: 'spec', message: 'double-encoded JSON string unwrapped into a spec value' });
      }
    } catch {
      // 不是 JSON 文本：原样返回，让修复层拒绝。
    }
  }
  if (Array.isArray(value) && value.length > 0) {
    // 根级组件列表 = 少了信封的规格。
    value = { items: value };
    warnings.push({ kind: 'alias', path: 'items', message: 'root array normalized into an items envelope' });
  }
  const root = record(value);
  if (root === undefined) return { value, warnings };
  const out = { ...root };
  if (isComponentRoot(out)) {
    return { value: normalizeNode(out, 'spec', warnings), warnings };
  }
  if (Array.isArray(out.items)) {
    out.items = out.items.map((item, index) => normalizeNode(item, `items[${index}]`, warnings));
  }
  return { value: out, warnings };
}

/** 供 toBlocks / 创角内容提取共用的选项文本归一。 */
export function normalizeOptionText(value: unknown): string | undefined {
  return optionText(value);
}

export function isChoiceKind(kind: unknown): boolean {
  return typeof kind === 'string' && (CHOICE_KINDS as readonly string[]).includes(kind);
}

/** 判断一个归一后的节点是不是交互节点。 */
export function isInteractiveNode(value: unknown): value is GenuiNode {
  if (!isNode(value)) return false;
  return value.type === 'choices' || value.type === 'form' || value.type === 'submit';
}
