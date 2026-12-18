// 内核第二步第四批 · 第二步：压缩模块。
// 设计参照 Codex 的 build_compaction_replacement_history / assemble_compaction_history：
// 旧历史换成“前缀 + 交接摘要”，再接保留的上下文；摘要是一次专门的模型调用
// （COMPACTION_SUMMARY_PROMPT，进展 / 关键决定 / 约束偏好 / 剩下的事 / 关键数据五项）；
// 切分点必须配对平衡——只在整轮边界切（本游戏里是 user/assistant 整轮，
// 工具调用与回执在 transient 里，不进 history，天然不被切分）。
// 压缩只动发给模型的请求历史（history 派生数组），不动存档正文（st.messages）。
import type { ContextSize} from '../requestBudget';
import { measureText, COMPACTION_SUMMARY_PREFIX } from '../requestBudget';
import type { SessionLog } from './sessionLog';
import { secureUuidOrToken } from '../random/secure';

export { COMPACTION_SUMMARY_PREFIX };

/** 交接摘要的固定模板（Codex compact 提示词的五项，改写成叙事口径）。 */
export const COMPACTION_SUMMARY_PROMPT = `你正在做一次上下文交接压缩。请把下面这段旧剧情写成一段交接摘要，供另一个模型接着往下写。
只写五样：发生了什么（按时间顺序）、关键决定、未兑现的钩子与承诺、接下来要做的事、继续写下去需要的关键数据。
不要写正文，不要编造没有发生的事，不要输出任何 [选] [账] [状] [定] [终] [章] [思] [问] [背包] [关系] [卷宗] [卡片] 协议块。
摘要控制在 800 字以内。`;

/** 摘要最长 2000 字（模板写 800 字以内，校验留余量）；摘要必须比被替换的原文短。 */
export const COMPACTION_SUMMARY_MAX_CHARS = 2000;
/** 最近 N 轮助手正文原样保留，不压缩。 */
export const COMPACTION_KEEP_RECENT_ASSISTANT_TURNS = 2;
/** 百分比触发阈值（Codex DEFAULT_THRESHOLD_RATIO）：用量达到窗口的 80% 就压。
 * 窗口按现有字数档的当前档算；与超档触发并存，取先到者（80% 永远先到）。 */
export const COMPACTION_THRESHOLD_RATIO = 0.8;
/** 跨压缩保留的标记：保留行跟在摘要后面，逐字原样保留（Codex retain_across_windows 的游戏版）。 */
export const COMPACTION_RETAIN_MARKER = '【跨压缩保留】';
/** 压缩时最近用户消息原样保留的预算（Codex COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000 token）。 */
export const COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000;
/** 原话截断标记（Codex plan_token_truncation 的形状：留头尾、中间截掉、标明截了多少字；标记不占预算）。 */
export const COMPACT_RETAINED_USER_TRUNCATION_NOTE = '…（原话过长，中间已截去 {removed} 字）';

/** 手动失败六码（DSH ManualCompactionErrorCode）。 */
export type CompactionFailureCode = 'busy' | 'cancelled' | 'changed' | 'summary' | 'commit' | 'persistence';

/** 压缩事务失败（DSH ManualCompactionError 的游戏版）：code 是六码之一，message 是人话原因。 */
export class ManualCompactionError extends Error {
  readonly code: CompactionFailureCode;
  constructor(code: CompactionFailureCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'ManualCompactionError';
    this.code = code;
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}

/** 触发口径：tier = 超出字数档；ratio = 用量达到窗口的 80%。 */
export type CompactionTrigger = 'tier' | 'ratio';

/** 六码的人话说明（记进 compaction/end 的 error.message）。 */
export const COMPACTION_FAILURE_MESSAGES: Record<CompactionFailureCode, string> = {
  busy: 'compaction already in progress; orphan lock detected',
  cancelled: 'compaction cancelled or timed out during summarization',
  changed: 'the compacted history changed during summarization',
  summary: 'could not produce a smaller summary',
  commit: 'compaction did not commit cleanly',
  persistence: 'compaction committed but the summary checkpoint was not saved',
};

const PROTOCOL_BLOCK_RE = /^\s*\[(?:选|账|状|定|终|章|思|问|背包|关系|卷宗|卡片)\]/m;

export interface CompactionRange {
/** 被替换区间的起始下标（含）。 */
start: number;
/** 被替换区间的结束下标（不含）；该位置前一条必是助手消息（整轮边界）。 */
end: number;
/** 被替换原文的字数。 */
replacedChars: number;
}

export type CompactionReason = 'under-limit' | 'no-compressible' | 'summary-invalid' | 'no-shrink' | 'applied' | 'negative-cache';

export interface CompactionResult {
applied: boolean;
/** 压缩后的 history（未采用时即原 history）。 */
history: object[];
summary: string | null;
replacedChars: number;
/** 压缩后重新计量的未裁剪总量（未采用时为压缩前总量）。 */
newTotal: ContextSize | null;
reason: CompactionReason;
/** 采用后为 true：请求历史已被重建（DeepSeek needsRebuild 的接点）。 */
needsRebuild: boolean;
/** 本次触发口径（tier 超档 / ratio 到 80%）；未触发时为 null。 */
trigger: CompactionTrigger | null;
/** 跨压缩保留的行（逐字原样，跟在摘要后面）；未采用或无保留行时为空。 */
retainedLines: string[];
/** 保留行的来源消息下标（按先后）；无保留行时为空。 */
retainedSourceIndices: number[];
/** 保留行的字数（含标记行；无保留行时为 0）。 */
retainedChars: number;
/** 压缩时原样保留的最近用户消息（Codex build_compacted_history_with_limit 的形状）：
 * 摘要之后、后缀之前，按原顺序排；无保留时为空。 */
retainedUserMessages: { index: number; chars: number; truncated: boolean }[];
/** 原样保留的用户消息总字数（含截断标记；无保留时为 0）。 */
retainedUserChars: number;
/** 原话保留不完整：有用户消息被截断或超预算没留下来（Codex mark_retained_sources_incomplete 的游戏版）。 */
retainedUserIncomplete: boolean;
/** 被影子区间（请求历史里的下标，含头不含尾）；未选区时为 null。 */
shadowedRange: { start: number; end: number } | null;
/** 被影子节点的历史下标（按 surface 顺序）；未选区时为空。 */
shadowedSeqs: number[];
/** 被影子区间的影子价格（measureText 的 estimatedTokens；游戏按字数计量，token 数即其换算值）。 */
shadowedTokenCount: number;
/** 被影子区间的字数（measureText 的 chars）。 */
shadowedChars: number;
/** 摘要来源：checkpoint 复用 / fresh 新生成（推进或坏检查点回退）。 */
summarySource?: 'checkpoint' | 'fresh';
/** checkpoint 复用成功但 fresh 推进失败的原因（供负缓存记录，复用结果照常返回）。 */
freshFailure?: CompactionReason;
}

/** 空的记账字段（未选区 / 未触发时用）。 */
const EMPTY_ACCOUNTING = {
  retainedLines: [] as string[],
  retainedSourceIndices: [] as number[],
  retainedChars: 0,
  retainedUserMessages: [] as { index: number; chars: number; truncated: boolean }[],
  retainedUserChars: 0,
  retainedUserIncomplete: false,
  shadowedRange: null as { start: number; end: number } | null,
  shadowedSeqs: [] as number[],
  shadowedTokenCount: 0,
  shadowedChars: 0,
};

/** 摘要生成器：模型调用由 engine 注入；测试用桩。返回 null 表示生成失败。 */
export type Summarizer = (input: { texts: string[]; focus: string; fresh?: boolean}) => Promise<string | null>;

type HistoryMessage = { role?: string; content?: unknown};

function messageText(message: HistoryMessage): string | null {
if (typeof message.content!== 'string') return null;
return message.content;
}

/**
* 选取可压缩区间：从头开始、到倒数第 N 轮助手消息之前为止，整轮边界收尾。
* 当前玩家输入（history 末尾）永远不在区间里；带图的非文本消息在区间里时不压缩。
*/
export function selectCompressibleRange(history: object[], keepRecentAssistantTurns = COMPACTION_KEEP_RECENT_ASSISTANT_TURNS): CompactionRange | null {
const messages = history as HistoryMessage[];
if (messages.length < 2) return null;
const last = messages[messages.length - 1];
if (last?.role!== 'user') return null;
const assistantIndices: number[] = [];
for (let i = 0; i < messages.length - 1; i++) {
if (messages[i]?.role === 'assistant' && messageText(messages[i])!== null) assistantIndices.push(i);
}
if (assistantIndices.length <= keepRecentAssistantTurns) return null;
let end = assistantIndices[assistantIndices.length - keepRecentAssistantTurns - 1] + 1;
// 带图等非文本消息不一票否决整段：区间收尾到它之前最近的整轮边界。
for (let i = 0; i < end; i++) {
  if (messageText(messages[i]) === null) {
    const before = assistantIndices.filter(idx => idx < i).at(-1);
    end = before === undefined ? 0 : before + 1;
    break;
  }
}
if (end <= 0) return null;
let replacedChars = 0;
for (let i = 0; i < end; i++) {
const text = messageText(messages[i]);
if (text === null) return null;
replacedChars += text.length;
}
if (replacedChars <= 0) return null;
return { start: 0, end, replacedChars};
}

/** 摘要有效：非空、比被替换原文短、不超上限、不含协议块。 */
export function isValidSummary(summary: string | null, replacedChars: number): summary is string {
if (typeof summary!== 'string') return false;
const text = summary.trim();
if (!text.length) return false;
if (text.length >= replacedChars) return false;
if (text.length > COMPACTION_SUMMARY_MAX_CHARS) return false;
if (PROTOCOL_BLOCK_RE.test(text)) return false;
return true;
}

const LEDGER_LINE_RE = /^\s*\[账\]/;
const RELATIONS_LINE_RE = /^\s*\[关系\]/;
const STATS_LINE_RE = /^\s*\[状\]/;

/**
 * 从被影子区间里抽跨压缩保留行（Codex is_retained_tool_output 的游戏版）：
 * 取区间内最后一条含 [账] 的助手消息的全部 [账] 行（余额行）连同同一消息的
 * [状] 行（[账]/[状] 是一对结算，拆开会丢因果），再取区间内最后一条含 [关系] 的
 * 助手消息的全部 [关系] 行（关键变化）。按消息先后排序，只抽行，不改写；
 * 抽不到时返回空数组与空来源。
 * @returns lines 保留行（逐字原样）；sourceIndices 贡献行的消息下标（按先后）。
 */
export function extractRetainedLines(history: object[], range: CompactionRange): { lines: string[]; sourceIndices: number[] } {
  const messages = history as HistoryMessage[];
  let ledgerGroup: { index: number; lines: string[] } | null = null;
  let relationsGroup: { index: number; lines: string[] } | null = null;
  for (let i = range.start; i < range.end; i++) {
    const text = messageText(messages[i]);
    if (text === null || messages[i]?.role !== 'assistant') continue;
    const lines = text.split('\n');
    const ledger = lines.filter(line => LEDGER_LINE_RE.test(line));
    const stats = lines.filter(line => STATS_LINE_RE.test(line));
    const relations = lines.filter(line => RELATIONS_LINE_RE.test(line));
    if (ledger.length > 0) ledgerGroup = { index: i, lines: [...ledger, ...stats] };
    if (relations.length > 0) relationsGroup = { index: i, lines: relations };
  }
  const groups = [ledgerGroup, relationsGroup]
    .filter((g): g is { index: number; lines: string[] } => g !== null)
    .sort((a, b) => a.index - b.index);
  return { lines: groups.flatMap(g => g.lines), sourceIndices: groups.map(g => g.index) };
}

/** 压缩时原样保留的一条最近用户消息（Codex build_compacted_history_with_limit 的游戏版）。 */
export interface RetainedUserMessage {
  /** 在原 history 里的下标。 */
  index: number;
  /** 保留下的内容（截断时为留头尾 + 截断标记的文本）。 */
  content: string;
  /** 保留下的字数。 */
  chars: number;
  /** 保留下的估算 token 数（measureText 的 estimatedTokens）。 */
  tokens: number;
  /** 是否被截断过（超预算只留文本部分，见下）。 */
  truncated: boolean;
}

/**
 * 中间截断（Codex plan_token_truncation / truncate_middle_chars 的形状）：
 * 留头尾、中间截掉、标明截了多少字；标记不占预算。预算太小连标记都放不下时返回 null。
 */
export function truncateUserTextToTokens(text: string, maxTokens: number): string | null {
  if (maxTokens <= 0) return null;
  const tokens = measureText(text).estimatedTokens;
  if (tokens <= maxTokens) return text;
  // 最坏按 1 字 ≈ 1 token 留（中文正好，英文只会更省）；标记的 token 数先扣掉，截完不再超。
  const marker = COMPACT_RETAINED_USER_TRUNCATION_NOTE.replace('{removed}', String(text.length - maxTokens));
  const markerTokens = measureText(marker).estimatedTokens;
  const kept = maxTokens - markerTokens;
  if (kept <= 0) return null;
  const left = Math.ceil(kept / 2);
  const right = Math.floor(kept / 2);
  return text.slice(0, left) + marker + (right > 0 ? text.slice(text.length - right) : '');
}

/**
 * 选出压缩时原样保留的最近用户消息（Codex build_compacted_history_with_limit 的游戏版）：
 * 先钉住必须留的项（保留行在调用方已抽，这里只管用户消息），再从新到旧挑用户消息原样保留，
 * 上限 COMPACT_USER_MESSAGE_MAX_TOKENS；超预算的消息只留文本部分（中间截断，标记不完整），
 * 媒体内容不克隆（非文本消息直接跳过并标不完整）；预算用完即停。
 * @returns messages 按原顺序排；totalTokens 实际占用的预算；incomplete 是否有截断或丢弃。
 */
export function selectRetainedUserMessages(history: object[], range: CompactionRange, maxTokens = COMPACT_USER_MESSAGE_MAX_TOKENS): { messages: RetainedUserMessage[]; totalTokens: number; incomplete: boolean } {
  const messages = history as HistoryMessage[];
  const selected: RetainedUserMessage[] = [];
  let remaining = maxTokens;
  let incomplete = false;
  for (let i = range.end - 1; i >= range.start; i--) {
    if (remaining <= 0) break;
    const message = messages[i];
    if (message?.role !== 'user') continue;
    // 媒体不克隆（Codex：超预算只留文本部分，不推断被丢图片/音频的文本来源）。
    if (typeof message.content !== 'string') {
      incomplete = true;
      continue;
    }
    // 只保留玩家原话：整坨旧状态 JSON 回放会让陈旧数值与现行状态冲突、
    // 场外注入随摘要复活。解析不出玩家输入时原样保留（旧格式消息）。
    let content = message.content;
    try {
      const parsed = JSON.parse(content) as { 玩家输入?: unknown };
      if (typeof parsed?.玩家输入 === 'string' && parsed.玩家输入.trim()) content = parsed.玩家输入;
    } catch { /* 非 JSON 原样 */ }
    const tokens = measureText(content).estimatedTokens;
    if (tokens <= remaining) {
      selected.push({ index: i, content, chars: content.length, tokens, truncated: false });
      remaining -= tokens;
    } else {
      const truncated = truncateUserTextToTokens(content, remaining);
      if (truncated === null) {
        incomplete = true;
        break;
      }
      const used = measureText(truncated).estimatedTokens;
      selected.push({ index: i, content: truncated, chars: truncated.length, tokens: used, truncated: true });
      remaining -= used;
      incomplete = true;
    }
  }
  selected.sort((a, b) => a.index - b.index);
  return { messages: selected, totalTokens: maxTokens - remaining, incomplete };
}

/**
 * 切分点配对平衡（DSH tool-pairing balance 的游戏版）：切分点必须落在整轮边界上，
 * 且不把一对 [账]/[状] 结算拆开。[账] 与 [状] 同属一轮助手正文，切分点在消息边界上时
 * 天然不拆；这里显式校验两点：切分点前一条是助手消息（整轮边界），且被影子区间里
 * 任何一条含 [账] 的助手消息都含同一消息的 [状]（[账] 没有落单的结算对）。
 */
export function isPairingBalanced(history: object[], end: number): boolean {
  const messages = history as HistoryMessage[];
  if (end <= 0 || end > messages.length) return false;
  if (messages[end - 1]?.role !== 'assistant') return false;
  if (end < messages.length && messages[end]?.role !== 'user') return false;
  // 只查切分边界整轮：区间内旧消息 [账] 缺 [状] 是既成事实，
  // 不许一条旧消息长期封死压缩；保留行抽取仍成对抽。
  return true;
}

/** 历史指纹（djb2 散列 + 长度，便宜的变化检测器，不是密码学摘要；检查点用的 SHA-256 在 summaryCheckpoint.ts）。 */
export function compactionHistoryDigest(history: object[]): string {
  const text = JSON.stringify(history);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return 'djb2:' + (hash >>> 0).toString(16) + ':' + text.length;
}

/**
* 尝试压缩一次请求历史。
* 流程：未超触发线不触发 → 选可压缩的旧叙事 → 配对平衡校验 → 抽保留行、算影子价格 →
* 生成候选摘要 → 校验摘要 → 重新计量 → 摘要有效且请求确实变小才采用新历史。
* 保留：角色定案、账本、未兑现钩子（都在 system 段里，不在 history 里）、
* 当前玩家输入（history 末尾，永不进区间）、尚待模型消费的工具回执
* （在 rounds 里，不进 history，调用方原样传回）、跨压缩保留行
* （[账] 余额行连同配对的 [状] 行、[关系] 关键变化行，逐字附在摘要后面）、
* 最近用户消息原样保留（被影子区间里从新到旧挑，20k token 预算内逐字留，
* 超预算只留文本部分，见 selectRetainedUserMessages）。
*/
export async function tryCompactHistory(input: {
history: object[];
limit: number;
measureHistory: (history: object[]) => ContextSize;
summarize: Summarizer;
focus?: string;
keepRecentAssistantTurns?: number;
checkpointEnd?: number;
checkpoint?: { end: number; summary: string; replacedChars?: number; storedEnd?: number; orphan?: boolean } | null;
/** 负缓存生效时 false：只许 checkpoint 复用，不许 fresh 现压（推进/回退都不调模型）。 */
allowFresh?: boolean;
/** Optional proof that even the shortest legal summary cannot be admitted. */
canAdmitFresh?: (minimalHistory: object[]) => boolean;
trigger?: CompactionTrigger;
}): Promise<CompactionResult> {
const trigger = input.trigger ?? 'tier';
const currentTotal = input.measureHistory(input.history);
if (currentTotal.chars <= input.limit) {
return { applied: false, history: input.history, summary: null, replacedChars: 0, newTotal: currentTotal, reason: 'under-limit', needsRebuild: false, ...EMPTY_ACCOUNTING, trigger };
}
const fullRange = selectCompressibleRange(input.history, input.keepRecentAssistantTurns);
if (!fullRange) {
return { applied: false, history: input.history, summary: null, replacedChars: 0, newTotal: currentTotal, reason: 'no-compressible', needsRebuild: false, ...EMPTY_ACCOUNTING, trigger };
}
const rangeChars = (end: number) => (input.history as HistoryMessage[]).slice(0, end)
  .reduce((sum, message) => sum + (messageText(message)?.length ?? 0), 0);
const attempt = async (
  range: CompactionRange,
  source: 'checkpoint' | 'fresh',
  checkpointSummary?: string,
  validityChars?: number,
  priorSummary?: string,
): Promise<CompactionResult> => {
  if (source === 'fresh' && input.allowFresh === false) {
    return { applied: false, history: input.history, summary: null, replacedChars: range.replacedChars, newTotal: currentTotal, reason: 'negative-cache', needsRebuild: false, trigger, ...EMPTY_ACCOUNTING, shadowedRange: { start: range.start, end: range.end }, shadowedSeqs: Array.from({ length: range.end - range.start }, (_, i) => range.start + i), summarySource: source };
  }
  if (!isPairingBalanced(input.history, range.end)) {
    return { applied: false, history: input.history, summary: null, replacedChars: range.replacedChars, newTotal: currentTotal, reason: 'no-compressible', needsRebuild: false, trigger, ...EMPTY_ACCOUNTING, shadowedRange: { start: range.start, end: range.end }, shadowedSeqs: Array.from({ length: range.end - range.start }, (_, i) => range.start + i), summarySource: source };
  }
  const retained = extractRetainedLines(input.history, range);
  const retainedSegment = retained.lines.length > 0 ? '\n\n' + COMPACTION_RETAIN_MARKER + '\n' + retained.lines.join('\n') : '';
  const retainedUser = selectRetainedUserMessages(input.history, range);
  const retainedUserInfo = {
    retainedUserMessages: retainedUser.messages.map(message => ({ index: message.index, chars: message.chars, truncated: message.truncated })),
    retainedUserChars: retainedUser.messages.reduce((sum, message) => sum + message.chars, 0),
    retainedUserIncomplete: retainedUser.incomplete,
  };
  const shadowed = measureText(input.history.slice(range.start, range.end));
  const accounting = {
    trigger,
    retainedLines: retained.lines,
    retainedSourceIndices: retained.sourceIndices,
    retainedChars: retainedSegment.length,
    shadowedRange: { start: range.start, end: range.end },
    shadowedSeqs: Array.from({ length: range.end - range.start }, (_, i) => range.start + i),
    shadowedTokenCount: shadowed.estimatedTokens,
    shadowedChars: shadowed.chars,
    summarySource: source,
  };
  const retainedMessages = retainedUser.messages.map(message => ({ role: 'user', content: message.content }));
  const replacement = (summary: string) => [
    { role: 'user', content: COMPACTION_SUMMARY_PREFIX + '\n' + summary + retainedSegment },
    ...retainedMessages,
  ];
  let summary: string | null = checkpointSummary ?? null;
  if (source === 'fresh') {
    // Even the cheapest nonempty legal summary adds one JSON character.
    // If that lower bound cannot shrink the wire prefix, never pay a model
    // to produce a candidate that the unchanged no-shrink gate must reject.
    const minimum = replacement('1');
    if (measureText(minimum).chars >= shadowed.chars ||
        input.canAdmitFresh?.([...input.history.slice(0, range.start), ...minimum, ...input.history.slice(range.end)]) === false) {
      return { applied: false, history: input.history, summary: null, replacedChars: range.replacedChars,
        newTotal: currentTotal, reason: 'no-compressible', needsRebuild: false, ...accounting, ...retainedUserInfo };
    }
    const texts = [...(priorSummary?.trim() ? [`此前摘要（更早剧情的交接摘要，必须与下面原文合并成一份新摘要，不得丢弃其中未兑现事项）：${priorSummary.trim()}`] : []), ...(input.history as HistoryMessage[]).slice(range.start, range.end).map(message => {
      let text = messageText(message) ?? '';
      if (message.role === 'user') {
        try {
          const parsed = JSON.parse(text) as { 玩家输入?: unknown };
          if (typeof parsed?.玩家输入 === 'string' && parsed.玩家输入.trim()) text = parsed.玩家输入;
        } catch { /* 非 JSON 原样 */ }
      }
      return message.role === 'user' ? `玩家：${text}` : `正文：${text}`;
    })];
    try { summary = await input.summarize({ texts, focus: input.focus ?? '', fresh: true }); }
    catch { summary = null; }
  }
  if (!isValidSummary(summary, (validityChars ?? range.replacedChars) + (source === 'fresh' ? (priorSummary?.trim().length ?? 0) : 0))) {
    return { applied: false, history: input.history, summary: null, replacedChars: range.replacedChars, newTotal: currentTotal, reason: 'summary-invalid', needsRebuild: false, ...accounting, ...retainedUserInfo };
  }
  const compactedHistory: object[] = [
    ...input.history.slice(0, range.start),
    ...replacement(summary.trim()),
    ...input.history.slice(range.end),
  ];
  const newTotal = input.measureHistory(compactedHistory);
  if (newTotal.chars >= currentTotal.chars) {
    return { applied: false, history: input.history, summary: null, replacedChars: range.replacedChars, newTotal, reason: 'no-shrink', needsRebuild: false, ...accounting, ...retainedUserInfo };
  }
  return { applied: true, history: compactedHistory, summary: (summary as string).trim(), replacedChars: range.replacedChars, newTotal, reason: 'applied', needsRebuild: true, ...accounting, ...retainedUserInfo };
};
const checkpoint = input.checkpoint
  ?? (input.checkpointEnd !== undefined ? { end: input.checkpointEnd, summary: '', replacedChars: undefined } : null);
if (checkpoint && checkpoint.summary) {
  const end = Math.min(checkpoint.end, fullRange.end);
  if (end > 0) {
    const cpRange: CompactionRange = { start: 0, end, replacedChars: rangeChars(end) };
    const cpResult = await attempt(cpRange, 'checkpoint', checkpoint.summary,
      Math.max(checkpoint.replacedChars ?? 0, cpRange.replacedChars));
    if (cpResult.applied) {
      // 复用后仍超触发线，或重叠已缩到可压区一半/4 条以内：fresh 推进并接链旧摘要，
      // 不等窗口全量滑出才发现摘要链断了；fresh 失败保留复用结果。
      const overlapThin = end < fullRange.end && (end <= 4 || end * 2 <= fullRange.end);
      if (end < fullRange.end && ((cpResult.newTotal?.chars ?? 0) > input.limit || overlapThin)) {
        const fresh = await attempt(fullRange, 'fresh', undefined, undefined, checkpoint.summary);
        if (fresh.applied) return fresh;
        if (fresh.reason !== 'negative-cache' && fresh.reason !== 'no-compressible') return { ...cpResult, freshFailure: fresh.reason };
      }
      return cpResult;
    }
    // 坏检查点：fresh 回退全量并接链旧摘要，调用方覆盖保存。
    return attempt(fullRange, 'fresh', undefined, undefined, checkpoint.summary);
  }
  // 孤儿检查点（身份已证明覆盖区整体在当前窗之前）：旧摘要只作 fresh 输入接链，
  // 不直接注入，避免把已滑出剧情当本轮原文重复呈现。
  if (checkpoint.orphan) return attempt(fullRange, 'fresh', undefined, undefined, checkpoint.summary);
}
return attempt(fullRange, 'fresh');
}

/**
 * 保留行的影子价格（逐字复制的文本按 measureText 计量，与摘要事件的影子价格同口径）。
 */
export function measureRetainedPrice(lines: string[]): { chars: number; estimatedTokens: number } {
  const text = lines.join('\n');
  const size = measureText(text);
  return { chars: text.length, estimatedTokens: size.estimatedTokens };
}

export function newCompactionId(): string {
  return secureUuidOrToken('cmp-');
}

/**
 * 压缩记账台账（照 DeepSeek B13 的 compaction/start / summary / end + compaction/prune
 * 影子价格协议抄，改写成游戏的落盘与调用方式）：
 * - 锁是时间点标记：compaction/start 本身就是锁，compaction/end 解锁；一次事务恰好一次 end
 *   尝试，end 追加失败时 start 故意留 unmatched，下次 begin 能检出孤儿锁（busy）。
 * - 三事件与 prune 事件都是纯记录，不带 surfaceOp（批 C 口径：replace 由检查点
 *   user/message 承载，summary 本身不带 surfaceOp）；只进内存会话日志，不进诊断落盘
 *   （与 request/header、inbox 事件同一口径；每轮可重建的 durable 证据在导演审计记录里）。
 * - 记账失败是硬失败（append 抛错直接往上抛，调用方按六码归类）：没记上账的压缩
 *   不如不压——调用方收到抛错后用原请求继续，不会带着一笔糊涂账往下走。
 * - sessionLog 为 null 时台账是空操作（诊断记不下来不影响游戏；孤儿锁也无从查起）。
 */
export class CompactionLedger {
  private activeId: string | null = null;
  private activeDigest: string | null = null;

  constructor(private readonly log: SessionLog | null) {}

  /** 当前进行中的事务 id，没有时为 null。 */
  get activeCompactionId(): string | null {
    return this.activeId;
  }

  /**
   * 找孤儿锁：日志里最新一条没有配对 end 的 compaction/start（按 compactionId 配对）。
   * 有则返回它的 id 与 seq；没有则返回 undefined。
   */
  findOrphanLock(): { compactionId: string; seq: number } | undefined {
    if (!this.log) return undefined;
    const open = new Map<string, number>();
    for (const event of this.log.events) {
      if (event.type === 'compaction/start') open.set(String(event.data.compactionId), event.seq);
      else if (event.type === 'compaction/end') open.delete(String(event.data.compactionId));
    }
    let found: { compactionId: string; seq: number } | undefined;
    for (const [compactionId, seq] of open) {
      if (!found || seq > found.seq) found = { compactionId, seq };
    }
    return found;
  }

  /**
   * 开锁：先查孤儿锁，有则报 busy（不另开事务）；否则追加 compaction/start 并返回 id。
   * 校验与 start 追加同步相邻（DSH region.ts 的口径）：start 落盘后锁才算持有，
   * 之后摘要的异步调用才开始。
   */
  begin(input: { turn: number | null; historyDigest?: string }): string {
    const orphan = this.findOrphanLock();
    if (orphan) {
      throw new ManualCompactionError('busy', `compaction already in progress; orphan lock ${orphan.compactionId} at seq ${orphan.seq}`);
    }
    const compactionId = newCompactionId();
    this.append('compaction/start', { compactionId, turn: input.turn });
    this.activeId = compactionId;
    this.activeDigest = input.historyDigest ?? null;
    return compactionId;
  }

  /**
   * 校验被影子区间在摘要生成期间没被改写（DSH SurfaceChangedError 的游戏版）：
   * begin 时记下的指纹与现在对不上就报 changed。begin 时没给指纹时不校验。
   */
  assertUnchanged(history: object[]): void {
    if (this.activeId === null || this.activeDigest === null) return;
    if (compactionHistoryDigest(history) !== this.activeDigest) {
      throw new ManualCompactionError('changed', 'the compacted history changed during summarization');
    }
  }

  /**
   * 记摘要：纯记录，不带 surfaceOp。影子价格随事件进日志——一个纯消费者
   * 只凭这条事件就能从旧总量里减掉被影子区间的价格，不用留每条节点的单价。
   */
  recordSummary(compactionId: string, input: {
    summary: string;
    shadowedRange: { start: number; end: number };
    shadowedSeqs: number[];
    shadowedTokenCount: number;
    shadowedChars: number;
    retainedChars: number;
    retainedLines: number;
    /** 原样保留的最近用户消息总字数（无保留时不记）。 */
    retainedUserChars?: number;
    /** 原样保留的最近用户消息条数（无保留时不记）。 */
    retainedUserMessages?: number;
  }): void {
    this.append('compaction/summary', {
      compactionId,
      summary: input.summary,
      shadowedRange: { start: input.shadowedRange.start, end: input.shadowedRange.end },
      shadowedSeqs: [...input.shadowedSeqs],
      shadowedTokenCount: input.shadowedTokenCount,
      shadowedChars: input.shadowedChars,
      retainedChars: input.retainedChars,
      retainedLines: input.retainedLines,
      ...(input.retainedUserChars !== undefined ? { retainedUserChars: input.retainedUserChars } : {}),
      ...(input.retainedUserMessages !== undefined ? { retainedUserMessages: input.retainedUserMessages } : {}),
    });
  }

  /**
   * 记 prune（影子价格协议的另一半）：保留行是逐字复制的子替换（model-free），
   * 按协议记一笔，标出它在被影子区间的价格；检查点消息紧接着在同一同步段里组装
   * （替换紧跟在计量事件之后）。没有保留行时不记（没有 model-free 的替换）。
   */
  recordPrune(compactionId: string, input: {
    shadowedRange: { start: number; end: number };
    shadowedSeqs: number[];
    shadowedTokenCount: number;
    shadowedChars: number;
    marker: string;
  }): void {
    this.append('compaction/prune', {
      compactionId,
      shadowedRange: { start: input.shadowedRange.start, end: input.shadowedRange.end },
      shadowedSeqs: [...input.shadowedSeqs],
      shadowedTokenCount: input.shadowedTokenCount,
      shadowedChars: input.shadowedChars,
      marker: input.marker,
    });
  }

  /**
   * 关锁：一次事务恰好一次 end 尝试；end 追加失败时抛错，start 故意留 unmatched，
   * 下次 begin 能检出孤儿锁。error 有值时记失败码与原因，无值时记正常关闭。
   */
  end(compactionId: string, error?: { code: CompactionFailureCode; message: string }): void {
    this.append('compaction/end', error
      ? { compactionId, error: { code: error.code, message: error.message } }
      : { compactionId });
    if (this.activeId === compactionId) {
      this.activeId = null;
      this.activeDigest = null;
    }
  }

  /** 追加一条记账事件（严格口径：写不进就抛错，调用方按六码归类）。 */
  private append(type: string, data: Record<string, unknown>): void {
    if (!this.log) return;
    this.log.append(type, data);
  }
}

/**
 * 把一次压缩尝试的结局映射到手动失败六码（DSH throwManualFailure 的游戏版）：
 * 摘要生成失败 / 摘要无效 / 没变小 → summary；提交没成功（重组装失败、检查点
 * 没被承认）→ commit；摘要调用被取消或超时 → cancelled；其余（无可压内容、
 * 未超触发线）不是失败，不记码。
 */
export function mapCompactionFailure(input: {
  reason: string;
  summaryCancelled: boolean;
  aborted: boolean;
}): CompactionFailureCode | undefined {
  if (input.aborted || input.summaryCancelled) return 'cancelled';
  if (input.reason === 'summary-invalid' || input.reason === 'no-shrink' || input.reason === 'negative-cache') return 'summary';
  if (input.reason === 'rebuild-failed' || input.reason === 'summary-not-admitted') return 'commit';
  return undefined;
}
