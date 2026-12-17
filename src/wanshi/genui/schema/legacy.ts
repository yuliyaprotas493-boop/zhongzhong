// GenUI 内核 · 组件字段表（一期）
// 来源：DSH GenUI v0.13.0 `src/client/genui-runtime/schema.ts` 的引擎结构（原样复用），
// 组件词表换成《种种》自己的块词汇（chapter/text/choices/form/ledger/dtable/card/gallery）。
// 只登记一期要用的组件：单选、下拉、输入、滑块、选项组、提交，以及现有展示块的最小集。
// 不登记 DSH 的图表、3D、地图、社交预览等重型组件（审计裁决：丢弃）。
import type { ComponentFieldKind } from '../types';

/** 一个组件在 schema 里的字段声明。结构与 DSH v0.13.0 一致。 */
export interface ComponentSchema {
  readonly required: readonly string[];
  readonly fields: Readonly<Record<string, ComponentFieldKind>>;
  readonly enums: Readonly<Record<string, readonly string[]>>;
  readonly optional: Readonly<Record<string, ComponentFieldKind>>;
  /** 别名表：模型常写的名字 → 规范字段名。 */
  readonly aliases: Readonly<Record<string, string>>;
  /** 枚举值别名：written → canonical。 */
  readonly valueAliases: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly oneOfRequired: readonly (readonly string[])[];
  readonly rules: readonly ComponentRule[];
  readonly nested: Readonly<Record<string, ComponentRecordSchema>>;
}

export interface ComponentRecordSchema {
  readonly required: readonly string[];
  readonly fields: Readonly<Record<string, ComponentFieldKind>>;
  readonly enums: Readonly<Record<string, readonly string[]>>;
  readonly nested: Readonly<Record<string, ComponentRecordSchema>>;
  readonly aliases: Readonly<Record<string, string>>;
}

export interface ComponentOneOfRule {
  readonly kind: 'one-of-required';
  readonly fields: readonly string[];
  readonly message?: string;
}

export interface ComponentConditionalRule {
  readonly kind: 'required-if';
  readonly when: { readonly field: string; readonly equals: unknown };
  readonly required: readonly string[];
  readonly message?: string;
}

export type ComponentRule = ComponentOneOfRule | ComponentConditionalRule;

/** 创角与通用交互共用的表单类型（与旧协议 formKinds 同名）。 */
export const FORM_KINDS = ['schoice', 'dropdown', 'inputline', 'sliderpick', 'mchoice', 'actionbtn', 'finalize'] as const;
export const CHOICE_KINDS = ['schoice', 'dropdown', 'mchoice'] as const;
export const TONE_VALUES = ['bold', 'steady', 'warm', 'risky'] as const;
export const WHEN_OPS = ['empty', 'not-empty', 'checked', 'eq', 'neq', 'in', 'not-in', 'gt', 'gte', 'lt', 'lte'] as const;

const schema = (
  required: readonly string[],
  fields: Readonly<Record<string, ComponentFieldKind>>,
  options: {
    aliases?: Readonly<Record<string, string>>;
    enums?: Readonly<Record<string, readonly string[]>>;
    valueAliases?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    oneOfRequired?: readonly (readonly string[])[];
    nested?: Readonly<Record<string, ComponentRecordSchema>>;
  } = {},
): ComponentSchema => {
  const optional = Object.fromEntries(
    Object.entries(fields).filter(([field]) => field !== 'type' && !required.includes(field)),
  ) as Record<string, ComponentFieldKind>;
  const oneOfRequired = options.oneOfRequired ?? [];
  return {
    required,
    fields,
    optional,
    aliases: options.aliases ?? {},
    valueAliases: options.valueAliases ?? {},
    oneOfRequired,
    rules: oneOfRequired.map(fieldsInRule => ({ kind: 'one-of-required' as const, fields: fieldsInRule })),
    enums: options.enums ?? {},
    nested: options.nested ?? {},
  };
};

const recordSchema = (
  required: readonly string[],
  fields: Readonly<Record<string, ComponentFieldKind>>,
  aliases: Readonly<Record<string, string>> = {},
  enums: Readonly<Record<string, readonly string[]>> = {},
): ComponentRecordSchema => ({ required, fields, enums, nested: {}, aliases });

const nodeFields = { type: 'string' } as const;
const whenField = { when: 'object' } as const;

const choiceItemSchema = recordSchema(
  ['title'],
  { title: 'string', detail: 'string', tone: 'string', opens: 'boolean' },
  { label: 'title', name: 'title', text: 'title', desc: 'detail', description: 'detail' },
  { tone: TONE_VALUES },
);

/** 根规格 schema：与 DSH v0.13.0 的 GENUI_SPEC_SCHEMA 同形。 */
export const GENUI_SPEC_SCHEMA = schema(['items'], {
  version: 'number',
  title: 'string',
  gap: 'number',
  items: 'nodes',
});

/** 《种种》一期组件白名单与字段表。 */
export const COMPONENT_SCHEMAS: Readonly<Record<string, ComponentSchema>> = {
  chapter: schema(['title'], { ...nodeFields, title: 'string' }, { aliases: { name: 'title' } }),
  text: schema(['content'], { ...nodeFields, content: 'string' }, { aliases: { text: 'content', body: 'content', prose: 'content' } }),
  choices: schema(
    ['items'],
    { ...nodeFields, title: 'string', items: 'array', ...whenField },
    { aliases: { options: 'items', choices: 'items' } },
  ),
  form: schema(
    ['title'],
    {
      ...nodeFields,
      kind: 'string',
      title: 'string',
      options: 'array',
      placeholder: 'string',
      min: 'number',
      max: 'number',
      step: 'number',
      value: 'number',
      label: 'string',
      ...whenField,
    },
    {
      aliases: { label: 'title', text: 'title', desc: 'title', choices: 'options', items: 'options' },
      enums: { kind: FORM_KINDS },
    },
  ),
  ledger: schema(['rows'], { ...nodeFields, rows: 'array' }, { aliases: { items: 'rows' } }),
  dtable: schema(
    ['rows'],
    { ...nodeFields, head: 'array', rows: 'array' },
    { aliases: { columns: 'head', data: 'rows', items: 'rows' } },
  ),
  card: schema(['name'], { ...nodeFields, name: 'string' }, { aliases: { title: 'name', label: 'name' } }),
  gallery: schema(['names'], { ...nodeFields, names: 'array' }, { aliases: { items: 'names', images: 'names' } }),
  submit: schema(['label'], { ...nodeFields, label: 'string' }, { aliases: { title: 'label', text: 'label' } }),
};

export const GENUI_NATIVE_TYPES: ReadonlySet<string> = new Set(Object.keys(COMPONENT_SCHEMAS));

/** 交互节点：form 的交互 kind 与 submit。 */
export const GENUI_INTERACTIVE_TYPES: ReadonlySet<string> = new Set(['form', 'choices', 'submit']);

export const CHOICE_ITEM_SCHEMA = choiceItemSchema;

/** 资源上限（对齐 DSH v0.13.0 limits，去掉 DSH 专属项）。 */
export const GENUI_LIMITS = {
  maxDepth: 8,
  maxNodes: 200,
  maxString: 2000,
  maxTitle: 120,
  maxOptions: 50,
  maxChoices: 24,
  maxLedgerRows: 60,
  maxTableRows: 50,
  maxTableCols: 12,
  maxGalleryNames: 12,
} as const;
