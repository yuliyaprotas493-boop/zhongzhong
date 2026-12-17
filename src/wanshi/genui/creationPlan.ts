// 创角计划：保留模型内容，缺失时提供自由填写入口。
// 只读界面块，不写任何游戏状态，因此流式/回放可重复计算。
import type { GameBlock } from '../types';
import { matchCreationField } from '../protocol/forms';
import { ruleForField, type CreationFieldKind } from './creationRegistry';
import { isSpiritRootOption } from './host/categories';
import { creationValueError } from './creationContract';

export interface CreationOption {
  label: string;
  detail: string;
  /** 模型原文（“名字 :: 描述”），仅用于回显/调试。 */
  raw: string;
  /** “自定义/其他”选项：选中后要再填一个名字。 */
  custom?: boolean;
}

export interface CreationField {
  key: string;
  label: string;
  kind: CreationFieldKind;
  required: boolean;
  minOptions: number;
  options: CreationOption[];
  placeholder: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  /** 旧档已提交过的作答 / 模型预填，回显用。 */
  initial: string;
  /** 保留旧类型供已有调用方兼容；新计划只产生 model 或 input。 */
  origin: 'model' | 'model+pool' | 'pool' | 'input';
  /** 视觉提示：指定特殊渲染方式，如灵石展示 */
  visualHint?: 'spirit-stone';
}

export interface CreationPlan {
  fields: CreationField[];
  /** 模型提供了内容的字段数。 */
  modelFields: number;
  /** 回退到输入的字段数。 */
  fallbackFields: number;
  diagnostics: string[];
}

const CUSTOM_RE = /^(?:自定义|其他|自设|另填|自己写)(?=$|[\s（(：:·]|灵根|选项)/;

function splitRaw(raw: string): { label: string; detail: string } {
  const at = raw.indexOf('::');
  if (at < 0) return { label: raw.trim(), detail: '' };
  return { label: raw.slice(0, at).trim(), detail: raw.slice(at + 2).trim() };
}

function toOption(raw: string): CreationOption | null {
  const split = splitRaw(raw);
  if (!split.label) return null;
  return { ...split, raw: raw.trim(), ...(CUSTOM_RE.test(split.label) ? { custom: true } : {}) };
}

function dedupe(options: readonly CreationOption[]): CreationOption[] {
  const seen = new Set<string>();
  const out: CreationOption[] = [];
  for (const option of options) {
    if (seen.has(option.label)) continue;
    seen.add(option.label);
    out.push(option);
  }
  return out;
}

/** 从旧回执/模型预填里取作答值（“【单选】灵根：天灵根” → “天灵根”）。 */
function sentValue(sent: string | null | undefined): string {
  const line = (sent || '').split('\n')[0]?.trim() ?? '';
  if (!line) return '';
  const body = line.replace(/^【[^】]+】/, '');
  const at = body.indexOf('：');
  const value = (at >= 0 ? body.slice(at + 1) : body).trim();
  return value === '（留空，由你酌情安排）' ? '' : value;
}

function formOptions(block: Extract<GameBlock, { type: 'form' }>): CreationOption[] {
  const raw = Array.isArray(block.payload?.options) ? block.payload.options as unknown[] : [];
  return dedupe(raw.filter((entry): entry is string => typeof entry === 'string').map(toOption).filter((option): option is CreationOption => option !== null));
}

function blockPreference(block: GameBlock): number {
  if (block.type !== 'form') return 99;
  if (['schoice', 'dropdown', 'mchoice'].includes(block.kind)) return 0;
  if (block.kind === 'sliderpick') return 1;
  if (block.kind === 'inputline') return 2;
  return 99;
}

/**
 * 生成创角计划。
 * @param fields 题材创角字段（genres.ts）
 * @param blocks 最后一条主持消息解析出的块（可以是空数组：模型没回/超时/空白）
 */
export function buildCreationPlan(fields: readonly string[], blocks: readonly GameBlock[], options: { xianxia?: boolean; worldId?: string } = {}): CreationPlan {
  void options;
  const keys = [...new Set(fields.filter(field => typeof field === 'string' && field.trim()).map(field => field.trim()))];
  const diagnostics: string[] = [];
  const planFields: CreationField[] = [];
  let modelFields = 0;
  let fallbackFields = 0;

  for (const key of keys) {
    const rule = ruleForField(key);
    const candidates = blocks
      .filter((block): block is Extract<GameBlock, { type: 'form' }> =>
        block.type === 'form' && matchCreationField(String(block.title || block.payload?.title || ''), [key]) === key)
      .sort((a, b) => blockPreference(a) - blockPreference(b));
    if (candidates.some(block => block.kind === 'mchoice')) {
      diagnostics.push(`${key}：创角暂不支持多选，已使用其他可用字段或默认表单`);
    }
    const primary = candidates.find(block => {
      if (!['schoice', 'dropdown', 'inputline', 'sliderpick'].includes(block.kind)) return false;
      if (rule.required && !['schoice', 'dropdown'].includes(block.kind)) return false;
      if (block.kind !== 'sliderpick') return true;
      const min = Number(block.payload?.min ?? 0);
      const max = Number(block.payload?.max ?? 100);
      const step = Number(block.payload?.step ?? 1);
      const value = Number(block.payload?.val ?? min);
      const valid = [min, max, step, value].every(Number.isFinite) && min <= max && step > 0 && value >= min && value <= max;
      if (!valid) diagnostics.push(`${key}：滑块范围无效，已使用默认表单`);
      return valid;
    });
    const initial = sentValue(primary?.sent ?? null);

    let kind: CreationFieldKind = rule.kind;
    let optionsList: CreationOption[] = [];
    let placeholder = rule.placeholder ?? '';
    let min: number | undefined;
    let max: number | undefined;
    let step: number | undefined;
    let value: number | undefined;
    let origin: CreationField['origin'] = 'input';

    // 模型选项原样保留，不补造。数值范围必须由权威规则提供，不能采信模型。
    if (primary && ['schoice', 'dropdown'].includes(primary.kind)) {
      optionsList = formOptions(primary);
      if (optionsList.length > 0) {
        kind = primary.kind === 'dropdown' ? 'dropdown' : 'schoice';
        origin = 'model';
      } else {
        kind = 'inputline';
        diagnostics.push(`${key}：没有可用选项，请自行填写`);
      }
    } else if (primary?.kind === 'inputline') {
      kind = 'inputline';
      placeholder = String(primary.payload?.ph || rule.placeholder || '');
      origin = 'model';
    } else {
      kind = 'inputline';
      diagnostics.push(`${key}：缺少可用内容，请自行填写`);
    }

    // 旧档/模型预填：值不在选项里也不能丢，补成一项（玩家的选择优先于新内容）。
    let initialLabel = initial;
    if (kind === 'schoice' || kind === 'dropdown') {
      const split = splitRaw(initial);
      initialLabel = split.label;
      if (initialLabel && !optionsList.some(option => option.label === initialLabel)) {
        const option = toOption(initial);
        if (option !== null) optionsList = [option, ...optionsList];
      }
    }

    // 选项必须能通过提交校验，旧回执也不能重新引入非法选项。
    optionsList = optionsList.filter(option => !creationValueError(key, option.label)
      && (key !== '灵根' || (isSpiritRootOption(option.label) && (option.custom || !/(?:自定义|自设|其他)/u.test(option.label)))));

    // 单选项不是选择：可用选项不足 2 项时退成自由输入，不把“唯一值”冒充成可选项。
    if ((kind === 'schoice' || kind === 'dropdown') && optionsList.length < 2) {
      kind = 'inputline';
      origin = 'input';
      diagnostics.push(`${key}：可用选项不足 2 项，请自行填写`);
    }

    // 必选跟字段规则走，不跟控件种类走：必选字段退成自由输入后仍必选（空着不能提交），
    // 自由输入字段（姓名、性别、年龄等）本身就不必选，留空没问题。
    const required = rule.required;
    if (origin === 'model') modelFields += 1;
    else fallbackFields += 1;

    planFields.push({
      key,
      label: key,
      kind,
      required,
      minOptions: kind === 'schoice' || kind === 'dropdown' ? 1 : 0,
      options: optionsList,
      placeholder,
      ...(min !== undefined ? { min, max, step, value } : {}),
      initial: initialLabel,
      origin,
      ...(key === '灵根' ? { visualHint: 'spirit-stone' as const } : {}),
    });
  }

  if (!planFields.length) diagnostics.push('题材没有登记创角字段，创角表单为空');
  return { fields: planFields, modelFields, fallbackFields, diagnostics };
}

/**
 * 创角阶段要收进宿主表单的模型块：所有创角类表单（含 [定]/[按钮]）。
 * 一期采用「一个功能一个容器」：正文只留叙述/展示块，交互统一走宿主表单，
 * 避免模型另起的字段（如本应由程序抽定的身份）在正文里长出第二套入口。
 */
export function isCreationContentBlock(block: GameBlock, fields: readonly string[]): boolean {
  void fields;
  if (block.type !== 'form') return false;
  return ['schoice', 'dropdown', 'mchoice', 'inputline', 'sliderpick', 'finalize', 'actionbtn'].includes(block.kind);
}

/** 计划是否完整（每个字段都有可操作的控件）。 */
export function isCreationPlanOperable(plan: CreationPlan): boolean {
  return plan.fields.length > 0 && plan.fields.every(field =>
    field.kind === 'inputline' || (field.kind === 'sliderpick'
      ? Number.isFinite(field.min) && Number.isFinite(field.max) && Number.isFinite(field.step) && field.min! <= field.max! && field.step! > 0
      : field.options.length >= field.minOptions && field.options.length > 0));
}

/**
 * 把玩家当前已选的值补回去：
 * 模型迟到或改写了选项时，玩家已经做过的选择仍然可见、可提交，不被新内容顶掉。
 * 选择类字段补回选项表；自由输入字段没有选项表，写回预填，玩家不用重打一遍。
 */
export function preserveCurrentChoices(plan: CreationPlan, values: Readonly<Record<string, string | number | undefined>>): CreationPlan {
  let changed = false;
  const fields = plan.fields.map(field => {
    const current = values[field.key] === undefined ? '' : String(values[field.key]).trim();
    if (!current) return field;
    if (field.kind === 'inputline') {
      if (field.initial === current) return field;
      changed = true;
      return { ...field, initial: current };
    }
    if (field.kind !== 'schoice' && field.kind !== 'dropdown') return field;
    if (field.options.some(option => option.label === current || option.raw === current)) return field;
    if (creationValueError(field.key, current) || (field.key === '灵根' && !isSpiritRootOption(current))) return field;
    changed = true;
    // 自定义选项要保住“自定义”标记，否则玩家写好的自定义名字会被当成固定选项吞掉。
    const custom = values[`${field.key}\u0000custom`];
    const isCustom = (typeof custom === 'string' && custom.trim() !== '') || /^(?:自定义|其他|自设|另填|自己写)/.test(current);
    const split = splitRaw(current);
    return { ...field, options: [{ label: split.label, detail: split.detail || '你先前选的', raw: current, ...(isCustom ? { custom: true } : {}) }, ...field.options] };
  });
  return changed ? { ...plan, fields } : plan;
}

