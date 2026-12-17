// GenUI 内核 · 类型（一期）
// 规格解析（spec）只做「文本 → 规格对象」，不碰 DOM、不碰游戏状态。
// 组件词表以 schema.ts 为准；这里是所有模块共用的形状定义。

export type ComponentFieldKind =
  | 'string'
  | 'string-or-null'
  | 'number'
  | 'boolean'
  | 'nodes'
  | 'array'
  | 'object'
  | 'unknown';

/** 条件显示（v0.18 回移的最小确定性实现）。 */
export interface GenuiWhen {
  field: string;
  op: 'empty' | 'not-empty' | 'checked' | 'eq' | 'neq' | 'in' | 'not-in' | 'gt' | 'gte' | 'lt' | 'lte';
  value?: unknown;
}

export interface GenuiNodeBase {
  type: string;
  when?: GenuiWhen;
}

export interface GenuiChapterNode extends GenuiNodeBase { type: 'chapter'; title?: string }
export interface GenuiTextNode extends GenuiNodeBase { type: 'text'; content?: string }
export interface GenuiChoiceItem {
  title: string;
  detail?: string;
  tone?: string;
  opens?: boolean;
}
export interface GenuiChoicesNode extends GenuiNodeBase {
  type: 'choices';
  title?: string;
  items?: Array<GenuiChoiceItem | string>;
}
export interface GenuiFormNode extends GenuiNodeBase {
  type: 'form';
  kind?: string;
  title?: string;
  options?: string[];
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  label?: string;
}
export interface GenuiLedgerNode extends GenuiNodeBase { type: 'ledger'; rows?: string[] }
export interface GenuiDTableNode extends GenuiNodeBase { type: 'dtable'; head?: string[]; rows?: string[][] }
export interface GenuiCardNode extends GenuiNodeBase { type: 'card'; name?: string }
export interface GenuiGalleryNode extends GenuiNodeBase { type: 'gallery'; names?: string[] }
export interface GenuiSubmitNode extends GenuiNodeBase { type: 'submit'; label?: string }

export type GenuiNode =
  | GenuiChapterNode
  | GenuiTextNode
  | GenuiChoicesNode
  | GenuiFormNode
  | GenuiLedgerNode
  | GenuiDTableNode
  | GenuiCardNode
  | GenuiGalleryNode
  | GenuiSubmitNode;

export interface GenuiSpec {
  /** 规格版本（可选；消息级协议版本才是分流依据）。 */
  version?: number;
  title?: string;
  gap?: number;
  items: GenuiNode[];
}

export interface GenuiDiagnostic {
  readonly kind: 'alias' | 'unknown-field' | 'truncated' | 'dropped';
  readonly path: string;
  readonly message: string;
  readonly type?: string;
  readonly field?: string;
  readonly canonical?: string;
}

export interface GenuiValidation {
  ok: boolean;
  errors: string[];
}
