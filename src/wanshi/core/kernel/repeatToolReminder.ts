// 重复调用提醒（v1.3.93，第 6 项）
// ── 来源与口径 ──
// DeepSeek Harness `packages/guard/repeat-tool-reminder`（MIT，index.ts）的同步移植。
// 同一工具同参数连续调，阈值 [3, 5, 8] 逐级升级提醒：首次阈值给一句温和提醒，
// 之后阈值给详细提醒（工具名、连续次数、规范参数串）。只提醒不否决——提醒是
// post-execute 段挂在结果后面的附加上下文，模型自己决定停不停；熔断（连续 3 圈
// 无进展）与它并存，不冲突、不替代。
// 链 key 比的是完整规范参数串（深层键排序后 stringify，键顺序不同算同一次调用）；
// 提醒里引用的参数预览最多 500 字（超了截断并标明省略字数，检测本身永远比完整串）。
// include / exclude 是工具名上的 `*` 通配（DSH 同款）：不在 include 里的不计，
// 在 exclude 里的既不计也不重置链（对链透明）；默认全量跟踪。
// 否决过的调用也计（DSH 口径：模型 hammer 一个被否决的调用，正是最值得提醒的循环）。
// 用户插话重置链（DSH agent/pre-step 口径）：引擎每轮尝试开始时调 reset()。
// 阈值校验 fail-loud：空表、非整数、< 2、重复值都在构造时抛错，不静默兜底。

/** 默认阈值（DSH Config.thresholds 的默认值）。 */
export const REPEAT_TOOL_REMINDER_THRESHOLDS: readonly number[] = [3, 5, 8];

/** 详细提醒里引用的参数预览上限（DSH argumentsPreviewChars 默认值）。 */
export const REPEAT_TOOL_REMINDER_PREVIEW_CHARS = 500;

export interface RepeatToolReminderConfig {
  readonly thresholds?: readonly number[];
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly argumentsPreviewChars?: number;
}

/** 温和提醒（DSH GENTLE_REMINDER 的中文转译，挂在 thresholds[0] 上）。 */
export const REPEAT_TOOL_GENTLE_REMINDER =
  '你正在用完全相同的参数重复调用同一工具。请先仔细分析上一次的结果再决定：'
  + '若任务未完成，换一种做法或换一组参数，不要重复调用。';

/** 详细提醒（DSH detailedReminder 的中文转译，挂在之后的阈值上）。 */
export function repeatToolDetailedReminder(toolName: string, count: number, canonicalArgumentsPreview: string): string {
  return '检测到重复工具调用：\n'
    + `- 工具：${toolName}\n`
    + `- 连续次数：${count}\n`
    + `- 参数：${canonicalArgumentsPreview}\n`
    + '重复调用没有推进。请不要再用完全相同的参数调用此工具，先看最新结果，'
    + '换一个做法、换一组参数，或在证据足够时收尾。';
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // Treat __proto__ as data, not a setter; do not conflate distinct arguments.
    const sorted: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortJsonValue(record[key]);
    }
    return sorted;
  }
  return value;
}

/** 规范参数串：深层键排序后 stringify（DSH canonicalize）。 */
export function canonicalizeToolArgs(args: unknown): string {
  try {
    return JSON.stringify(sortJsonValue(args)) ?? 'null';
  } catch {
    return String(args);
  }
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  return new RegExp(`^${escaped.replaceAll('*', '.*')}$`);
}

/** 阈值校验（DSH validateThresholds）：空表、非整数、< 2、重复值都抛错；返回升序排好的副本。 */
export function validateRepeatThresholds(values: readonly number[]): number[] {
  if (values.length === 0) {
    throw new Error('repeat-tool-reminder: `thresholds` must not be empty');
  }
  for (const value of values) {
    if (!Number.isInteger(value) || value < 2) {
      throw new Error(`repeat-tool-reminder: invalid threshold ${value} — every threshold must be an integer >= 2`);
    }
  }
  if (new Set(values).size !== values.length) {
    throw new Error('repeat-tool-reminder: `thresholds` must not contain duplicates');
  }
  return [...values].sort((a, b) => a - b);
}

function previewArguments(canonical: string, cap: number): string {
  if (canonical.length <= cap) return canonical;
  return `${canonical.slice(0, cap)}… (+${canonical.length - cap} more chars)`;
}

export class RepeatToolReminder {
  private readonly thresholds: number[];
  private readonly thresholdSet: Set<number>;
  private readonly includePatterns: RegExp[];
  private readonly excludePatterns: RegExp[];
  private readonly argumentsPreviewChars: number;
  private chain: { key: string; count: number } | null = null;

  constructor(config: RepeatToolReminderConfig = {}) {
    this.thresholds = validateRepeatThresholds(config.thresholds ?? REPEAT_TOOL_REMINDER_THRESHOLDS);
    this.thresholdSet = new Set(this.thresholds);
    this.includePatterns = (config.include ?? []).map(wildcardToRegExp);
    this.excludePatterns = (config.exclude ?? []).map(wildcardToRegExp);
    const previewChars = config.argumentsPreviewChars ?? REPEAT_TOOL_REMINDER_PREVIEW_CHARS;
    if (!Number.isInteger(previewChars) || previewChars < 1) {
      throw new Error(`repeat-tool-reminder: invalid argumentsPreviewChars ${previewChars} — must be an integer >= 1`);
    }
    this.argumentsPreviewChars = previewChars;
  }

  /** 当前链的连续次数（只读，供测试与日志；未跟踪的调用不推进链）。 */
  get count(): number {
    return this.chain?.count ?? 0;
  }

  /** 是否跟踪这个工具（include 为空即全量；exclude 里的对链透明）。 */
  tracked(toolName: string): boolean {
    if (this.includePatterns.length > 0 && !this.includePatterns.some(pattern => pattern.test(toolName))) return false;
    return !this.excludePatterns.some(pattern => pattern.test(toolName));
  }

  /**
   * 观察一次模型直接调用，推进链并在命中阈值时返回提醒文本，否则返回 null。
   * 只提醒不否决：返回值只是挂在结果后面的附加上下文，从不拦调用。
   * 不同工具、不同参数都把链重置为 1；只有同一工具同参数才累计。
   */
  observe(toolName: string, args: unknown): string | null {
    if (!this.tracked(toolName)) return null;
    const canonical = canonicalizeToolArgs(args);
    const key = JSON.stringify([toolName, canonical]);
    const count = this.chain !== null && this.chain.key === key ? this.chain.count + 1 : 1;
    this.chain = { key, count };
    if (!this.thresholdSet.has(count)) return null;
    return count === this.thresholds[0]
      ? REPEAT_TOOL_GENTLE_REMINDER
      : repeatToolDetailedReminder(toolName, count, previewArguments(canonical, this.argumentsPreviewChars));
  }

  /** 用户插话 / 新一轮尝试开始：跨插话的重复不算循环，链清掉。 */
  reset(): void {
    this.chain = null;
  }
}
