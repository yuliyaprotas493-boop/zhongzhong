// 内核第二步第四批：分项计量。
// 口径沿用游戏现有字数档（requestBudget.ts 的 measureText：ASCII 按 4 字符/token、
// 非 ASCII 按 1 字符/token；PROMPT_BUDGETS 的字符预算）。
// 不借 DeepSeek estimate.ts 的固定 4 chars/token 当中文叙事硬预算——只借它
// “文本、工具名、参数、结构开销分别计量”的分法：工具调用与回执本来就在消息
// 数组里，分项计数只归属一次；各分项之和与实际请求大小之差记为结构开销。
import { measureText, type ContextSize } from '../requestBudget';

export interface MeterBreakdown {
  /** 各系统段（按命名段名；实际注入大小，即 budgetRequest 的 sections 去掉下面五项后的部分）。 */
  sections: Record<string, ContextSize>;
  /** 旧历史（budgetRequest 的 sections.history）。 */
  history: ContextSize;
  /** 当前玩家输入（budgetRequest 的 sections.authorization）。 */
  currentInput: ContextSize;
  /** 工具调用（budgetRequest 的 sections.toolCalls）。 */
  toolCalls: ContextSize;
  /** 工具回执（budgetRequest 的 sections.toolReplies）。 */
  toolReplies: ContextSize;
  /** 工具 schema（base.tools 的大小；无工具模式为零）。 */
  toolSchemas: ContextSize;
  /** 结构开销：total 减去以上各分项后的余量（请求元数据与 JSON 结构）。 */
  envelope: ContextSize;
  /** 实际请求总大小。 */
  total: ContextSize;
  /** 未裁剪的总量（全部段落 + 全部历史 + 全部工具往返；压缩触发口径）。 */
  unfittedTotal: ContextSize;
  /** 接口返回的 prompt_tokens（流式收到 usage 后由 recordPromptTokens 填入）。 */
  promptTokens?: number;
}

const ZERO: ContextSize = { chars: 0, bytes: 0, imageBytes: 0, estimatedTokens: 0 };
const NON_SYSTEM_KEYS = new Set(['requestMetadata', 'authorization', 'history', 'toolCalls', 'toolReplies']);

function add(a: ContextSize, b: ContextSize): ContextSize {
  return { chars: a.chars + b.chars, bytes: a.bytes + b.bytes, imageBytes: a.imageBytes + b.imageBytes, estimatedTokens: a.estimatedTokens + b.estimatedTokens };
}
function sub(a: ContextSize, b: ContextSize): ContextSize {
  return { chars: a.chars - b.chars, bytes: a.bytes - b.bytes, imageBytes: a.imageBytes - b.imageBytes, estimatedTokens: a.estimatedTokens - b.estimatedTokens };
}

/** 由 assembleContext 的结果算分项计量。各分项之和 + envelope 恒等于 total。 */
export function measureRequest(input: {
  sectionSizes: Record<string, ContextSize>;
  total: ContextSize;
  unfittedTotal: ContextSize;
  tools?: unknown[];
}): MeterBreakdown {
  const { sectionSizes, total, unfittedTotal } = input;
  const sections: Record<string, ContextSize> = {};
  for (const [key, size] of Object.entries(sectionSizes)) {
    if (NON_SYSTEM_KEYS.has(key)) continue;
    sections[key] = size;
  }
  const history = sectionSizes.history ?? ZERO;
  const currentInput = sectionSizes.authorization ?? ZERO;
  const toolCalls = sectionSizes.toolCalls ?? ZERO;
  const toolReplies = sectionSizes.toolReplies ?? ZERO;
  const toolSchemas = input.tools ? measureText(input.tools) : ZERO;
  let accounted = ZERO;
  for (const size of Object.values(sections)) accounted = add(accounted, size);
  accounted = add(accounted, history);
  accounted = add(accounted, currentInput);
  accounted = add(accounted, toolCalls);
  accounted = add(accounted, toolReplies);
  accounted = add(accounted, toolSchemas);
  const envelope = sub(total, accounted);
  return { sections, history, currentInput, toolCalls, toolReplies, toolSchemas, envelope, total, unfittedTotal };
}

/** Replace one already measured system section; all non-system contributions
 * are identical by construction. This is a meter update, not a budget authority. */
export function replaceMeasuredSystemSection(previous: MeterBreakdown, key: string, size: ContextSize, total: ContextSize, unfittedTotal: ContextSize): MeterBreakdown | undefined {
  const old = previous.sections[key];
  if (!old) return undefined;
  const { promptTokens: _oldUsage, ...base } = previous;
  const envelope = add(previous.envelope, sub(sub(total, previous.total), sub(size, old)));
  return { ...base, sections: { ...previous.sections, [key]: size }, envelope, total, unfittedTotal };
}

/** 接口流式返回 usage 后，把 prompt_tokens 单列进计量。 */
export function recordPromptTokens(breakdown: MeterBreakdown, usage?: { prompt_tokens?: number }): void {
  if (typeof usage?.prompt_tokens === 'number') breakdown.promptTokens = usage.prompt_tokens;
}
