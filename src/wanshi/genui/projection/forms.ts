// C15 · 语义投影的封闭词表：语义 kind 一一对应到已注册的 L1 组件。
// 词表之外没有“默认组件”，未知 kind 一律拒绝。
import type { ComponentType, StateValue } from '../schema';
import { component as lookup, WRITABLE_PROPS as writable } from '../fieldPolicy';
import { controlError, fieldKey, validField } from '../fieldValidation';

export interface SemanticForm {
  readonly kind: string;
  readonly component: ComponentType;
  readonly children: boolean;
}

const pairs: readonly (readonly [string, ComponentType])[] = [
  ['frame', 'Container'],
  ['line', 'Row'],
  ['stack', 'Column'],
  ['columns', 'Grid'],
  ['layer', 'Stack'],
  ['wrap', 'Flow'],
  ['viewport', 'ScrollArea'],
  ['media-box', 'AspectRatio'],
  ['separator', 'Divider'],
  ['gap', 'Spacer'],
  ['pager', 'Carousel'],
  ['fold', 'Collapse'],
  ['paragraph', 'Text'],
  ['heading', 'Title'],
  ['note', 'Caption'],
  ['tag', 'Label'],
  ['reading', 'Value'],
  ['quotation', 'Quote'],
  ['highlight', 'Emphasis'],
  ['command', 'Button'],
  ['text-field', 'Input'],
  ['long-text-field', 'Textarea'],
  ['single-choice', 'Radio'],
  ['multi-choice', 'Checkbox'],
  ['range', 'Slider'],
  ['dropdown', 'Select'],
  ['switcher', 'Segmented'],
  ['glyph', 'Icon'],
  ['picture', 'Image'],
  ['mark', 'Shape'],
  ['meter', 'Progress'],
  ['state-tag', 'StatusBadge'],
  ['diagram', 'Chart'],
  ['sequence', 'List'],
  ['grid-table', 'Table'],
  ['dialog', 'Popup'],
  ['panel', 'Card'],
  ['color-sample', 'Swatch'],
  ['material-sample', 'Material'],
  ['object-inspection', 'Inspect'],
  ['unit-chart', 'FChart'],
  ['scene-sketch', 'Scene'],
  ['media-asset', 'Media'],
  // A-J 三新组件（2026-12-12 冻结清零补齐）：'switcher' 已指 Segmented（选一个值），
  // Switcher 是切换几面内容，故用 view-switcher 区分；Metric 是名值紧邻，区别于 reading（裸值）。
  ['named-reading', 'Metric'],
  ['view-switcher', 'Switcher'],
  ['detail-levels', 'Levels'],
  // J Motif（v1.3.140 注册表 46→47，2026-12-12 冻结3清零补齐）：纯装饰母题叶子，
  // 区别于 mark→Shape（单个形状标记）与 scene-sketch→Scene（场景速写）。
  ['motif', 'Motif'],
  // B-I 深化第二批（v1.3.141）：七新原语各占一 kind，旧 kind 不动（兼容已投影规格）。
  ['semantic-glyph', 'Glyph'],
  ['status-mark', 'Mark'],
  ['gauge', 'Gauge'],
  ['disclosure', 'Disclosure'],
  ['data-grid', 'DataGrid'],
  ['ordered-sequence', 'Sequence'],
  ['overlay', 'Overlay'],
];

export const SEMANTIC_FORMS: readonly SemanticForm[] = pairs.map(([kind, component]) => ({
  kind,
  component,
  children: lookup(component)?.children === true,
}));

const byKind = new Map(SEMANTIC_FORMS.map(form => [form.kind, form]));

export function formFor(kind: unknown): SemanticForm | undefined {
  return typeof kind === 'string' ? byKind.get(kind) : undefined;
}

// 旧公共导出保持独立；即使外部改写投影表，也不能改变渲染或宿主写权限。
export const WRITABLE_PROPS: Readonly<Record<string, string>> = { ...writable };
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export function validPropValue(kind: unknown, v: unknown): boolean {
  return validField(kind, v, record);
}

const descriptions = {
  'invalid options': 'Segmented needs 2–4 options',
  'no enabled options': 'no enabled options',
  'invalid selection': 'selection is not among enabled options',
  'invalid input value': 'input value does not match its type',
  'invalid slider': 'slider range or step is invalid',
  'invalid progress': 'progress value is out of range',
  'invalid table rows': 'table rows do not match columns',
  'invalid table filter': 'filter must identify one declared boolean column',
  'invalid chart': 'chart series do not match labels',
    'invalid score source': 'invalid authored score source',
};

export function isSemanticKey(v: unknown): v is string {
  return fieldKey(v);
}

/**
 * 组件级交叉约束（与 renderer 同口径）：选项、范围、进度、表格、图表、动作键。
 * rootState 缺省表示当前上下文没有声明状态，updateLocalState 动作一律不合法。
 */
export function componentConstraintError(type: ComponentType, props: Record<string, unknown>, rootState?: Record<string, StateValue>): string | undefined {
  if (type === 'Button' && record(props.action) && props.action.type === 'updateLocalState') {
    const actionKey = props.action.key as string;
    const value = props.action.value;
    if (!rootState || !Object.hasOwn(rootState, actionKey)) return `action key '${actionKey}' is not declared`;
    const declared = rootState[actionKey];
    if (Array.isArray(declared) ? !Array.isArray(value) : typeof declared !== typeof value || (declared === null) !== (value === null)) {
      return `action value does not match declared type of '${actionKey}'`;
    }
  }
  const error = controlError(type, props, 'project');
  return error && descriptions[error];
}
