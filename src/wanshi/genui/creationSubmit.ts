// 创角提交：表单值 → 规则引擎可接收的文本 + 结构化作答。
// 这里只做「字段骨架 + 类型 + 必填 + 选项归属」的确定性校验，不碰任何游戏状态；
// 真正的结算仍由 runTurn / checkCreationAnswers / 规则引擎负责。
import { creationValueError, type CreationValidationContext } from './creationContract';
import { isSpiritRootOption } from './host/categories';
import type { CreationField, CreationOption, CreationPlan } from './creationPlan';

export type CreationValues = Readonly<Record<string, string | number | undefined>>;

/** 自定义选项的附加输入键（不混进 answers，避免被当成题材字段）。 */
export const customValueKey = (field: string): string => `${field}\u0000custom`;

export interface CreationSubmission {
  ok: boolean;
  errors: string[];
  answers: Record<string, string>;
  parts: string[];
  text: string;
  context: CreationValidationContext;
}

function tagOf(field: CreationField): string {
  switch (field.kind) {
    case 'schoice': return '单选';
    case 'dropdown': return '下拉';
    case 'sliderpick': return '滑块';
    case 'mchoice': return '多选';
    default: return '输入';
  }
}

function findOption(field: CreationField, value: string): CreationOption | undefined {
  return field.options.find(option => option.label === value || option.raw === value);
}

/**
 * 把表单值合成提交包。
 * - 选择类必须有合法选项；必填缺失时 ok=false，按钮不变灰死（玩家永远能改）。
 * - 自由输入可留空（与旧流程一致）；留空字段不写进 answers。
 * - answers 的键只允许题材字段，值只取选项名/输入原文，不把描述带进角色档。
 */
export function buildCreationSubmission(plan: CreationPlan, values: CreationValues): CreationSubmission {
  const errors: string[] = [];
  const answers: Record<string, string> = {};
  const parts: string[] = [];
  const context: CreationValidationContext = { customFields: [], options: {} };

  for (const field of plan.fields) {
    if (field.kind === 'schoice' || field.kind === 'dropdown') (context.options as Record<string, string[]>)[field.key] = field.options.filter(o => !o.custom).map(o => o.label);
    const raw = values[field.key];
    const text = raw === undefined || raw === null ? '' : String(raw).trim();

    const error = field.kind !== 'sliderpick' && text && creationValueError(field.key, text);
    if (error) { errors.push(error); continue; }

    if (field.kind === 'schoice' || field.kind === 'dropdown') {
      if (!text) {
        if (field.required) errors.push(`请先选「${field.label}」`);
        continue;
      }
      const option = findOption(field, text);
      if (option === undefined) {
        errors.push(`「${field.label}」的选项已变化，请重新选择`);
        continue;
      }
      if (option.custom) {
        const custom = String(values[customValueKey(field.key)] ?? '').trim();
        if (!custom) {
          errors.push(`请写下「${field.label}」的自定义内容`);
          continue;
        }
        const customError = creationValueError(field.key, custom);
        if (customError) { errors.push(customError); continue; }
        // REPORT-247：超长显式报错，不静默截断玩家原文。
        if (custom.length > 200) { errors.push(`「${field.label}」的自定义内容超 200 字（现 ${custom.length} 字），请删减 ${custom.length - 200} 字`); continue; }
        const value = custom;
        (context.customFields as string[]).push(field.key);
        answers[field.key] = value;
        parts.push(`【输入】${field.key}：${value}`);
        continue;
      }
      if (field.key === '灵根' && (/(?:自定义|自设|其他)/u.test(option.label) || !isSpiritRootOption(option.label))) { errors.push('「灵根」不符合合法分类，请重新选择'); continue; }
      answers[field.key] = option.label;
      parts.push(`【${tagOf(field)}】${field.key}：${option.label}`);
      continue;
    }

    if (field.kind === 'sliderpick') {
      const fallback = field.value ?? field.min ?? 0;
      const parsed = text === '' ? fallback : Number(text);
      const value = Number.isFinite(parsed) ? parsed : fallback;
      const min = field.min ?? 0;
      const max = field.max ?? 100;
      const step = field.step ?? 1;
      if (![min, max, step, value].every(Number.isFinite) || min > max || step <= 0) {
        errors.push(`「${field.label}」的滑块范围无效，请重新填写`);
        continue;
      }
      const clamped = Math.min(max, Math.max(min, value));
      const sliderError = clamped === 0 && min === 0 && (field.key === '年龄' || field.key === '年岁') ? undefined : creationValueError(field.key, String(clamped));
      if (sliderError) { errors.push(sliderError); continue; }
      answers[field.key] = String(clamped);
      parts.push(`【滑块】${field.key}：${clamped}`);
      continue;
    }

    // 自由输入
    if (!text) {
      if (field.required) errors.push(`请填写「${field.label}」`);
      continue;
    }
    if (field.key === '灵根' && field.origin === 'input') (context.customFields as string[]).push(field.key);
    else if (field.key === '灵根' && (/(?:自定义|自设|其他)/u.test(text) || !isSpiritRootOption(text))) { errors.push('「灵根」不符合合法分类，请选择合法灵根'); continue; }
    if (text.length > 200) { errors.push(`「${field.label}」超 200 字（现 ${text.length} 字），请删减 ${text.length - 200} 字`); continue; }
    const value = text;
    answers[field.key] = value;
    parts.push(`【输入】${field.key}：${value}`);
  }

  if (!parts.length && errors.length === 0) errors.push('先把创角内容填完再定案');
  return { ok: errors.length === 0, errors, answers, parts, context, text: parts.join('\n') };
}

/**
 * 迟到响应守卫（本项目选「已提交标记 + 轮次号」）：
 * 玩家一提交创角，epoch +1；此后任何在提交前开跑的回合都算迟到，
 * onDone 直接丢弃，不覆盖玩家已经完成的选择。
 */
export class CreationCommitGuard {
  private epoch = 0;
  private committedAt: number | null = null;

  get current(): number { return this.epoch; }
  get committed(): boolean { return this.committedAt !== null; }

  /** 提交创角时调用；返回新 epoch。 */
  commit(now = Date.now()): number {
    this.epoch += 1;
    this.committedAt = now;
    return this.epoch;
  }

  /** 这个回合是不是在创角提交之前开跑的（是=迟到，必须丢弃）。 */
  isStale(turnEpoch: number): boolean {
    return this.committedAt !== null && turnEpoch !== this.epoch;
  }

  /** 重开/读档时清空（每个存档一份运行时状态；已提交事实在存档 phase/messages 里）。 */
  reset(): void {
    this.epoch = 0;
    this.committedAt = null;
  }
}
