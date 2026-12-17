// 创角字段骨架（宿主状态机的一期注册表）
// 字段名是静态的（genres.ts 的 fields），选项与描述由模型现编；
// 这里只登记「字段类型 + 是否必需 + 最少选项数 + 字段约束」。
// 选项只取模型提供的内容；缺失时回退为自由输入。
// 身份（出身/家户身份等）由程序随机抽，不在这里，也不做成选择项（creationRules.ts 的口径）。

export type CreationFieldKind = 'schoice' | 'dropdown' | 'inputline' | 'sliderpick' | 'mchoice';

export interface CreationFieldRule {
  kind: CreationFieldKind;
  /** 选择类必选；自由输入可留空（与旧流程一致）。 */
  required: boolean;
  /** 选择类的最少选项数；0 表示不设下限。 */
  minOptions: number;
  placeholder?: string;
}

const INPUT: CreationFieldRule = { kind: 'inputline', required: false, minOptions: 0 };

/** 固定字段规则；其余字段走默认（自由输入，始终可操作、可提交）。 */
export const CREATION_FIELD_RULES: Readonly<Record<string, CreationFieldRule>> = {
  姓名: { ...INPUT, placeholder: '留空也可以' },
  性别: { ...INPUT, placeholder: '自由填写' },
  年龄: { ...INPUT, placeholder: '填写年龄' },
  灵根: { kind: 'schoice', required: true, minOptions: 8 },
  灵根自定义: { ...INPUT, placeholder: '自定义灵根的名称，如：星辰灵根' },
};

export function ruleForField(field: string): CreationFieldRule {
  return CREATION_FIELD_RULES[field] ?? INPUT;
}

/** 该字段是不是单选类（需要至少一项才能提交）。 */
export function isChoiceField(field: string): boolean {
  const kind = ruleForField(field).kind;
  return kind === 'schoice' || kind === 'dropdown' || kind === 'sliderpick';
}
