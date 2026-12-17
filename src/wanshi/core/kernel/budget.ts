// Agent 内核 Stage 1：单圈预算（核心层，纯逻辑，不碰浏览器 API）
// 管两件事：单圈工具调用数、连续无进展熔断。
// v1.3.64：照 Codex run_turn 的标准，去掉了单圈墙钟超时——模型一轮跑到交出正文为止，
// 不再因为“想太久”被掐断；兜底只剩引擎层的 120 秒静默表与 6 分钟总表。
// 推理片段（reasoning_content）只记用量，不算产出判定。
// 所有方法接收单调时钟毫秒值（performance.now），单测可直接传模拟时间。

import type { StepOutcome } from './loop';
import { canonicalizeToolArgs } from './repeatToolReminder';

export type BudgetReason = 'no-progress' | 'tool-limit' | 'cumulative';
export type StepResultKind = 'delivered' | 'progress' | 'no-progress' | 'downgrade' | 'failed';
export type Decision = { action: 'continue' } | { action: 'stop'; reason: BudgetReason };

export type UsageDelta =
  | { kind: 'reasoning'; chars: number }
  | { kind: 'prose'; chars: number }
  | { kind: 'tool-call' }
  | { kind: 'tool-result'; name: string; args: string; result: string; staticEvidenceScope?: string };

export interface BudgetConfig {
  /** 连续多少圈无进展就熔断。默认 3。 */
  maxNoProgressSteps?: number;
}

export const DEFAULT_BUDGET_CONFIG: Required<BudgetConfig> = {
  maxNoProgressSteps: 3,
};

/**
 * v1.3.104：单圈思考字数上限。绽 2026-12-05 定判断口径：单轮思考 6000 字以上
 * 算异常（第 9 轮 12005、第 10 轮 6254 都是异常；正常轮约 2000–2500 字，
 * 第 8 轮 2435）；6000 就是这条线，不是正常值的倍数。
 * v1.3.118：上限 6000→10000。2026-12-05 23:12 武侠新局（张飞、硬弓）第 1 章正文轮：
 * 模型思考 6014 字撞上限中断，0 工具、没出正文。但那轮思考不是卡住空转，是实打实的
 * 干活——阎家抬棺的开场、主债拆分（谁欠谁、因何欠、谁能作证、何时还、还不上怎样）、
 * 章末钩子（三日之限 + 空棺），都想明白了才开始起草正文，还没写完就被 6000 掐断。
 * 「6000 以上异常」那条口径说的是卡住空转的思考（绕圈子、0 工具、半天没正文），
 * 不是这种有产出的思考。首章正文轮要从零把世界立起来（人物、债、钩子全得现编），
 * 本来就比后边的轮次想得多。10000 仍能拦住真正跑偏的空转（第 9 轮 12005 照样拦）。
 * 注意：不能放进 AttemptBudget.observe——tests/kernelBudget.test.ts 钉住
 * 「单圈没有思考超时——只收 reasoning 很久也不停」（observe reasoning 5000×4=20000 字
 * 仍 continue），所以上限放在 engine.ts 的 onReasoningDelta 里执行，这里只导出常量。
 */
export const MAX_REASONING_CHARS_PER_STEP = 10000;

/**
 * v1.3.104：圈尾结果回退判定（纯函数）。根子是熔断排查结论：0 工具、无正文的圈
 * 在熔断眼里透明——endStep 的 'no-progress' 只有工具批能产出，流重试与抛错不计数，
 * 选项修复还清零，思考时长/字数根本不进判定。
 * 规则：'delivered' / 'progress' 原样过；outcome 是 'protocol-downgrade' 排除
 * （接口问题不算模型空想）；其余只要本圈 0 工具且没写出正文行就记 'no-progress'。
 * 正文行以 lastAt 是否置位为准（hasProseLine），不用 stepProseChars——[思] 块文本
 * 也会进 onTextDelta 被记成 stepProseChars，只有 lastAt 能证明写出了正文行。
 */
export function resolveStepResult(input: {
  result: StepResultKind;
  outcome: StepOutcome | 'thrown';
  toolCalls: number;
  hasProseLine: boolean;
}): StepResultKind {
  const { result, outcome, toolCalls, hasProseLine } = input;
  if (result === 'delivered' || result === 'progress') return result;
  if (outcome === 'protocol-downgrade') return result;
  if (toolCalls === 0 && !hasProseLine) return 'no-progress';
  return result;
}

export const BUDGET_REASON_TEXT: Record<BudgetReason, string> = {
  'no-progress': '连续多圈没有推进',
  // P2-1：'tool-limit' 与 'cumulative' 没有运行时生产者（reserveTools 只记数、不设上限；
  // CumulativeBudgetGate 用自己的 isStopped/checkStart），但文案被测试钉住
  //（kernelCumulativeBudget.test.ts 断言 cumulative 文案，showThinking13111.test.ts
  // 断言 engine.ts 里有 tool-limit 报错句），删了会破测试，故保留枚举与文案，只删死配置。
  'tool-limit': '本圈工具调用过多',
  'cumulative': '累计用量超预算',
};

/** 预算触发的停表：引擎收到后先记原因、再走现有停止收尾。 */
export class BudgetStopError extends Error {
  readonly reason: BudgetReason;
  constructor(reason: BudgetReason) {
    super('kernel-budget-stop:' + reason);
    this.name = 'BudgetStopError';
    this.reason = reason;
  }
}

const CONTINUE: Decision = { action: 'continue' };

// Keep exact references, not a 32-bit hash: distinct receipts can collide and
// erroneously exhaust the existing adjacent-repeat budget. No new stop policy.
interface ToolCallRecord { name: string; args: string; result: string; staticEvidenceScope?: string; }

/** Only diagnostic. The host marks immutable book receipts after execution.
 * A repeated receipt is not proof of no cognitive progress or a cache hit. */
export interface StaticReadRepeatObservation {
  consecutiveBatches: number;
  calls: number;
  receiptChars: number;
}
const STATIC_READ_TOOLS = new Set(['read_story', 'read_plot', 'read_components', 'read_world_logic']);
export function isStaticBookRead(name: string): boolean { return STATIC_READ_TOOLS.has(name); }
const STATIC_READ_MAX_CHARS = 65_536;
const STATIC_READ_MAX_RECORDS = 32;
function staticEvidenceKey(call: ToolCallRecord): string | null {
  if (!call.staticEvidenceScope || !isStaticBookRead(call.name) || call.args.length > 2048 || call.result.length > 16384) return null;
  try {
    const args: unknown = JSON.parse(call.args);
    if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
    // JSON.parse accepts overflowing numeric literals. Do not collapse them to null.
    const valid = (v: unknown): boolean => typeof v === 'number' ? Number.isFinite(v)
      : v !== null && typeof v === 'object' ? Object.values(v).every(valid) : true;
    if (!valid(args)) return null;
    return JSON.stringify([call.name, canonicalizeToolArgs(args), call.result]);
  } catch { return null; }
}

export class AttemptBudget {
  private readonly cfg: Required<BudgetConfig>;
  private stepIndex = -1;
  private stepProduced = false;
  private noProgressStreak = 0;
  private currentTools: ToolCallRecord[] = [];
  private previousTools: ToolCallRecord[] = [];
  private toolCallsTotal = 0;
  private stepReasoningChars = 0;
  private stepProseChars = 0;
  private stepRequestedTools = 0;
  private staticReadSeen = new Set<string>();
  private staticReadChars = 0;
  private staticReadScope: string | undefined;
  private staticReadStreak = 0;
  private lastStaticReadObservation: StaticReadRepeatObservation | undefined;

  /** Numeric metadata only; receipt bodies and arguments never enter this log. */
  get staticReadObservation(): StaticReadRepeatObservation | undefined { return this.lastStaticReadObservation; }

  private resetStaticReads(): void {
    this.staticReadSeen.clear(); this.staticReadChars = 0;
    this.staticReadScope = undefined; this.staticReadStreak = 0;
    this.lastStaticReadObservation = undefined;
  }

  private observeStaticReadBatch(result: StepResultKind): void {
    this.lastStaticReadObservation = undefined;
    const calls = this.currentTools;
    const scope = calls[0]?.staticEvidenceScope;
    if (result !== 'progress' || this.stepProseChars !== 0 || !scope || !calls.length
        || this.stepRequestedTools !== calls.length || calls.length > STATIC_READ_MAX_RECORDS
        || calls.some(c => c.staticEvidenceScope !== scope)) {
      this.resetStaticReads(); return;
    }
    if (scope !== this.staticReadScope) this.resetStaticReads();
    this.staticReadScope = scope;
    const keys = calls.map(staticEvidenceKey);
    if (keys.some(k => k === null)) { this.resetStaticReads(); return; }
    const completeKeys = keys as string[];
    const newKeys = [...new Set(completeKeys.filter(k => !this.staticReadSeen.has(k)))];
    const newChars = newKeys.reduce((n, k) => n + k.length, 0);
    if (this.staticReadSeen.size + newKeys.length > STATIC_READ_MAX_RECORDS || this.staticReadChars + newChars > STATIC_READ_MAX_CHARS) {
      this.resetStaticReads(); return;
    }
    this.staticReadStreak = newKeys.length === 0 ? this.staticReadStreak + 1 : 0;
    for (const key of newKeys) this.staticReadSeen.add(key);
    this.staticReadChars += newChars;
    if (this.staticReadStreak >= 2) this.lastStaticReadObservation = {
      consecutiveBatches: this.staticReadStreak, calls: calls.length,
      receiptChars: calls.reduce((n, c) => n + c.result.length, 0),
    };
  }

  constructor(config: BudgetConfig = {}) {
    this.cfg = { ...DEFAULT_BUDGET_CONFIG, ...config };
  }

  beginStep(step: number, nowMs: number): Decision {
    if (this.noProgressStreak >= this.cfg.maxNoProgressSteps) return { action: 'stop', reason: 'no-progress' };
    if (step !== this.stepIndex + 1) this.resetStaticReads();
    this.lastStaticReadObservation = undefined;
    this.stepRequestedTools = 0;
    this.stepIndex = step;
    this.stepProduced = false;
    this.currentTools = [];
    this.stepReasoningChars = 0;
    this.stepProseChars = 0;
    return CONTINUE;
  }

  observe(delta: UsageDelta, nowMs: number): Decision {
    if (delta.kind === 'reasoning') {
      this.stepReasoningChars += delta.chars;
    } else if (delta.kind === 'prose') {
      this.stepProseChars += delta.chars;
      this.stepProduced = true;
    } else if (delta.kind === 'tool-call') {
      this.stepProduced = true;
    } else {
      this.stepProduced = true;
      this.currentTools.push({ name: delta.name, args: delta.args, result: delta.result, staticEvidenceScope: delta.staticEvidenceScope });
    }
    return CONTINUE;
  }

  // P2-1：工具调用数只记数、不设上限（maxToolCallsPerStep 是死配置，已删；
  // kernelEngine.test.ts 验收 7 与 v1.3.70 钉住：即使配了 10，超过 10 个调用仍执行、无圈数上限）。
  reserveTools(count: number, nowMs: number): Decision {
    this.toolCallsTotal += count;
    this.stepRequestedTools += count;
    return CONTINUE;
  }

  endStep(result: StepResultKind, nowMs: number): Decision {
    this.observeStaticReadBatch(result);
    let kind = result;
    // 同一阶段、同一参数、同一结果的重复查询不算推进：本圈工具全是上一圈的原样重复时降级为无进展。
    if (kind === 'progress' && this.currentTools.length > 0 && this.previousTools.length > 0) {
      const allRepeat = this.currentTools.every(c =>
        this.previousTools.some(p => p.name === c.name && p.args === c.args && p.result === c.result));
      if (allRepeat) kind = 'no-progress';
    }
    if (kind === 'progress' || kind === 'delivered') this.noProgressStreak = 0;
    else if (kind === 'no-progress') this.noProgressStreak += 1;
    // downgrade / failed：系统事件，不是由模型空想，不动计数。
    this.previousTools = this.currentTools;
    this.currentTools = [];
    if (this.noProgressStreak >= this.cfg.maxNoProgressSteps) {
      return { action: 'stop', reason: 'no-progress' };
    }
    return CONTINUE;
  }

  /** 只读快照，供日志与界面用。 */
  get snapshot() {
    return {
      step: this.stepIndex,
      produced: this.stepProduced,
      noProgressStreak: this.noProgressStreak,
      toolCallsTotal: this.toolCallsTotal,
      stepReasoningChars: this.stepReasoningChars,
      stepProseChars: this.stepProseChars,
    };
  }
}

// 批 F（v1.3.62）：累计预算门（Codex RolloutWorkGate + RolloutBudget 的移植）。
// 上限不用轮数，改用累计字符预算门：一个 isStopped 布尔 + recordUsage() 累加，超了就关门并停轮。
// 预算单位按字符计，不按 token/美元；门只拦“累计超支”，不拦正常轮次。
// 提醒是 Codex pending_reminder 的移植：剩余量越过阈值时才给模型发一次提醒，不是每轮都念叨。

/** 累计用量提醒的档位：1 = 剩余不足 50%，2 = 剩余不足 20%。 */
export type CumulativeReminderLevel = 1 | 2;

export interface CumulativeReminder {
  /** 已越过的阈值档数（Codex 的 reminder_index：越过的阈值个数）。 */
  index: number;
  /** 提醒档位。 */
  level: CumulativeReminderLevel;
  usedChars: number;
  remainingChars: number;
  limitChars: number;
  /** 进提示词的一行提醒文本。 */
  text: string;
}

export interface CumulativeBudgetConfig {
  /** 累计上限（字符）。引擎默认按当前档字数上限 × 15（约 15 圈的量）算。 */
  limitChars: number;
  /** 剩余量阈值（占上限的比例），默认 [0.5, 0.2]。 */
  thresholds?: number[];
  /** 响应侧回退加权的权重（Codex RolloutBudgetConfig 的两档权重，默认各 1.0）。 */
  responseWeights?: ResponseUsageWeights;
}

// v1.3.91 响应侧用量记账（Codex rollout_budget.rs:record_usage 的移植）。
// Codex 的口径：服务端 usage 里有 codex_rollout_budget_units 就直接按它记，
// 必须是有限非负数，否则报 UsageAccountingFailed；没有该字段时回退
// output_tokens × sampling_token_weight + non_cached_input × prefill_token_weight
// （non_cached_input = input_tokens − cached_input，钳到 ≥0；两权重默认 1.0）；
// hook 的额外采样费另加一笔；先算好再提交，失败不改已入账的余额
// （坏价格不抹掉已成功的兄弟项贡献）。
// 我们这边：门是字符账，服务端 usage 只有 prompt/completion/total 三个 token 数，
// 没有 budget-units 字段、也没有 cached 字段，所以三档来源——
// ① budgetUnits（服务端不透明预算单位，有就直接用）；
// ② token 回退（completion_tokens × sampling 权重 + 非缓存输入 × prefill 权重 + 缓存输入 × prefill 权重 × 缓存权重，P2-10）；
// ③ 字数回退（无 usage 时 output 字数 × sampling 权重，任务口径）。
// 响应侧与提示词侧进同一本账（Codex 也是一个 posted 总和）；hook 费另计，
// 只进自己的 hookUsed，不进主账、不触发关门。

/** 响应侧用量输入（服务端 usage / 输出字数 / hook 费三路）。 */
export interface ResponseUsageInput {
  /** 服务端返回的不透明预算单位（Codex usage.codex_rollout_budget_units）。 */
  budgetUnits?: number;
  /** 服务端 usage 的 completion_tokens（无 budgetUnits 时回退用）。 */
  outputTokens?: number;
  /** 服务端 usage 的 prompt_tokens。 */
  inputTokens?: number;
  /** 已缓存的输入 token；没有按 0 算。 */
  cachedInputTokens?: number;
  /** 无 usage 字段时回退：输出字数（本轮正文字数 + 思考字数）。 */
  outputChars?: number;
  /** hook 额外采样费（另计，不进主账）。 */
  hookUnits?: number;
}

/** 回退加权的两档权重（Codex 默认 sampling 1.0、prefill 1.0）。
 * P2-10：缓存命中 token 不再按 0 算——主流供应商对缓存命中仍按折扣计费（不是免费），
 * cachedInputTokenWeight 是缓存输入相对非缓存输入的计费比（默认 0.1，即一折，Anthropic/OpenAI/DeepSeek
 * 的缓存读折扣都是这个口径；供应商不同时由调用方按实际折扣传）。 */
export interface ResponseUsageWeights {
  samplingTokenWeight?: number;
  prefillTokenWeight?: number;
  cachedInputTokenWeight?: number;
}

/** 记账失败（非法用量值或溢出）：Codex UsageAccountingFailed 的移植。
 * 抛错时本笔没入账，已入账的余额纹丝不动。 */
export class UsageAccountingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageAccountingError';
  }
}

export type ResponseUsageSource = 'budget-units' | 'token-fallback' | 'chars-fallback' | 'none';

export interface ResponseUsageResult {
  /** 本笔进主账的响应侧单位。 */
  providerUnits: number;
  /** 本笔进 hook 另账的单位。 */
  hookUnits: number;
  /** 本笔的来源。 */
  source: ResponseUsageSource;
  /** 入账后主账累计。 */
  usedChars: number;
  /** 入账后 hook 另账累计。 */
  hookUsedChars: number;
  /** 入账后门是否已关。 */
  stopped: boolean;
}

function resolveResponseWeight(value: number | undefined, field: string): number {
  const weight = value ?? 1.0;
  if (!Number.isFinite(weight) || weight < 0) {
    throw new UsageAccountingError(`响应侧权重 ${field} 必须是非负有限数。`);
  }
  return weight;
}

/** 提醒文本：一行事实（已用、剩余），不写建议以外的东西；单位是相对单位，不是真实货币（P2-10）。 */
export function cumulativeReminderText(level: CumulativeReminderLevel, usedChars: number, remainingChars: number): string {
  return level === 1
    ? `用量提醒：本轮累计已用 ${usedChars} 字，剩余额度 ${remainingChars} 字（相对单位，非真实货币）。请精简正文与工具调用，优先写出正文。`
    : `用量提醒：本轮累计已用 ${usedChars} 字，剩余额度不足两成（${remainingChars} 字，相对单位，非真实货币）。请尽快收束，优先写出正文。`;
}

export class CumulativeBudgetGate {
  private readonly limitChars: number;
  private readonly thresholds: number[];
  private readonly responseWeights: Required<ResponseUsageWeights>;
  private usedChars = 0;
  private stopped = false;
  private deliveredReminderIndex = 0;
  /** 响应侧累计（主账里响应侧贡献的单位数，只作展示，门只看 usedChars）。 */
  private responseUnits = 0;
  /** hook 费另账累计：只进这里，不进主账、不触发关门。 */
  private hookUsed = 0;

  constructor(config: CumulativeBudgetConfig) {
    if (!Number.isFinite(config.limitChars) || config.limitChars <= 0) {
      throw new Error('累计预算上限必须是正数。');
    }
    this.limitChars = Math.floor(config.limitChars);
    const thresholds = config.thresholds ?? [0.5, 0.2];
    if (thresholds.length < 1 || thresholds.length > 2
      || thresholds.some(t => !Number.isFinite(t) || t <= 0 || t >= 1)) {
      throw new Error('累计预算阈值必须是 1-2 个 (0, 1) 内的比例。');
    }
    this.thresholds = [...thresholds].sort((a, b) => b - a);
    this.responseWeights = {
      samplingTokenWeight: resolveResponseWeight(config.responseWeights?.samplingTokenWeight, 'samplingTokenWeight'),
      prefillTokenWeight: resolveResponseWeight(config.responseWeights?.prefillTokenWeight, 'prefillTokenWeight'),
      // P2-10：缓存权重默认 0.1（缓存读按一折计，不是免费）；未传时 resolveResponseWeight 的 1.0 默认值不适用，先给 0.1。
      cachedInputTokenWeight: resolveResponseWeight(config.responseWeights?.cachedInputTokenWeight ?? 0.1, 'cachedInputTokenWeight'),
    };
  }

  /** 累计一次请求的用量（字符）。超了就关门（一次关死，不自动恢复；Codex 的 OnceLock 形状）。 */
  recordUsage(chars: number): void {
    if (!Number.isFinite(chars) || chars <= 0) return;
    this.usedChars += Math.floor(chars);
    if (this.usedChars > this.limitChars) this.stopped = true;
  }

  /**
   * 累计一次响应的用量（Codex rollout_budget.rs:record_usage 的移植）。
   * 来源按 budgetUnits → token 回退 → 字数回退 → 无的顺序取先到的；
   * hook 费另计。先算好再提交：用量值非法或加总溢出时抛 UsageAccountingError，
   * 本笔没入账，已入账的余额纹丝不动。
   */
  recordResponseUsage(input: ResponseUsageInput, weights?: ResponseUsageWeights): ResponseUsageResult {
    const samplingWeight = weights?.samplingTokenWeight !== undefined
      ? resolveResponseWeight(weights.samplingTokenWeight, 'samplingTokenWeight')
      : this.responseWeights.samplingTokenWeight;
    const prefillWeight = weights?.prefillTokenWeight !== undefined
      ? resolveResponseWeight(weights.prefillTokenWeight, 'prefillTokenWeight')
      : this.responseWeights.prefillTokenWeight;
    const cachedInputWeight = weights?.cachedInputTokenWeight !== undefined
      ? resolveResponseWeight(weights.cachedInputTokenWeight, 'cachedInputTokenWeight')
      : this.responseWeights.cachedInputTokenWeight;
    const hookUnits = input.hookUnits ?? 0;
    if (!Number.isFinite(hookUnits) || hookUnits < 0) {
      throw new UsageAccountingError('hook 采样费必须是非负有限数。');
    }
    let providerUnits: number;
    let source: ResponseUsageSource;
    if (input.budgetUnits !== undefined) {
      if (!Number.isFinite(input.budgetUnits) || input.budgetUnits < 0) {
        throw new UsageAccountingError('服务端预算单位必须是非负有限数。');
      }
      providerUnits = input.budgetUnits;
      source = 'budget-units';
    } else if (input.outputTokens !== undefined) {
      if (!Number.isFinite(input.outputTokens) || input.outputTokens < 0) {
        throw new UsageAccountingError('output_tokens 必须是非负有限数。');
      }
      const inputTokens = input.inputTokens ?? 0;
      const cachedInputTokens = input.cachedInputTokens ?? 0;
      if (!Number.isFinite(inputTokens) || inputTokens < 0
        || !Number.isFinite(cachedInputTokens) || cachedInputTokens < 0) {
        throw new UsageAccountingError('input_tokens 与 cached_input_tokens 必须是非负有限数。');
      }
      const nonCachedInput = Math.max(0, inputTokens - cachedInputTokens);
      // P2-10：缓存命中按折扣计（cached × prefill 权重 × 缓存权重，默认一折），不再按 0 算；
      // 缓存是输入的子集，钳到 inputTokens——上游给的 cached 超过 input 时不按超出的部分多收。
      const cachedInput = Math.min(Math.max(0, cachedInputTokens), inputTokens);
      providerUnits = Math.max(0, input.outputTokens) * samplingWeight + nonCachedInput * prefillWeight + cachedInput * prefillWeight * cachedInputWeight;
      source = 'token-fallback';
    } else if (input.outputChars !== undefined) {
      if (!Number.isFinite(input.outputChars) || input.outputChars < 0) {
        throw new UsageAccountingError('输出字数必须是非负有限数。');
      }
      providerUnits = Math.max(0, input.outputChars) * samplingWeight;
      source = 'chars-fallback';
    } else {
      providerUnits = 0;
      source = 'none';
    }
    if (!Number.isFinite(providerUnits)) {
      throw new UsageAccountingError('响应用量加总溢出，未入账。');
    }
    // 先算好再提交：加总溢出时本笔没入账（Codex checked_add 的口径）。
    const stagedUsed = this.usedChars + providerUnits;
    const stagedHook = this.hookUsed + hookUnits;
    if (!Number.isFinite(stagedUsed) || !Number.isFinite(stagedHook)) {
      throw new UsageAccountingError('响应用量加总溢出，未入账。');
    }
    this.usedChars = stagedUsed;
    this.responseUnits += providerUnits;
    this.hookUsed = stagedHook;
    if (this.usedChars > this.limitChars) this.stopped = true;
    return {
      providerUnits, hookUnits, source,
      usedChars: this.usedChars, hookUsedChars: this.hookUsed, stopped: this.stopped,
    };
  }

  /** 门是否已关（Codex is_stopped）。 */
  get isStopped(): boolean { return this.stopped; }

  /** 新工作能否开始（Codex check_start）。 */
  checkStart(): boolean { return !this.stopped; }

  get used(): number { return this.usedChars; }
  get limit(): number { return this.limitChars; }
  get remainingChars(): number { return Math.max(0, this.limitChars - this.usedChars); }

  /** 待发提醒：越过的阈值档数超过已交付档数时返回，否则 null（Codex pending_reminder 的移植）。 */
  pendingReminder(): CumulativeReminder | null {
    const index = this.thresholds.filter(t => this.remainingChars <= this.limitChars * t).length;
    if (index <= this.deliveredReminderIndex) return null;
    const level = index as CumulativeReminderLevel;
    return {
      index, level,
      usedChars: this.usedChars,
      remainingChars: this.remainingChars,
      limitChars: this.limitChars,
      text: cumulativeReminderText(level, this.usedChars, this.remainingChars),
    };
  }

  /** 提醒已进入请求历史后才标记交付（Codex mark_reminder_delivered 的移植；取消前未插入要重试）。 */
  markReminderDelivered(reminder: CumulativeReminder): void {
    if (reminder.index > this.deliveredReminderIndex) this.deliveredReminderIndex = reminder.index;
  }

  /** 只读快照，供日志与界面用。 */
  get snapshot() {
    return {
      usedChars: this.usedChars,
      remainingChars: this.remainingChars,
      limitChars: this.limitChars,
      stopped: this.stopped,
      deliveredReminderIndex: this.deliveredReminderIndex,
      responseUnits: this.responseUnits,
      hookUsedChars: this.hookUsed,
    };
  }
}

// v1.3.x 窗口剩余量提醒（Codex session/token_budget.rs maybe_record 的移植）。
// 累计门只管“累计花费”；这一门只管“本窗还剩多少”。字符计，与累计门同口径。
// 提醒每窗只给一次；剩余到 0 且本圈不换窗时另给一句收束提示。压缩换窗时复位两个标记。

const WINDOW_REMINDER_TEMPLATE_MAX_BYTES = 2000;
const WINDOW_FALLBACK_PROMPT_MAX_BYTES = 2000;
const encoder = new TextEncoder();

/** Codex 捆绑模板的中文转译：窗口快耗尽、即将重置；正文与历史摘要保留，只清当前窗的消息。 */
export const DEFAULT_WINDOW_REMINDER_TEMPLATE =
  '本窗上下文快用尽了（只剩 {n_remaining} 字），即将自动重置：当前窗里的消息会清掉，正文与历史摘要会留到新窗。请收着写，优先把这一轮正文写完。';

/** 剩余到 0 时的收束提示：收尾、别再展开，优先写出正文。 */
export const DEFAULT_WINDOW_FALLBACK_PROMPT =
  '本窗额度已用尽。请就此收尾，不要再展开新情节，优先把已经起头的正文写完。';

export const DEFAULT_WINDOW_THRESHOLD_CHARS = 6000;

export interface WindowRemainingReminder {
  remainingChars: number;
  limitChars: number;
  usedChars: number;
  /** 模板里的 {n_remaining} 已换成剩余数字。 */
  text: string;
}

export interface WindowRemainingFallback {
  remainingChars: number;
  text: string;
}

export interface WindowRemainingConfig {
  /** 本窗上限（字符）。引擎按当前档字数上限传。 */
  limitChars: number;
  /** 剩余低于等于此值时提醒。默认 6000（对 Codex 测试值 6144 token 的量级，字符计）。 */
  thresholdChars?: number;
  /** 含 {n_remaining} 占位。默认中文转译 Codex 捆绑模板。 */
  reminderTemplate?: string;
  /** 剩 0 时的收束提示。默认一句收尾。 */
  fallbackPrompt?: string;
}

export interface WindowRemainingSnapshot {
  usedChars: number;
  remainingChars: number;
  limitChars: number;
  reminderDelivered: boolean;
  fallbackDelivered: boolean;
}

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Codex TokenBudgetConfig::validate 的口径：阈值正数；模板非空且 ≤2000 字节；fallback ≤2000 字节。 */
export function validateWindowRemainingConfig(config: WindowRemainingConfig): void {
  if (!Number.isFinite(config.limitChars) || config.limitChars <= 0) {
    throw new Error('窗口上限必须是正数。');
  }
  const threshold = config.thresholdChars ?? DEFAULT_WINDOW_THRESHOLD_CHARS;
  if (!Number.isFinite(threshold) || threshold <= 0) {
    throw new Error('窗口剩余提醒阈值必须是正数。');
  }
  const template = config.reminderTemplate ?? DEFAULT_WINDOW_REMINDER_TEMPLATE;
  if (template.trim().length === 0) {
    throw new Error('窗口剩余提醒模板不能为空。');
  }
  if (byteLength(template) > WINDOW_REMINDER_TEMPLATE_MAX_BYTES) {
    throw new Error('窗口剩余提醒模板不能超过 2000 字节。');
  }
  const fallback = config.fallbackPrompt ?? DEFAULT_WINDOW_FALLBACK_PROMPT;
  if (byteLength(fallback) > WINDOW_FALLBACK_PROMPT_MAX_BYTES) {
    throw new Error('窗口收束提示不能超过 2000 字节。');
  }
}

/**
 * v1.3.90 收束提示补缺口：收束提示允不允许发，不看“用量上换不换窗”，看“本圈实际会不会换窗”。
 * 剩 0 意味着已用 ≥ 上限、恒满足换窗条件，旧口径（用量上不换窗）在剩 0 时永远是 false，
 * 收束提示只在门里存在、引擎里走不到。改成：本尝试已压过一次（每尝试最多压一次，
 * 本圈不再压），且没有等着在本圈接上的后台压缩结果（有的话本圈就要换窗），本圈才不会换窗。
 */
export function shouldAllowWindowFallback(compactionAttempted: boolean, hasPendingBackgroundCompaction: boolean): boolean {
  return compactionAttempted && !hasPendingBackgroundCompaction;
}

export class WindowRemainingGate {
  private readonly limitChars: number;
  private readonly thresholdChars: number;
  private readonly reminderTemplate: string;
  private readonly fallbackPrompt: string;
  private reminderDelivered = false;
  private fallbackDelivered = false;
  private lastUsedChars = 0;

  constructor(config: WindowRemainingConfig) {
    validateWindowRemainingConfig(config);
    this.limitChars = Math.floor(config.limitChars);
    this.thresholdChars = Math.floor(config.thresholdChars ?? DEFAULT_WINDOW_THRESHOLD_CHARS);
    this.reminderTemplate = config.reminderTemplate ?? DEFAULT_WINDOW_REMINDER_TEMPLATE;
    this.fallbackPrompt = config.fallbackPrompt ?? DEFAULT_WINDOW_FALLBACK_PROMPT;
  }

  /** 剩余 = 上限 − 已用；已用超过上限时记 0（Codex remaining == 0 才给 fallback）。 */
  remainingChars(usedChars: number): number {
    const used = Number.isFinite(usedChars) ? Math.max(0, Math.floor(usedChars)) : 0;
    return Math.max(0, this.limitChars - used);
  }

  /**
   * 待发提醒：剩余 ≤ 阈值且本窗还没交付过时返回（含等于阈值）。
   * 不在这里抢标记——只有真正进了请求才 mark（照累计门口径，不是 Codex claim 的“一看就占坑”）。
   */
  pendingReminder(usedChars: number): WindowRemainingReminder | null {
    this.lastUsedChars = Number.isFinite(usedChars) ? Math.max(0, Math.floor(usedChars)) : 0;
    if (this.reminderDelivered) return null;
    const remaining = this.remainingChars(this.lastUsedChars);
    if (remaining > this.thresholdChars) return null;
    return {
      remainingChars: remaining,
      limitChars: this.limitChars,
      usedChars: this.lastUsedChars,
      text: this.reminderTemplate.replaceAll('{n_remaining}', String(remaining)),
    };
  }

  /**
   * 待发收束提示：剩余正好为 0、调用方确认本圈实际不会换窗（v1.3.90：本尝试已压过一次，
   * 本圈不再压，且没有待接上的后台压缩结果）、且本窗还没交付过。
   */
  pendingFallback(usedChars: number, allowFallback: boolean): WindowRemainingFallback | null {
    this.lastUsedChars = Number.isFinite(usedChars) ? Math.max(0, Math.floor(usedChars)) : 0;
    if (!allowFallback || this.fallbackDelivered) return null;
    const remaining = this.remainingChars(this.lastUsedChars);
    if (remaining !== 0) return null;
    if (this.fallbackPrompt.trim().length === 0) return null;
    return { remainingChars: remaining, text: this.fallbackPrompt };
  }

  /** 提醒文本已进入本次请求后才标记（没进去下轮再给）。 */
  markReminderDelivered(): void {
    this.reminderDelivered = true;
  }

  /** 收束提示已进入本次请求后才标记。 */
  markFallbackDelivered(): void {
    this.fallbackDelivered = true;
  }

  /** 压缩生效换窗时复位两个标记（Codex advance() 的移植）。 */
  resetWindow(): void {
    this.reminderDelivered = false;
    this.fallbackDelivered = false;
  }

  /** 只读快照，供日志与界面用。 */
  snapshot(usedChars?: number): WindowRemainingSnapshot {
    const used = usedChars === undefined ? this.lastUsedChars
      : (Number.isFinite(usedChars) ? Math.max(0, Math.floor(usedChars)) : 0);
    return {
      usedChars: used,
      remainingChars: this.remainingChars(used),
      limitChars: this.limitChars,
      reminderDelivered: this.reminderDelivered,
      fallbackDelivered: this.fallbackDelivered,
    };
  }
}
