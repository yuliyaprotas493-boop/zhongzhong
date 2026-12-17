/** Declarative composition contract. These types do not parse or execute model output. */
import { COMPONENT_REGISTRY } from './registry';
import { activeCompositionLimits, activeStateLimits, type CompositionLimitProfile } from '../../core/openOutputConfig';

export const COMPOSITION_SCHEMA_VERSION = 1 as const;
// 限额由 openOutputConfig 集中控制：默认大幅放宽，一键收回时退回严格基线。
// 使用可枚举 getter：既兼容 renderer/validation 的 freezePolicy，也支持运行时开关即时切换。
export const COMPOSITION_LIMITS: CompositionLimitProfile = {
  get maxDepth() { return activeCompositionLimits().maxDepth; },
  get maxNodes() { return activeCompositionLimits().maxNodes; },
  get maxString() { return activeCompositionLimits().maxString; },
  get maxOptions() { return activeCompositionLimits().maxOptions; },
  get maxColumns() { return activeCompositionLimits().maxColumns; },
  get maxRows() { return activeCompositionLimits().maxRows; },
  get maxSeries() { return activeCompositionLimits().maxSeries; },
  get maxExpressionDepth() { return activeCompositionLimits().maxExpressionDepth; },
};
export const ICON_NAMES = ['check', 'close', 'info', 'warning', 'help', 'search', 'chevron-left', 'chevron-right', 'chevron-down', 'plus', 'minus'] as const;
export const MAX_LOCAL_UPDATES = 8;
export const ACTION_TYPES = ['updateLocalState', 'submitIntent'] as const;
export const EXPRESSION_OPS = ['add', 'subtract', 'multiply', 'divide', 'min', 'max', 'eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'and', 'or', 'not', 'if', 'sum', 'clamp'] as const;
export const EXPRESSION_ARITY: Readonly<Record<typeof EXPRESSION_OPS[number], number | { min: number }>> = Object.fromEntries(
  // 结合律 op（add/multiply/min/max/and/or，sum 单参亦可）n 元：模型三参合取/求和是常态，折二元只增深度不增语义。
  EXPRESSION_OPS.map(op => [op, op === 'not' ? 1 : op === 'if' || op === 'clamp' ? 3 : op === 'sum' ? { min: 1 } : ['add','multiply','min','max','and','or'].includes(op) ? { min: 2 } : 2]),
) as Readonly<Record<typeof EXPRESSION_OPS[number], number | { min: number }>>;
export const MAX_SUBMIT_INTENT_SET_ITEMS = activeStateLimits().maxSubmitIntentSetItems;
export const activeMaxSubmitIntentSetItems = (): number => activeStateLimits().maxSubmitIntentSetItems;
export const STATE_KEY_MAX_LENGTH = 64;
export const RESERVED_STATE_KEYS = ['constructor', 'prototype', '__proto__'] as const;
export const STATE_KEY_PATTERN = `^[A-Za-z\u4e00-\u9fff][A-Za-z0-9_\\-\u4e00-\u9fff]{0,${STATE_KEY_MAX_LENGTH - 1}}$`;
export type ComponentType = typeof COMPONENT_REGISTRY[number]['type'];
export type IconName = typeof ICON_NAMES[number];
export type Scalar = string | number | boolean | null;
export type StateValue = Scalar | string[];
export interface Option { value: string; label: string; disabled?: boolean }
export interface TableColumn { key: string; label: string; align?: 'start' | 'center' | 'end'; width?: 'auto' | 'narrow' | 'wide' }
export type DataRow = Record<string, string | number | boolean>;
export interface Series { label: string; values: number[] }
export type Expression = { ref: string } | { literal: Scalar } | { op: typeof EXPRESSION_OPS[number]; args: Expression[] };
export type Binding = { state: string } | { expression: Expression } | { data: string };
export type ActionSet = { key: string; value: StateValue };
/** submitIntent 的 set 可带多项：方向与模型自带参数一起落，不互相覆盖。 */
export type LocalStep = {type:'updateLocalState'; set: {key:string; expression:Expression}[]};
export type Action = LocalStep | { type: 'updateLocalState'; key: string; value: StateValue } | { type: 'submitIntent'; value: string; set?: ActionSet | ActionSet[] };
export interface CompositionNode {
  type: ComponentType;
  id?: string;
  props?: Record<string, unknown>;
  bind?: Record<string, Binding>;
  children?: CompositionNode[];
  /** 假时节点不挂载；由 renderer 入口求值。 */
  when?: Expression;
  /** 子树内命名派生值，通过 {ref: 名} 引用。 */
  derived?: Record<string, Expression>;
  /** 集合渲染：宿主可见事实的数组路径，节点作模板逐项克隆（hostData 展开，渲染器不见此键）。 */
  repeat?: string;
}
export interface CompositionSpec {
  schema: 'wanshi-composition';
  version: typeof COMPOSITION_SCHEMA_VERSION;
  state?: Record<string, StateValue>;
  root: CompositionNode;
}
/** Required literal or bound props; all remaining registered props are optional. */
export const REQUIRED_PROPS: Readonly<Record<ComponentType, readonly string[]>> = {
  Container: [], Row: [], Column: [], Grid: ['columns'], Stack: [], Flow: [], ScrollArea: [], AspectRatio: [], Divider: [], Spacer: [], Carousel: [], Collapse: ['label'],
  Text: ['text'], Title: ['text'], Caption: ['text'], Label: ['text'], Value: ['value'], Quote: ['text'], Emphasis: ['text'],
  Button: ['label', 'action'], Input: ['name'], Textarea: ['name'], Radio: ['name', 'options'], Checkbox: ['name', 'options'],
  Slider: ['name', 'min', 'max', 'step'], Select: ['name', 'options'], Segmented: ['name', 'options'],
  Icon: ['name'], Image: ['src', 'alt'], Shape: ['kind'], Progress: ['value', 'max'], StatusBadge: ['label'],
  Chart: ['kind', 'data', 'labels'], List: [], Table: ['columns', 'rows'], Popup: ['title'], Card: [],
  Swatch: ['color'], Material: [], Inspect: ['label'], FChart: ['data'], Scene: ['objects'], Media: ['kind', 'asset', 'alt'],
  Metric: ['label', 'value'], Switcher: ['labels'], Levels: ['labels'], Motif: ['name'],
  Glyph: ['name'], Mark: ['status'], Gauge: ['value', 'max'], Disclosure: ['label'],
  DataGrid: ['columns', 'rows'], Sequence: [], Overlay: ['title'],
};
