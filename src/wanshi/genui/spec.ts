// GenUI 内核 · 根规格解析
// 原样复用 DSH GenUI v0.13.0 `src/client/spec.ts` 的根形状判定与单组件根包装
// （parseGenuiSpec / isComponentRoot / wrapSingleComponentRoot / isGenuiSpec），
// 只把类型与组件表换成本仓的 schema.ts。
import { COMPONENT_SCHEMAS, GENUI_NATIVE_TYPES } from './schema';
import type { GenuiNode, GenuiSpec } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNode(value: unknown): value is GenuiNode {
  return isRecord(value) && typeof value.type === 'string' && value.type !== '';
}

/** 解析围栏正文为规格；不是合法规格时返回 null。 */
export function parseGenuiSpec(raw: string): GenuiSpec | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (isGenuiSpec(value)) return value;
  // 单组件根（{"type":"form",…} 当作整段正文）是合法的简写：包成单条规格。
  return wrapSingleComponentRoot(value);
}

/**
 * 裸组件根判定：带白名单 type 的对象优先按组件读，不当信封读。
 * 与 DSH v0.13.0 同口径。
 */
export function isComponentRoot(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const type = value.type;
  if (typeof type !== 'string' || type === '') return false;
  if (!Array.isArray(value.items)) return true;
  return GENUI_NATIVE_TYPES.has(type);
}

/** 把裸组件包成单条规格；不是组件形状时返回 null。 */
export function wrapSingleComponentRoot(value: unknown): GenuiSpec | null {
  if (!isRecord(value)) return null;
  const type = value.type;
  if (typeof type !== 'string' || type === '') return null;
  const definition = GENUI_NATIVE_TYPES.has(type) ? COMPONENT_SCHEMAS[type] : undefined;
  // 根级 title 只在组件本身没有 title 字段时提升到规格层，避免 schema 判未知字段。
  const title = typeof value.title === 'string' && definition !== undefined && !('title' in definition.fields)
    ? value.title
    : undefined;
  const node: Record<string, unknown> = { ...value };
  if (title !== undefined) delete node.title;
  return {
    items: [node as unknown as GenuiNode],
    ...(title !== undefined ? { title } : {}),
  };
}

/** 结构守卫：这个对象是不是一个规格信封。 */
export function isGenuiSpec(value: unknown): value is GenuiSpec {
  if (!isRecord(value)) return false;
  if (isComponentRoot(value)) return false;
  if (!Array.isArray(value.items)) return false;
  if (value.title !== undefined && typeof value.title !== 'string') return false;
  if (value.gap !== undefined && typeof value.gap !== 'number') return false;
  if (value.version !== undefined && typeof value.version !== 'number') return false;
  return true;
}

/** 收集顶层 items 里已经是组件形状的节点（供解析器/诊断共用）。 */
export function nodeList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.items)) return value.items;
  return [];
}

export function isGenuiNode(value: unknown): value is GenuiNode {
  return isNode(value);
}
