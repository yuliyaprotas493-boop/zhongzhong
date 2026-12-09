import { isLifeStage } from './chapters';
import type { GameState, HistorySummary } from '../types';

/**
 * 历史摘要（v1.3.19 立；v1.3.23 按绽令改成四项，取代 v1.3.20 只记选择原话的口径）：
 * 每轮人生戏完成时提一行摘要，以主持消息下标为键存在 GameState.historySummaries 里。
 * 摘要记四样，缺一不可：玩家决定原句、已答应的承诺、未兑现的钩子、关键实体变化。
 * 决定取本地已保存的玩家输入原话（不调模型、不花 token）；承诺/钩子/变化取模型每轮末写的
 * [摘要] 块（`[摘要] 决定 :: … | 承诺 :: … | 钩子 :: … | 变化 :: …`，没有写「无」）。
 * 旧轮、旧档没有 [摘要] 块时，只记选择原话（v1 记录照常有效），不编造其余三项。
 * 下次请求里，一轮已有 4 个更新的完整人生轮时，用它的摘要代替原文；
 * 摘要和它覆盖的原文在同一请求内二选一，原文窗口（24 条）本身不动。
 * 旧档没有摘要字段：从安装后的首个成功人生轮开始积累，已有轮次走原文回退。
 */

export const HISTORY_SUMMARY_VERSION = 2 as const;
export const HISTORY_SUMMARY_MAX_LINE = 200;
export const HISTORY_SUMMARY_MAX_BLOCK = 1600;
export const HISTORY_SUMMARY_KEEP_VERBATIM = 4;
export const HISTORY_SUMMARY_HEADING = '# 较早轮次摘要（结果以已确认记录为准）';

/** FNV-1a 32 位：同一输入总产生同一指纹；只用于核对摘要与原文是否对得上。 */
export function summaryFingerprint(playerInput: string, assistantContent: string): string {
  const text = JSON.stringify([playerInput, assistantContent]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** 一轮的玩家输入：用户消息存的是 buildUserContext 的 JSON，取其中「玩家输入」。 */
export function playerInputOf(message: GameState['messages'][number]): string | null {
  if (message.role !== 'user') return null;
  try {
    const parsed = JSON.parse(message.content) as { 玩家输入?: unknown; 当前阶段?: unknown };
    if (typeof parsed?.玩家输入 !== 'string') return null;
    const input = parsed.玩家输入.replace(/\s+/gu, ' ').trim();
    return input ? input : null;
  } catch { return null; }
}

function lifeStageOf(message: GameState['messages'][number]): boolean {
  if (message.role !== 'user') return false;
  try { return isLifeStage((JSON.parse(message.content) as { 当前阶段?: unknown })?.当前阶段); }
  catch { return false; }
}

/** 是否为一轮完整人生戏：主持消息紧跟一条人生阶段的玩家消息，且主持正文非空。 */
export function isLifeRoundPair(st: GameState, assistantIndex: number): boolean {
  const assistant = st.messages[assistantIndex];
  const input = st.messages[assistantIndex - 1];
  if (!assistant || assistant.role !== 'assistant' || !assistant.content.trim()) return false;
  if (!input || input.role !== 'user') return false;
  return lifeStageOf(input);
}

/**
 * 一轮 = 一条用户消息 + 紧跟的一条非空主持消息。轮次号从 1 开始按消息顺序数，
 * 创角与人生都算（156 号按需还原的地址；与 isLifeRoundPair 同一对子口径，只是不滤阶段）。
 * 主持消息为空或前一条不是用户消息时不成轮。
 */
export interface RoundPair { round: number; userIndex: number; assistantIndex: number; }

/** 全部轮次（按轮次号升序）。 */
export function roundPairs(st: GameState): RoundPair[] {
  const pairs: RoundPair[] = [];
  for (let i = 1; i < st.messages.length; i++) {
    const assistant = st.messages[i];
    const input = st.messages[i - 1];
    if (!assistant || assistant.role !== 'assistant' || !assistant.content.trim()) continue;
    if (!input || input.role !== 'user') continue;
    pairs.push({ round: pairs.length + 1, userIndex: i - 1, assistantIndex: i });
  }
  return pairs;
}

/** 按轮次号取一轮；没有返回 null。 */
export function roundPairByNumber(st: GameState, round: number): RoundPair | null {
  if (!Number.isSafeInteger(round) || round < 1) return null;
  return roundPairs(st).find(p => p.round === round) ?? null;
}

/** 某条主持消息是第几轮；不成轮返回 null。 */
export function roundNumberOfAssistant(st: GameState, assistantIndex: number): number | null {
  return roundPairs(st).find(p => p.assistantIndex === assistantIndex)?.round ?? null;
}

/** 本轮之后还有几轮完整人生戏。 */
export function newerLifeRounds(st: GameState, assistantIndex: number): number {
  let count = 0;
  for (let i = assistantIndex + 1; i < st.messages.length; i++) {
    if (isLifeRoundPair(st, i)) count++;
  }
  return count;
}

/** 单项超 200 字按 JS 字符串长度截断加 …，切口不拆散 emoji 等字符。 */
function foldChoice(input: string): string {
  if (input.length <= HISTORY_SUMMARY_MAX_LINE) return input;
  // 按 JS 字符串长度截到 200 字以内；切口落在高代理项就退一位，不拆散 emoji 等字符
  let cut = input.slice(0, HISTORY_SUMMARY_MAX_LINE - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut + '…';
}

/**
 * 从主持正文解析 [摘要] 块：`[摘要] 决定 :: … | 承诺 :: … | 钩子 :: … | 变化 :: …`。
 * 决定以本地玩家输入为准，不取模型写的这一项；其余三项取模型写的，空或「无」记为缺失。
 * 模型常混用全角｜与半角 | 分隔，两种都认；没有 [摘要] 块返回空对象。
 */
export function parseSummaryBlock(assistantContent: string): { promise?: string; hook?: string; change?: string } {
  const out: { promise?: string; hook?: string; change?: string } = {};
  const keys: Record<string, 'promise' | 'hook' | 'change'> = { '承诺': 'promise', '钩子': 'hook', '变化': 'change' };
  for (const line of assistantContent.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('[摘要]')) continue;
    for (const seg of s.slice(4).split(/[|｜]/)) {
      const i = seg.indexOf('::');
      if (i < 0) continue;
      const key = seg.slice(0, i).trim();
      const field = keys[key];
      if (!field) continue;
      const value = seg.slice(i + 2).replace(/\s+/gu, ' ').trim();
      if (!value || value === '无') continue;
      out[field] = foldChoice(value);
    }
    return out;
  }
  return out;
}

/** 为一轮人生戏提摘要；不是人生轮、没玩家输入、主持正文为空时返回 null（该轮不覆盖，走原文）。 */
export function summarizeRound(st: GameState, assistantIndex: number): HistorySummary | null {
  if (!isLifeRoundPair(st, assistantIndex)) return null;
  const input = playerInputOf(st.messages[assistantIndex - 1]);
  const assistantContent = st.messages[assistantIndex].content;
  if (!input || !assistantContent.trim()) return null;
  const extras = parseSummaryBlock(assistantContent);
  return {
    v: HISTORY_SUMMARY_VERSION,
    assistantIndex,
    line: foldChoice(input),
    fingerprint: summaryFingerprint(input, assistantContent),
    ...extras,
  };
}

/** 幂等写入：同一输入总产生同一条；已有相同指纹的记录时不动。返回写后是否存在有效记录。 */
export function writeHistorySummary(st: GameState, assistantIndex: number): boolean {
  const record = summarizeRound(st, assistantIndex);
  if (!record) return false;
  const existing = st.historySummaries?.[assistantIndex];
  if (existing && existing.fingerprint === record.fingerprint && existing.line === record.line) return true;
  if (!st.historySummaries || typeof st.historySummaries !== 'object' || Array.isArray(st.historySummaries)) {
    st.historySummaries = {};
  }
  st.historySummaries[assistantIndex] = record;
  return true;
}

/** 核对一条摘要是否还跟原文对得上：版本（v1 只记选择、v2 记四项都认）、下标、指纹、行文全对才算有效；有一项不对就作废（走原文回退）。 */
export function validSummary(st: GameState, assistantIndex: number, record: unknown): record is HistorySummary {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const r = record as HistorySummary;
  if ((r.v !== 1 && r.v !== 2) || r.assistantIndex !== assistantIndex) return false;
  if (typeof r.line !== 'string' || !r.line) return false;
  const rebuilt = summarizeRound(st, assistantIndex);
  if (!rebuilt) return false;
  return rebuilt.line === r.line && rebuilt.fingerprint === r.fingerprint
    && rebuilt.promise === r.promise && rebuilt.hook === r.hook && rebuilt.change === r.change;
}

/** 本轮可否用摘要代替原文：是人生轮、已有 4 个更新的完整人生轮、记录有效、且不在时间线边界之前。 */
export function summaryCovers(st: GameState, assistantIndex: number): boolean {
  const boundary = st.timeline?.boundary ?? 0;
  if (assistantIndex <= boundary) return false;
  if (!isLifeRoundPair(st, assistantIndex)) return false;
  if (newerLifeRounds(st, assistantIndex) < HISTORY_SUMMARY_KEEP_VERBATIM) return false;
  return validSummary(st, assistantIndex, st.historySummaries?.[assistantIndex]);
}

/** 本轮可用摘要覆盖的主持消息下标（新到旧）。 */
export function coveredAssistantIndices(st: GameState): number[] {
  const covered: number[] = [];
  for (let i = st.messages.length - 1; i >= 1; i--) {
    if (summaryCovers(st, i)) covered.push(i);
  }
  return covered;
}

/**
 * 请求里注入的摘要行：新到旧排，超预算时 addTier 先取新的、舍旧的。
 * 只记选择的旧记录（v1）仍是一行原话；四项记录（v2）按决定/承诺/钩子/变化分行，缺失项不写。
 * 每轮首行带「第N轮·」前缀（156 号按需还原的地址，模型照这个号调 read_history 点名）。
 */
export function historySummaryLines(st: GameState): string[] {
  const lines: string[] = [];
  const roundOf = new Map(roundPairs(st).map(p => [p.assistantIndex, p.round]));
  for (const index of coveredAssistantIndices(st)) {
    const record = (st.historySummaries as Record<number, HistorySummary>)[index];
    const n = roundOf.get(index);
    const prefix = n !== undefined ? `第${n}轮·` : '';
    if (record.promise || record.hook || record.change) {
      lines.push(`${prefix}决定：${record.line}`);
      if (record.promise) lines.push(`承诺：${record.promise}`);
      if (record.hook) lines.push(`钩子：${record.hook}`);
      if (record.change) lines.push(`变化：${record.change}`);
    } else {
      lines.push(prefix + record.line);
    }
  }
  return lines;
}
