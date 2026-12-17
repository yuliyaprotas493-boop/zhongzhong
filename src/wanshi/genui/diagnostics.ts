// GenUI 内核 · 诊断
// 结构复用 DSH GenUI v0.13.0 `src/client/genui-runtime/diagnostics.ts`：
// 只报未知字段（warning，不阻塞渲染），组件表换成本仓 schema.ts。
import { COMPONENT_SCHEMAS, GENUI_SPEC_SCHEMA } from './schema';
import type { ComponentSchema } from './schema';
import { isComponentRoot } from './spec';
import { asRecord as record } from './objects';
import type { GenuiDiagnostic } from './types';

function isNode(value: unknown): value is Record<string, unknown> {
  const candidate = record(value);
  return candidate !== undefined && typeof candidate.type === 'string';
}

function pushUnknownField(warnings: GenuiDiagnostic[], path: string, field: string, type: string): void {
  warnings.push({
    kind: 'unknown-field', path: `${path}.${field}`, type, field,
    message: `${path}.${field}: unknown field for '${type}'`,
  });
}

function recordFields(value: unknown, path: string, type: string, fields: Readonly<Record<string, unknown>>, warnings: GenuiDiagnostic[]): void {
  const holder = record(value);
  if (holder === undefined) return;
  for (const field of Object.keys(holder)) {
    if (!(field in fields)) pushUnknownField(warnings, path, field, type);
  }
}

function visit(node: Record<string, unknown>, path: string, definition: ComponentSchema, warnings: GenuiDiagnostic[]): void {
  const type = node.type as string;
  for (const field of Object.keys(node)) {
    if (field === 'type' || field in definition.fields) continue;
    pushUnknownField(warnings, path, field, type);
  }
  // 嵌套记录（选项组条目）的未知字段同样是 warning。
  if (Array.isArray(node.items) && type === 'choices') {
    node.items.forEach((item, index) => {
      const holder = record(item);
      if (holder === undefined) return;
      for (const field of Object.keys(holder)) {
        if (['title', 'detail', 'tone', 'opens'].includes(field)) continue;
        pushUnknownField(warnings, `${path}.items[${index}]`, field, 'choices');
      }
    });
  }
}

/**
 * 报出原生节点上的未知字段（warning，不阻塞）。
 * 未知类型保持不透明，不在这里诊断。
 */
export function diagnoseUnknownGenuiFields(value: unknown): GenuiDiagnostic[] {
  const warnings: GenuiDiagnostic[] = [];
  const root = record(value);
  if (root === undefined) return warnings;
  const visitNode = (node: Record<string, unknown>, path: string): void => {
    const type = node.type as string;
    const definition = COMPONENT_SCHEMAS[type];
    if (definition === undefined) return;
    visit(node, path, definition, warnings);
  };
  if (Array.isArray(root.items) && !isComponentRoot(root)) {
    for (const field of Object.keys(root)) {
      if (field in GENUI_SPEC_SCHEMA.fields) continue;
      pushUnknownField(warnings, 'spec', field, 'spec');
    }
    root.items.forEach((item, index) => {
      if (isNode(item)) visitNode(item, `items[${index}]`);
    });
  } else if (typeof root.type === 'string') {
    visitNode(root, 'spec');
  } else {
    for (const field of Object.keys(root)) {
      if (field in GENUI_SPEC_SCHEMA.fields) continue;
      pushUnknownField(warnings, 'spec', field, 'spec');
    }
  }
  return warnings;
}

/** 递归统计原生节点数（上限保护）。 */
export function countGenuiNodes(value: unknown, cap = Number.POSITIVE_INFINITY): number {
  const root = record(value);
  if (root === undefined) return 0;
  if (typeof root.type === 'string') return 1;
  if (!Array.isArray(root.items)) return 0;
  let count = 0;
  for (const item of root.items) {
    if (count >= cap) break;
    const node = record(item);
    if (node !== undefined && typeof node.type === 'string') count += 1;
  }
  return Math.min(count, cap);
}
