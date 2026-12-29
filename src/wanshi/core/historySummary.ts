import { decisionText, memoryText } from './storyDetails';
import { modelHistoryText } from './kernel/proseFraming';
import { omittedNote } from './mind/omittedNote';
import { isRoundPair, isStoryMessage } from './turnKind';
import { backfillMessageIdentity, isRoundStamp } from './messageIdentity';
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
export const HISTORY_SUMMARY_HEADING = '# 较早轮次摘要（结果以已确认记录为准；细节用 read_history 按「第N轮」查原文）';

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

/* —— 第 37 模块 Q1：增量消息索引 ——
 * 契约（生产路径实测，非推测）：
 * - st.messages 只增不改：用户/主持消息都是一次性 push 完整内容，流式过程不原地改消息；
 *   全仓无 messages.pop / splice / length=，无对消息 .content 的赋值；唯一整数组替换是
 *   迁移清理（migration/scan.ts 换整个数组 → 索引键是数组本身，自动失效）。
 * - 索引以 messages 数组为键（WeakMap），确认前缀 [0, scanned) 已固化进计数与配对；
 *   每次使用前按对象引用核对前缀（O(n) 指针比对，不做 JSON.parse）；元素被替换或数组
 *   缩短 → 丢弃索引全量重建（全量扫描即后备，见下方 *FullScan）。
 * - 尾部最后一条消息永远现场算、不进确认前缀：它是本轮刚 push 的消息，下一条消息
 *   到达后才固化；这也兜住“流式中途调用”这类未来情形（内容变长即现场重算）。
 * - 重建摘要缓存（rebuilt）自带护栏：消息对象引用 + 内容长度 + 首尾 24 字；原地改写
 *   （测试里 messages[3] = assistantMsg(...) 这类元素替换）必被引用比对抓住，现场重算。
 * 代价说明：每调用仍有一次 O(n) 指针核对（万条约零点零几毫秒），但不再有 O(n) 次
 * JSON.parse 与字符串切分；新增消息的解析成本为 O(新增)。覆盖判定循环本身仍逐下标
 * 走一遍（O(n) 整数/指针比较），每下标的判定已是 O(1)。
 */

interface RebuiltSummaryEntry {
  userMsg: GameState['messages'][number];
  asstMsg: GameState['messages'][number];
  userLen: number;
  userHead: string;
  userTail: string;
  asstLen: number;
  asstHead: string;
  asstTail: string;
  record: HistorySummary | null;
}

interface MessageIndex {
  /** 确认前缀的消息对象引用（按下标），核对用。 */
  refs: Array<GameState['messages'][number] | undefined>;
  /** 确认前缀长度：[0, scanned) 已固化；scanned ≤ messages.length - 1（尾部不固化）。 */
  scanned: number;
  lifeRounds: number;
  pairs: RoundPair[];
  /** 人生轮的主持消息下标（升序）。 */
  lifeAssistantIndices: number[];
  /** 用户消息下标 → 是否人生阶段（仅确认前缀内）。 */
  lifeStageByUserIndex: Map<number, boolean>;
  /** 主持消息下标 → 重建摘要（自带引用+内容护栏，与前缀扫描无关，重置时保留）。 */
  rebuilt: Map<number, RebuiltSummaryEntry>;
}

const messageIndices = new WeakMap<GameState['messages'], MessageIndex>();

function freshMessageIndex(): MessageIndex {
  return {
    refs: [], scanned: 0, lifeRounds: 0, pairs: [],
    lifeAssistantIndices: [], lifeStageByUserIndex: new Map(), rebuilt: new Map(),
  };
}

/** 丢弃前缀固化结果（计数/配对/阶段表），全量重建；重建摘要缓存自带护栏，保留。 */
function resetMessageIndex(index: MessageIndex): void {
  index.refs = [];
  index.scanned = 0;
  index.lifeRounds = 0;
  index.pairs = [];
  index.lifeAssistantIndices = [];
  index.lifeStageByUserIndex.clear();
}

/** 稳定轮号：盖章且严格递增则用盖章（删消息留空号），否则按序补 lastRound+1。 */
function stableRoundOf(pairs: RoundPair[], user: GameState['messages'][number], assistant: GameState['messages'][number]): number {
  const last = pairs.length ? pairs[pairs.length - 1]!.round : 0;
  const stamped = isRoundStamp(assistant.round) ? assistant.round
    : isRoundStamp(user.round) ? user.round : undefined;
  return stamped !== undefined && stamped > last ? stamped : last + 1;
}

/** 取回并推进消息索引：核对前缀（元素替换/数组缩短即全量重建），只扫描新增消息。 */
function ensureMessageIndex(st: GameState): MessageIndex {
  const messages = st.messages;
  let index = messageIndices.get(messages);
  if (!index) {
    index = freshMessageIndex();
    messageIndices.set(messages, index);
  }
  if (messages.length - 1 < index.scanned) {
    resetMessageIndex(index);
  } else {
    for (let i = 0; i < index.scanned; i++) {
      if (messages[i] !== index.refs[i]) { resetMessageIndex(index); break; }
    }
  }
  const target = messages.length - 1;
  for (let i = index.scanned; i < target; i++) {
    const m = messages[i]!;
    index.refs[i] = m;
    if (m.role === 'user') {
      index.lifeStageByUserIndex.set(i, lifeStageOf(m));
    } else if (m.role === 'assistant') {
      const input = messages[i - 1];
      if (input && isRoundPair(input, m)) {
        index.pairs.push({ round: stableRoundOf(index.pairs, input, m), userIndex: i - 1, assistantIndex: i });
        if (index.lifeStageByUserIndex.get(i - 1)) {
          index.lifeRounds++;
          index.lifeAssistantIndices.push(i);
        }
      }
    }
  }
  index.scanned = Math.max(index.scanned, target);
  return index;
}

/** 尾部最后一条消息是否与前一条组成一轮（现场算，不进缓存）。 */
function tailPair(st: GameState, index: MessageIndex): RoundPair | null {
  const messages = st.messages;
  const L = messages.length;
  if (L < 2) return null;
  const assistant = messages[L - 1]!;
  const input = messages[L - 2]!;
  if (!isRoundPair(input, assistant)) return null;
  return { round: stableRoundOf(index.pairs, input, assistant), userIndex: L - 2, assistantIndex: L - 1 };
}

/** 尾部最后一条消息是否是一轮完整人生戏（现场算，不进缓存）。 */
function tailIsLifeRound(st: GameState, index: MessageIndex): boolean {
  const messages = st.messages;
  const L = messages.length;
  if (L < 2) return false;
  const assistant = messages[L - 1]!;
  const input = messages[L - 2]!;
  if (!isRoundPair(input, assistant)) return false;
  return index.lifeStageByUserIndex.get(L - 2) === true;
}

/* —— 全量扫描（后备与验证基准）——
 * 下方 *FullScan 是改动前的原始实现，一字未动：增量版与之一一对照，
 * 见 tests/module37-q1-incremental.test.ts；前缀核对失败时增量版丢弃索引、
 * 用同一套全量逻辑重建（ensureMessageIndex 内的 reset 即后备路径）。
 */

/** 是否为一轮完整人生戏：主持消息紧跟一条人生阶段的玩家消息，且主持正文非空。 */
export function isLifeRoundPairFullScan(st: GameState, assistantIndex: number): boolean {
  const assistant = st.messages[assistantIndex];
  const input = st.messages[assistantIndex - 1];
  if (!isRoundPair(input, assistant)) return false;
  return lifeStageOf(input!);
}

/**
 * 一轮 = 一条用户消息 + 紧跟的一条非空主持消息。轮次号从 1 开始按消息顺序数，
 * 创角与人生都算（156 号按需还原的地址；与 isLifeRoundPair 同一对子口径，只是不滤阶段）。
 * 主持消息为空或前一条不是用户消息时不成轮。
 */
export interface RoundPair { round: number; userIndex: number; assistantIndex: number; }

/** 全部轮次（按轮次号升序）。 */
export function roundPairsFullScan(st: GameState): RoundPair[] {
  const pairs: RoundPair[] = [];
  for (let i = 1; i < st.messages.length; i++) {
    const assistant = st.messages[i];
    const input = st.messages[i - 1];
    if (!isRoundPair(input, assistant)) continue;
    pairs.push({ round: stableRoundOf(pairs, input!, assistant!), userIndex: i - 1, assistantIndex: i });
  }
  return pairs;
}

/** 本轮之后还有几轮完整人生戏。 */
export function newerLifeRoundsFullScan(st: GameState, assistantIndex: number): number {
  let count = 0;
  for (let i = assistantIndex + 1; i < st.messages.length; i++) {
    if (isLifeRoundPairFullScan(st, i)) count++;
  }
  return count;
}

/** 是否为一轮完整人生戏（索引已就绪版；供同模块内复用，不重复核对前缀）。 */
function isLifeRoundPairAt(index: MessageIndex, st: GameState, assistantIndex: number): boolean {
  const messages = st.messages;
  if (assistantIndex < 0 || assistantIndex >= messages.length) return false;
  // 尾部现场算；确认前缀内查人生轮下标表（二分）。
  if (assistantIndex === messages.length - 1) return isLifeRoundPairFullScan(st, assistantIndex);
  const arr = index.lifeAssistantIndices;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! < assistantIndex) lo = mid + 1;
    else hi = mid;
  }
  return lo < arr.length && arr[lo] === assistantIndex;
}

/** 是否为一轮完整人生戏：主持消息紧跟一条人生阶段的玩家消息，且主持正文非空。（增量版） */
export function isLifeRoundPair(st: GameState, assistantIndex: number): boolean {
  return isLifeRoundPairAt(ensureMessageIndex(st), st, assistantIndex);
}

/** 全部轮次（按轮次号升序）。（增量版：确认前缀的配对 + 尾部现场判定） */
export function roundPairs(st: GameState): RoundPair[] {
  const index = ensureMessageIndex(st);
  const out = index.pairs.map(p => ({ round: p.round, userIndex: p.userIndex, assistantIndex: p.assistantIndex }));
  const tail = tailPair(st, index);
  if (tail) out.push(tail);
  return out;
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

/** 已固化的人生轮中，主持下标 ≤ 指定位置的条数。 */
function lifePrefix(index: MessageIndex, assistantIndex: number): number {
  const arr = index.lifeAssistantIndices;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! <= assistantIndex) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 一次核对前缀，不再对每条消息重复核对整段。末条沿用 isLifeRoundPair 的现场判定。 */
export function lifeRoundIndex(st: GameState, assistantIndex: number): number {
  if (!(assistantIndex >= 1) || st.messages.length < 2) return 0;
  const index = ensureMessageIndex(st);
  const last = st.messages.length - 1;
  return assistantIndex < last ? lifePrefix(index, assistantIndex)
    : index.lifeRounds + Number(isLifeRoundPairFullScan(st, last));
}

/** 本轮之后还有几轮完整人生戏（索引已就绪版；供同模块内复用，不重复核对前缀）。 */
function newerLifeRoundsAt(index: MessageIndex, st: GameState, assistantIndex: number): number {
  let count = index.lifeAssistantIndices.length - lifePrefix(index, assistantIndex);
  if (tailIsLifeRound(st, index) && st.messages.length - 1 > assistantIndex) count++;
  return count;
}

/** 本轮之后还有几轮完整人生戏。（增量版：人生轮下标表二分 + 尾部） */
export function newerLifeRounds(st: GameState, assistantIndex: number): number {
  return newerLifeRoundsAt(ensureMessageIndex(st), st, assistantIndex);
}

/** 人生轮计数（增量版）：确认前缀的计数 + 尾部现场判定。供 prompt.ts completedLifeRounds。 */
export function lifeRoundCount(st: GameState): number {
  const index = ensureMessageIndex(st);
  return index.lifeRounds + (tailIsLifeRound(st, index) ? 1 : 0);
}

/** 单项超 200 字按 JS 字符串长度截断加 …，切口不拆散 emoji 等字符。 */
function foldChoice(input: string): string {
  return foldChoiceTrunc(input).text;
}

/** REPORT-245：截断同时报未列字数（展示内容不含 …，shown+未列=原长）；无截断 omitted=0。 */
function foldChoiceTrunc(input: string): { text: string; omitted: number } {
  if (input.length <= HISTORY_SUMMARY_MAX_LINE) return { text: input, omitted: 0 };
  // 按 JS 字符串长度截到 200 字以内；切口落在高代理项就退一位，不拆散 emoji 等字符
  let cut = input.slice(0, HISTORY_SUMMARY_MAX_LINE - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return { text: cut + '…', omitted: input.length - cut.length };
}

/**
 * 从主持正文解析 [摘要] 块：`[摘要] 决定 :: … | 承诺 :: … | 钩子 :: … | 变化 :: …`。
 * 决定以本地玩家输入为准，不取模型写的这一项；其余三项取模型写的，空或「无」记为缺失。
 * 模型常混用全角｜与半角 | 分隔，两种都认；没有 [摘要] 块返回空对象。
 */
export function parseSummaryBlock(assistantContent: string): { promise?: string; hook?: string; change?: string; trunc?: HistorySummary['trunc'] } {
  const out: { promise?: string; hook?: string; change?: string; trunc?: HistorySummary['trunc'] } = {};
  const keys: Record<string, 'promise' | 'hook' | 'change'> = { '承诺': 'promise', '钩子': 'hook', '变化': 'change' };
  const put = (field: 'promise' | 'hook' | 'change', raw: string) => {
    const original = raw.replace(/\s+/gu, ' ').trim().replace(/[。；;]+$/u, '').trim();
    // A promised action and a plot hook are not form metadata.
    const value = field==='change' ? memoryText(original) : original;
    if (!value || value === '无' || value === '沿用') return;
    const folded = foldChoiceTrunc(value);
    out[field] = folded.text;
    if (folded.omitted > 0) (out.trunc ??= {})[field] = folded.omitted;
    else if (out.trunc) delete out.trunc[field];
  };
  // [摘要] 宽容解析：全角括号、行首列表符、：/:/:: 分隔、|｜；; 分段、多行更正（后行覆盖）、
  // 值内含 | 时按下一个已知键名切分（不截断）。决定项不取模型写法。
  for (const line of assistantContent.split('\n')) {
    const s = line.trim().replace(/^[-*·]\s*/, '');
    const head = s.match(/^[\[【]摘要[\]】]\s*/);
    if (!head) continue;
    const body = s.slice(head[0].length);
    const segRe = /(?:^|[|｜；;\s])(决定|承诺|钩子|变化)\s*(?:::|：|:)/g;
    const marks: Array<{ field: 'promise' | 'hook' | 'change' | null; from: number; valueFrom: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = segRe.exec(body))) {
      marks.push({ field: keys[m[1]] ?? null, from: m.index + m[0].indexOf(m[1]), valueFrom: m.index + m[0].length });
    }
    marks.forEach((mark, i) => {
      if (!mark.field) return;
      const end = i + 1 < marks.length ? marks[i + 1]!.from : body.length;
      put(mark.field, body.slice(mark.valueFrom, end).replace(/[|｜；;]\s*$/u, ''));
    });
  }
  // [报] 兜底：v2 结算轮不写 [摘要]，承诺/钩子在 [报] 行里（口径同 settlement：块内、≤20 字、无数字）；
  // [摘要] 已有项优先，[报] 只补缺项，多行用；连接去重。变化无通道就留缺，不拼凑。
  if (!out.promise || !out.hook || !out.change) {
    let inReport = false;
    const report: Record<'promise' | 'hook' | 'change', string[]> = { promise: [], hook: [], change: [] };
    for (const line of assistantContent.split('\n')) {
      const s = line.trim();
      if (/^[\[【]报[\]】]$/.test(s)) { inReport = true; continue; }
      if (!inReport) continue;
      const m = s.match(/^(承诺|钩子|变化)[|｜](.+)$/);
      if (!m) continue;
      const text = m[2]!.trim();
      if (!text || text.length > 20 || /\d/.test(text) || text === '无') continue;
      const field = m[1] === '承诺' ? 'promise' : m[1] === '钩子' ? 'hook' : 'change';
      if (!report[field].includes(text)) report[field].push(text);
    }
    if (!out.promise && report.promise.length) put('promise', report.promise.map(t => `新承诺：${t}`).join('；'));
    if (!out.hook && report.hook.length) put('hook', report.hook.map(t => `新钩子：${t}`).join('；'));
    if (!out.change && report.change.length) put('change', report.change.join('；'));
  }
  if (out.trunc && !Object.keys(out.trunc).length) delete out.trunc;
  return out;
}

/** 为一轮人生戏提摘要；不是人生轮、没玩家输入、主持正文为空时返回 null（该轮不覆盖，走原文）。（全量版） */
export function summarizeRoundFullScan(st: GameState, assistantIndex: number): HistorySummary | null {
  if (!isLifeRoundPairFullScan(st, assistantIndex)) return null;
  const input = playerInputOf(st.messages[assistantIndex - 1]);
  const assistantContent = modelHistoryText(st.messages[assistantIndex]);
  if (!input || !assistantContent.trim()) return null;
  const extras = parseSummaryBlock(assistantContent);
  const foldedLine = foldChoiceTrunc(decisionText(input));
  const trunc = { ...extras.trunc, ...(foldedLine.omitted > 0 ? { line: foldedLine.omitted } : {}) };
  const round = roundNumberOfAssistant(st, assistantIndex) ?? undefined;
  return {
    v: HISTORY_SUMMARY_VERSION,
    assistantIndex,
    ...(round !== undefined ? { round } : {}),
    line: foldedLine.text,
    fingerprint: summaryFingerprint(input, assistantContent),
    ...extras,
    ...(Object.keys(trunc).length ? { trunc } : {}),
  };
}

/** 为一轮人生戏提摘要（索引已就绪版；供同模块内复用，不重复核对前缀）。 */
function summarizeRoundAt(index: MessageIndex, st: GameState, assistantIndex: number): HistorySummary | null {
  const messages = st.messages;
  const cached = index.rebuilt.get(assistantIndex);
  if (cached) {
    const user = messages[assistantIndex - 1];
    const asst = messages[assistantIndex];
    if (user === cached.userMsg && asst === cached.asstMsg
      && user.content.length === cached.userLen && asst.content.length === cached.asstLen
      && user.content.slice(0, 24) === cached.userHead && user.content.slice(-24) === cached.userTail
      && asst.content.slice(0, 24) === cached.asstHead && asst.content.slice(-24) === cached.asstTail) {
      return cached.record ? { ...cached.record } : null;
    }
  }
  const record = summarizeRoundFullScan(st, assistantIndex);
  const user = messages[assistantIndex - 1];
  const asst = messages[assistantIndex];
  if (user && asst) {
    index.rebuilt.set(assistantIndex, {
      userMsg: user, asstMsg: asst,
      userLen: user.content.length, userHead: user.content.slice(0, 24), userTail: user.content.slice(-24),
      asstLen: asst.content.length, asstHead: asst.content.slice(0, 24), asstTail: asst.content.slice(-24),
      record,
    });
  }
  return record ? { ...record } : null;
}

/** 为一轮人生戏提摘要；不是人生轮、没玩家输入、主持正文为空时返回 null（该轮不覆盖，走原文）。（增量版：重建结果按下标缓存，护栏是消息引用+内容长度+首尾） */
export function summarizeRound(st: GameState, assistantIndex: number): HistorySummary | null {
  return summarizeRoundAt(ensureMessageIndex(st), st, assistantIndex);
}

/** 幂等写入：同一输入总产生同一条；已有相同指纹的记录时不动。返回写后是否存在有效记录。 */
export function writeHistorySummary(st: GameState, assistantIndex: number): boolean {
  const record = summarizeRound(st, assistantIndex);
  if (!record) return false;
  const existing = st.historySummaries?.[assistantIndex];
  if (existing && existing.fingerprint === record.fingerprint && existing.line === record.line && existing.promise === record.promise && existing.hook === record.hook && existing.change === record.change && existing.round === record.round && truncEqual(existing.trunc, record.trunc)) return true;
  if (!st.historySummaries || typeof st.historySummaries !== 'object' || Array.isArray(st.historySummaries)) {
    st.historySummaries = {};
  }
  st.historySummaries[assistantIndex] = record;
  return true;
}

/** REPORT-245：trunc 逐字段相等（缺失与空对象同义）；篡改/旧档缺失即不等，触发重写或作废。 */
function truncEqual(a: HistorySummary['trunc'], b: HistorySummary['trunc']): boolean {
  return (a?.line ?? 0) === (b?.line ?? 0) && (a?.promise ?? 0) === (b?.promise ?? 0)
    && (a?.hook ?? 0) === (b?.hook ?? 0) && (a?.change ?? 0) === (b?.change ?? 0);
}

/** 核对一条摘要是否还跟原文对得上：版本（v1 只记选择、v2 记四项都认）、下标、指纹、行文全对才算有效；有一项不对就作废（走原文回退）。（全量版） */
function agreesWithSource(st:GameState, at:number, r:HistorySummary, rebuilt:HistorySummary|null) {
  if (!rebuilt || rebuilt.fingerprint!==r.fingerprint || rebuilt.promise!==r.promise ||
      rebuilt.hook!==r.hook || rebuilt.change!==r.change) return false;
  if (r.line===rebuilt.line) return r.trunc===undefined || truncEqual(rebuilt.trunc,r.trunc);
  // Older v2 summaries folded the attached document into the choice. Accept
  // ONLY a byte-for-byte reconstruction of that old line and its old truncation.
  // This neither trusts an imported excerpt nor re-injects it into the model.
  if (!r.line.startsWith('（')) return false;
  const original=playerInputOf(st.messages[at-1]);
  if (!original || decisionText(original)===original) return false;
  const old=foldChoiceTrunc(original);
  return old.text===r.line && (r.trunc===undefined ||
    truncEqual({...rebuilt.trunc,line:old.omitted},r.trunc));
}

export function validSummaryFullScan(st: GameState, assistantIndex: number, record: unknown): record is HistorySummary {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const r = record as HistorySummary;
  if ((r.v !== 1 && r.v !== 2) || r.assistantIndex !== assistantIndex) return false;
  if (typeof r.line !== 'string' || !r.line) return false;
  if (r.round !== undefined && (!isRoundStamp(r.round))) return false;
  const rebuilt = summarizeRoundFullScan(st, assistantIndex);
  return agreesWithSource(st,assistantIndex,r,rebuilt);
}

/** 核对一条摘要是否还跟原文对得上（索引已就绪版；供同模块内复用，不重复核对前缀）。 */
function validSummaryAt(index: MessageIndex, st: GameState, assistantIndex: number, record: unknown): record is HistorySummary {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const r = record as HistorySummary;
  if ((r.v !== 1 && r.v !== 2) || r.assistantIndex !== assistantIndex) return false;
  if (typeof r.line !== 'string' || !r.line) return false;
  if (r.round !== undefined && (!isRoundStamp(r.round))) return false;
  const rebuilt = summarizeRoundAt(index, st, assistantIndex);
  return agreesWithSource(st,assistantIndex,r,rebuilt);
}

/** 核对一条摘要是否还跟原文对得上：版本（v1 只记选择、v2 记四项都认）、下标、指纹、行文全对才算有效；有一项不对就作废（走原文回退）。 */
export function validSummary(st: GameState, assistantIndex: number, record: unknown): record is HistorySummary {
  return validSummaryAt(ensureMessageIndex(st), st, assistantIndex, record);
}

/** 本轮可否用摘要代替原文：是人生轮、已有 4 个更新的完整人生轮、记录有效、且不在时间线边界之前。（全量版） */
export function summaryCoversFullScan(st: GameState, assistantIndex: number): boolean {
  const boundary = st.timeline?.boundary ?? 0;
  if (assistantIndex <= boundary) return false;
  if (!isLifeRoundPairFullScan(st, assistantIndex)) return false;
  if (newerLifeRoundsFullScan(st, assistantIndex) < HISTORY_SUMMARY_KEEP_VERBATIM) return false;
  return validSummaryFullScan(st, assistantIndex, st.historySummaries?.[assistantIndex]);
}

/** 本轮可否用摘要代替原文（索引已就绪版；供同模块内复用，不重复核对前缀）。 */
function summaryCoversAt(index: MessageIndex, st: GameState, assistantIndex: number): boolean {
  const boundary = st.timeline?.boundary ?? 0;
  if (assistantIndex <= boundary) return false;
  if (!isLifeRoundPairAt(index, st, assistantIndex)) return false;
  if (newerLifeRoundsAt(index, st, assistantIndex) < HISTORY_SUMMARY_KEEP_VERBATIM) return false;
  return validSummaryAt(index, st, assistantIndex, st.historySummaries?.[assistantIndex]);
}

/** 本轮可否用摘要代替原文：是人生轮、已有 4 个更新的完整人生轮、记录有效、且不在时间线边界之前。 */
export function summaryCovers(st: GameState, assistantIndex: number): boolean {
  return summaryCoversAt(ensureMessageIndex(st), st, assistantIndex);
}

/** 本轮可用摘要覆盖的主持消息下标（新到旧）。（全量版） */
export function coveredAssistantIndicesFullScan(st: GameState): number[] {
  const covered: number[] = [];
  for (let i = st.messages.length - 1; i >= 1; i--) {
    if (summaryCoversFullScan(st, i)) covered.push(i);
  }
  return covered;
}

/** 末尾人生轮未固化，但要计入保护的 4 轮。只检查有资格被覆盖的下标。 */
function coveredFrom(index: MessageIndex, st: GameState, start: number): number[] {
  const covered: number[] = [];
  const life = index.lifeAssistantIndices;
  const end = life.length + Number(tailIsLifeRound(st, index)) - HISTORY_SUMMARY_KEEP_VERBATIM;
  const boundary = st.timeline?.boundary ?? 0;
  for (let i = end - 1; i >= 0; i--) {
    const n = life[i]!;
    if (n < start || n <= boundary) break;
    if (validSummaryAt(index, st, n, st.historySummaries?.[n])) covered.push(n);
  }
  return covered;
}

/** 本轮可用摘要覆盖的主持消息下标（新到旧）；原文过滤只需当前窗口。 */
export function coveredAssistantIndices(st: GameState, start = 1): number[] {
  return st.historySummaries ? coveredFrom(ensureMessageIndex(st), st, start) : [];
}

/** 超预算分层保留时置于摘要块首行的说明：缺项是预算取舍，不是没发生。 */
export const HISTORY_SUMMARY_LAYERED_NOTE = '（超预算分层：承诺/钩子、决定优先保留，变化先舍；缺项不等于没发生，细节用 read_history 按轮次查原文）';

/** addTier 的行成本口径（requestBudget.ts）：JSON 转义后长度 + 换行。 */
function summaryLineCost(line: string): number {
  return JSON.stringify(line).length; // JSON 转义换行的两格恰好抵消首尾引号。
}

/** 截到 cap 字以内加 …，切口不拆散 emoji 等字符（与 foldChoice 同口径，cap 可变）。 */
function foldTo(input: string, cap: number): string {
  if (input.length <= cap) return input;
  let cut = input.slice(0, Math.max(1, cap - 1));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut + '…';
}

/**
 * 分层保留前的字段清理（只影响注入行，不改存档记录）：
 * 「无」「沿用」段与纯了结标记（#N已兑现）不占预算；「新承诺：/新钩子：」前缀
 * 与行首标签重复，剥掉。清理后为空返回 undefined。
 */
/** REPORT-246：清理剥字计数（shown+stripped=原长），分层明说用，不再静默。 */
function cleanSummaryFieldCounted(value: string | undefined): { text?: string; stripped: number } {
  if (!value) return { stripped: 0 };
  const kept = value.split(/[；;]/).map(seg => seg.trim()).filter(seg =>
    seg && seg !== '无' && seg !== '沿用'
    && !/^[#＃]?\d+\s*号?\s*已(兑现|还|放弃|失效|作废)$/.test(seg));
  const text = kept.join('；').replace(/^新(承诺|钩子)\s*[：:]\s*/, '').trim();
  return { text: text || undefined, stripped: value.length - (text?.length ?? 0) };
}

interface SummaryEntry {
  round: number | undefined;
  decide: string;
  promise?: string;
  hook?: string;
  change?: string;
  /** 该段承诺/钩子已了结（done/void/paid/dissolved）：投影降权不保护。 */
  promiseSettled?: boolean;
  hookSettled?: boolean;
  trunc?: HistorySummary['trunc'];
  clean?: { promise?: number; hook?: number; change?: number };
  deduped?: number;
}

/**
 * 超预算分层保留（U05-FAST 摘要预算拐点修复）：
 * 旧口径新到旧整轮排队，约第 35 轮撞 1,600 字上限后最旧轮次整轮被舍，
 * 早期承诺/关键决定连轮次地址一起消失，模型无从 read_history 找回。
 * 分层口径（预算不变、不调模型、与题材/模型无关）：
 * 1. 主账一行一轮（旧到新）：决定+承诺+钩子合并，省重复轮次前缀；
 *    承诺/钩子同文重复只留最早一轮（地址指向立约轮）。
 * 2. 变化是填充层（新到旧）：主账装完后有余量才进，旧变化先舍——
 *    其结果已在结构化状态（账/关系/卷宗）里，不靠摘要复述。
 * 3. 主账仍超预算时按字段价值截断：带承诺轮的决定先截、钩子次之、
 *    无承诺轮的决定再次、承诺最后截；截断保留轮次地址作检索线索。
 * 4. 长程降层：中间轮先降为线索行（只留承诺/钩子/决定其一+轮次地址，
 *    细节按地址查原文），最近 12 轮与最早带承诺轮最后降；极端长程
 *    （线索行仍超）才舍中间轮，保最早带承诺轮与最近轮不断。
 * 输出顺序即优先级：请求预算再被 addTier 压缩时，先掉尾部的变化与
 * 中间轮，早期承诺留在块首。未超预算时不走这里，旧格式一字不变。
 */
function layeredSummaryLines(entries: SummaryEntry[], reserveTail = 0): string[] {
  // REPORT-242/243：舍轮/降线索/变化未列尾行预留（按全量位数上界），
  // 明说行必进帽内；无降级不预留（调用方两遍：真降级才带预留重跑）。
  const target = HISTORY_SUMMARY_MAX_BLOCK
    - (JSON.stringify(HISTORY_SUMMARY_HEADING + '\n\n').length - 2)
    - summaryLineCost(HISTORY_SUMMARY_LAYERED_NOTE)
    - reserveTail
    - 24; // addTier 标题换行 + cappedLines reserveExtra 开销预留，防装配再拒一行
  // 每轮表示层级：2=主账全行（决定+承诺+钩子），1=线索行（只留承诺/钩子/决定其一+轮次地址），0=舍。
  const level = entries.map(() => 2);
  // 字段截断上限（按价值从低到高依次压）：带承诺轮决定 / 钩子 / 无承诺轮决定 / 承诺。
  const caps = { decideWithPromise: 200, hook: 200, decideOnly: 200, promise: 200 };
  let cueCap = 32;
  const prefixOf = (e: SummaryEntry) => e.round !== undefined ? `第${e.round}轮·` : '';
  const mainLine = (e: SummaryEntry): string => {
    const parts = [`决定：${foldTo(e.decide, e.promise || e.hook ? caps.decideWithPromise : caps.decideOnly)}`];
    if (e.promise) parts.push(`${e.promiseSettled ? '承诺（已了结）' : '承诺'}：${foldTo(e.promise, caps.promise)}`);
    if (e.hook) parts.push(`${e.hookSettled ? '钩子（已了结）' : '钩子'}：${foldTo(e.hook, caps.hook)}`);
    return prefixOf(e) + parts.join('；');
  };
  const cueLine = (e: SummaryEntry): string => prefixOf(e) + (e.promise && !e.promiseSettled
    ? `承诺：${foldTo(e.promise, cueCap)}`
    : e.hook && !e.hookSettled ? `钩子：${foldTo(e.hook, cueCap)}`
    : e.promise ? `承诺（已了结）：${foldTo(e.promise, cueCap)}`
    : e.hook ? `钩子（已了结）：${foldTo(e.hook, cueCap)}` : `决定：${foldTo(e.decide, cueCap)}`);
  const lineOf = (i: number) => level[i] === 2 ? mainLine(entries[i]!) : cueLine(entries[i]!);
  // 成本早停：累计超 target 即返回（调用方只判超没超；未超才是精确值，供余量计算）。
  const totalCost = () => {
    let sum = 0;
    for (let i = 0; i < entries.length; i++) {
      if (level[i] === 0) continue;
      sum += summaryLineCost(lineOf(i));
      if (sum > target) return sum;
    }
    return sum;
  };
  // 缩短一个 cap 只会截去后缀（若落在高代理项后再退一格），
  // 不会把已配对的字符拆成转义更长的孤立项。JSON 成本单调，可二分定位原顺序第一个合预算的档。
  const chooseCap = (start: number, floor: number, step: number, set: (cap: number) => void) => {
    let lo = 0, hi = Math.ceil((start - floor) / step);
    set(floor);
    if (totalCost() > target) return false;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      set(start - mid * step);
      if (totalCost() > target) lo = mid + 1;
      else hi = mid;
    }
    set(Math.max(floor, start - lo * step));
    return true;
  };
  const capOrder: Array<[keyof typeof caps, number]> = [
    ['decideWithPromise', 32], ['hook', 48], ['decideOnly', 48], ['promise', 48],
    ['decideWithPromise', 16], ['hook', 24], ['decideOnly', 24], ['promise', 24],
    ['decideWithPromise', 10], ['hook', 14], ['decideOnly', 14], ['promise', 14],
  ];
  // 主账、线索都含同一字段、标题与轮次。cap 最低 10，避开代理对可少一格。
  // 连这个保守下界也超限，就必然全部降至最短线索。
  const labelCost = summaryLineCost('决定：');
  const mustDrop = entries.reduce((sum, e) => sum + prefixOf(e).length + labelCost + Math.min(9, (e.promise || e.hook || e.decide).length), 0) > target;
  if (mustDrop) {
    level.fill(1);
    cueCap = 10;
  } else if (totalCost() > target) {
    for (const [key, floor] of capOrder) {
      if (chooseCap(caps[key], floor, 8, cap => { caps[key] = cap; })) break;
    }
  }
  if (mustDrop || totalCost() > target) {
    // 长程降层：中间轮先降为线索行（保地址+承诺），最近 12 轮与最早带承诺轮后降。
    const protectedIdx: number[] = [];
    entries.forEach((e, i) => { if (e.promise && !e.promiseSettled && protectedIdx.length < 8) protectedIdx.push(i); });
    const protectedSet = new Set(protectedIdx);
    if (!mustDrop) {
      const recentStart = Math.max(0, entries.length - 12);
      const downgradeOrder = [
        ...entries.map((_, i) => i).filter(i => !protectedSet.has(i) && i < recentStart),
        ...entries.map((_, i) => i).filter(i => i >= recentStart && !protectedSet.has(i)),
        ...protectedIdx.slice(2),
        ...protectedIdx.slice(0, 2),
      ];
      // 降级并不保证更短（线索可能保留更多文字），按实际转义成本增减。
      let cost = entries.reduce((sum, _, i) => sum + summaryLineCost(lineOf(i)), 0);
      for (const i of downgradeOrder) {
        if (cost <= target) break;
        cost -= summaryLineCost(lineOf(i));
        level[i] = 1;
        cost += summaryLineCost(lineOf(i));
      }
      if (cost > target) chooseCap(cueCap, 10, 2, cap => { cueCap = cap; });
    }
    if (totalCost() > target) {
      // 极端长程：先舍无承诺/钩子的最旧轮，再舍中间轮，保最早带承诺轮与最近轮。
      const openCue = (e: SummaryEntry) => (e.promise && !e.promiseSettled) || (e.hook && !e.hookSettled);
      const dropOrder = [
        ...entries.map((e, i) => i).filter(i => !openCue(entries[i]!)),
        ...entries.map((e, i) => i).filter(i => openCue(entries[i]!) && !protectedSet.has(i)),
        ...protectedIdx.slice(1),
      ];
      // 到这里一定已全降为线索。逐个舍弃的余集恰是首条受保护的承诺 + dropOrder
      // 的连续后缀；倒着选，放不下即停（不能跳过长行），不为即将丢弃的轮次拼行。
      level.fill(0);
      let room = target;
      if (protectedIdx.length) {
        const first = protectedIdx[0]!;
        level[first] = 1;
        room -= summaryLineCost(lineOf(first));
      }
      for (let j = dropOrder.length - 1; j >= 0; j--) {
        const i = dropOrder[j]!;
        room -= summaryLineCost(lineOf(i));
        if (room < 0) break;
        level[i] = 1;
      }
    }
  }
  const keptIdx = entries.map((_, i) => i).filter(i => level[i] > 0);
  const dropped = entries.length - keptIdx.length;
  const lines = [HISTORY_SUMMARY_LAYERED_NOTE, ...keptIdx.map(lineOf),
    ...(dropped > 0 ? [omittedNote(dropped)] : [])];
  // 变化填充层：新到旧，有余量才进；单行装不下时截到余量（余量太小则停）。
  let remaining = target - totalCost();
  let changeShown = 0;
  let changeTruncCount = 0;
  let changeTruncChars = 0;
  let cleanCount = 0;
  let cleanChars = 0;
  for (const i of [...keptIdx].reverse()) {
    const e = entries[i]!;
    if (!e.change || remaining <= 24) continue;
    const line = `${prefixOf(e)}变化：${e.change}`;
    if (summaryLineCost(line) <= remaining) {
      lines.push(line);
      remaining -= summaryLineCost(line);
      changeShown++;
      if ((e.clean?.change ?? 0) > 0) { cleanCount++; cleanChars += e.clean!.change!; }
      if ((e.trunc?.change ?? 0) > 0) { changeTruncCount++; changeTruncChars += e.trunc!.change!; }
    } else if (remaining > 40) {
      if ((e.clean?.change ?? 0) > 0) { cleanCount++; cleanChars += e.clean!.change!; }
      let cut = foldTo(line, remaining - 2);
      while (cut.length > 8 && summaryLineCost(cut) > remaining) cut = foldTo(cut.slice(0, -1), cut.length - 2);
      changeTruncCount++;
      changeTruncChars += (e.trunc?.change ?? 0) + line.length - (cut.length - 1);
      lines.push(cut);
      remaining -= summaryLineCost(cut);
    }
  }
  // REPORT-243：降线索轮与变化未列轮明说（只报数，细节按轮次查原文），
  // 不再靠首行「缺项不等于没发生」含糊带过。
  const cue = keptIdx.filter(i => level[i] === 1).length;
  const changeOmitted = keptIdx.filter(i => entries[i]!.change).length - changeShown;
  // REPORT-244：字段截断只有省略号不报规模——处数与未列字数并入首行。
  // 未列字数按原字段长减实际展示内容长（不含省略号）计，shown+未列=原长。
  let truncCount = changeTruncCount;
  let truncChars = changeTruncChars;
  const countTrunc = (value: string, cap: number, archiveOmitted = 0) => {
    if (value.length <= cap && archiveOmitted <= 0) return;
    truncCount++;
    truncChars += archiveOmitted + (value.length > cap ? value.length - (foldTo(value, cap).length - 1) : 0);
  };
  for (const i of keptIdx) {
    const e = entries[i]!;
    if (level[i] === 2) {
      countTrunc(e.decide, e.promise || e.hook ? caps.decideWithPromise : caps.decideOnly, e.trunc?.line ?? 0);
      if (e.promise) countTrunc(e.promise, caps.promise, e.trunc?.promise ?? 0);
      if (e.hook) countTrunc(e.hook, caps.hook, e.trunc?.hook ?? 0);
    } else {
      countTrunc(e.promise ?? e.hook ?? e.decide, cueCap, (e.promise ? e.trunc?.promise : e.hook ? e.trunc?.hook : e.trunc?.line) ?? 0);
    }
  }
  let dedupCount = 0;
  for (const i of keptIdx) {
    const e = entries[i]!;
    dedupCount += e.deduped ?? 0;
    if (e.promise && (e.clean?.promise ?? 0) > 0) { cleanCount++; cleanChars += e.clean!.promise!; }
    if (e.hook && (e.clean?.hook ?? 0) > 0) { cleanCount++; cleanChars += e.clean!.hook!; }
  }
  const parts = [
    ...(cue > 0 ? [`${cue}轮只留线索`] : []),
    ...(cleanCount > 0 ? [`${cleanCount}处字段清理共${cleanChars}字未列`] : []),
    ...(dedupCount > 0 ? [`${dedupCount}处同文去重未列`] : []),
    ...(changeOmitted > 0 ? [`${changeOmitted}轮变化未列`] : []),
    ...(truncCount > 0 ? [`${truncCount}处字段截断共${truncChars}字未列`] : []),
  ];
  // 计数并入分层首行替换泛称，不另占一行挤压正文。
  if (parts.length) lines[0] = `（超预算分层：承诺/钩子、决定优先保留，变化先舍；${parts.join('，')}，细节用 read_history 按轮次查原文）`;
  return lines;
}
/**
 * 摘要本地回填（纯本地派生，不调模型、不重跑 openItems/结算，防重复入账）：
 * 先盖稳定身份/轮号，再遍历人生轮——缺失、字段被剥、编辑后指纹失效、[报] 轮
 * 存量记录一律按原文重提；下标移位后靠指纹把旧记录重键到新下标（内容对不上才重提）。
 * timeline.boundary 之前不回填（不复活界前记忆），planning 不成轮自然跳过。
 * 幂等：连跑两次结果逐字不变。返回本次新写/重键条数。
 */
export function backfillHistorySummaries(st: GameState): number {
  backfillMessageIdentity(st);
  const boundary = st.timeline?.boundary ?? 0;
  const pairs = roundPairs(st);
  const old = st.historySummaries && typeof st.historySummaries === 'object' && !Array.isArray(st.historySummaries)
    ? st.historySummaries : {};
  // 指纹 → 旧记录（下标移位重键用）；同指纹多条取第一条。
  const byFingerprint = new Map<string, HistorySummary>();
  for (const record of Object.values(old)) {
    if (record && typeof record === 'object' && typeof record.fingerprint === 'string'
      && !byFingerprint.has(record.fingerprint)) byFingerprint.set(record.fingerprint, record);
  }
  const next: Record<number, HistorySummary> = {};
  let changed = 0;
  for (const pair of pairs) {
    const i = pair.assistantIndex;
    if (i <= boundary) {
      if (old[i]) next[i] = old[i];
      continue;
    }
    if (!isLifeRoundPair(st, i)) {
      if (old[i]) next[i] = old[i];
      continue;
    }
    const rebuilt = summarizeRound(st, i);
    if (!rebuilt) {
      if (old[i]) next[i] = old[i];
      continue;
    }
    const existing = old[i]?.fingerprint === rebuilt.fingerprint ? old[i]
      : byFingerprint.get(rebuilt.fingerprint);
    // 旧记录字段齐全且与重提一致才原样保留（保 v1 形状）；否则用重提结果补齐。
    const keep = existing && existing.line === rebuilt.line
      && existing.promise === rebuilt.promise && existing.hook === rebuilt.hook
      && existing.change === rebuilt.change && truncEqual(existing.trunc, rebuilt.trunc)
      ? { ...existing, assistantIndex: i, round: pair.round }
      : rebuilt;
    next[i] = keep;
    if (old[i] !== keep && JSON.stringify(old[i] ?? null) !== JSON.stringify(keep)) changed++;
  }
  // 非配对下标上的旧记录（创角/孤条）原样保留，不误删。
  for (const [k, record] of Object.entries(old)) {
    const i = Number(k);
    if (Number.isSafeInteger(i) && !(i in next) && !pairs.some(pair => pair.assistantIndex === i)) next[i] = record;
  }
  st.historySummaries = next;
  return changed;
}

/**
 * 请求里注入的摘要行。未超 1,600 字预算时新到旧排（旧口径）：
 * 只记选择的旧记录（v1）仍是一行原话；四项记录（v2）按决定/承诺/钩子/变化分行，缺失项不写。
 * 每轮首行带「第N轮·」前缀（156 号按需还原的地址，模型照这个号调 read_history 点名）。
 * 超预算时改走分层保留（见 layeredSummaryLines）：承诺/关键决定全程留地址，变化先舍。
 */
/** 已了结承诺/钩子文本集（投影降权用，只改注入不改存档记录）：
 * openItems done/void + 承诺账 paid/dissolved。归一剥新立前缀与期限
 * 后缀；同文一条 open 一条 settled 时不判了结（宁双注入不藏账）。 */
function settledSummaryTexts(st: GameState): { promise: Set<string>; hook: Set<string> } {
  const norm = (text: string) => text.replace(/\s+/gu, ' ').trim()
    .replace(/^新(承诺|钩子)\s*[：:]\s*/, '')
    .replace(/[，,](?:\d+|[一二两三四五六七八九十百]+)轮内$/, '')
    .replace(/[，。；、\s]+/gu, '');
  const settled = { promise: new Set<string>(), hook: new Set<string>() };
  const open = { promise: new Set<string>(), hook: new Set<string>() };
  for (const item of st.openItems ?? []) {
    if (!item || typeof item.text !== 'string') continue;
    const bucket = item.kind === 'hook' ? 'hook' : 'promise';
    (item.status === 'open' ? open : settled)[bucket].add(norm(item.text));
  }
  for (const p of st.mind?.promises ?? []) {
    if (!p || typeof p.text !== 'string') continue;
    const bucket = p.kind === 'hook' ? 'hook' : 'promise';
    if (p.status === 'open') open[bucket].add(norm(p.text));
    else if (p.status === 'paid' || p.status === 'dissolved') settled[bucket].add(norm(p.text));
  }
  for (const bucket of ['promise', 'hook'] as const) {
    for (const key of open[bucket]) settled[bucket].delete(key);
  }
  return settled;
}

function summaryFieldSettled(
  value: string | undefined, settled: Set<string>,
): boolean {
  if (!value || !settled.size) return false;
  const norm = (text: string) => text.replace(/\s+/gu, ' ').trim()
    .replace(/^新(承诺|钩子)\s*[：:]\s*/, '')
    .replace(/[，,](?:\d+|[一二两三四五六七八九十百]+)轮内$/, '')
    .replace(/[，。；、\s]+/gu, '');
  const segs = value.split(/[；;]/).map(s => s.trim()).filter(s =>
    s && s !== '无' && s !== '沿用'
    && !/^[#＃]?\d+\s*号?\s*已(兑现|还|放弃|失效|作废)$/.test(s));
  return segs.length > 0 && segs.every(s => settled.has(norm(s)));
}

export function historySummaryLines(st: GameState): string[] {
  const lines: string[] = [];
  const entries: SummaryEntry[] = [];
  if (!st.historySummaries) return lines;
  const current = ensureMessageIndex(st);
  const settledTexts = settledSummaryTexts(st);
  // 覆盖下标与轮次对均有序；覆盖不会包含尚未固化的尾轮。
  let pair = current.pairs.length - 1;
  let cost = JSON.stringify(HISTORY_SUMMARY_HEADING + '\n\n').length - 2;
  let archiveTruncCount = 0;
  let archiveTruncChars = 0;
  for (const index of coveredFrom(current, st, 1)) {
    const record = st.historySummaries[index]!;
    while (pair >= 0 && current.pairs[pair]!.assistantIndex > index) pair--;
    const round = current.pairs[pair]?.round;
    const { promise, hook, change } = record;
    // Use the canonical decision even when the original save still has an
    // audited pre-editing summary with a long citation prefix.
    const rebuilt=current.rebuilt.get(index)?.record;
    const line=rebuilt?.line ?? decisionText(record.line);
    const trunc=rebuilt ? rebuilt.trunc : record.trunc;
    entries.push({ round, decide: line, promise, hook, change, trunc,
      promiseSettled: summaryFieldSettled(promise, settledTexts.promise),
      hookSettled: summaryFieldSettled(hook, settledTexts.hook) });
    if (cost > HISTORY_SUMMARY_MAX_BLOCK) continue;
    const prefix = round !== undefined ? `第${round}轮·` : '';
    const before = lines.length;
    // 一轮一行原子装配：总预算再紧也不会拆轮留孤儿字段挂到别轮头上。
    if (promise || hook || change) {
      const parts = ['决定：' + line];
      if (promise) parts.push((summaryFieldSettled(promise, settledTexts.promise) ? '承诺（已了结）：' : '承诺：') + promise);
      if (hook) parts.push((summaryFieldSettled(hook, settledTexts.hook) ? '钩子（已了结）：' : '钩子：') + hook);
      if (change) parts.push('变化：' + change);
      lines.push(prefix + parts.join('；'));
    } else {
      lines.push(prefix + line);
    }
    for (let i = before; i < lines.length; i++) cost += summaryLineCost(lines[i]!);
    if (trunc) for (const n of [trunc.line, trunc.promise, trunc.hook, trunc.change]) {
      if ((n ?? 0) > 0) { archiveTruncCount++; archiveTruncChars += n!; }
    }
  }
  if (cost <= HISTORY_SUMMARY_MAX_BLOCK && archiveTruncCount > 0) {
    const note = `（另有${archiveTruncCount}处摘要字段截断共${archiveTruncChars}字未列，细节用 read_history 按轮次查原文）`;
    lines.push(note);
    cost += summaryLineCost(note);
  }
  if (cost <= HISTORY_SUMMARY_MAX_BLOCK) return lines;

  // 未超预算不清理。仅修改这次投影的新条目；两次分层共享同一份去重结果。
  const seenPromise = new Set<string>();
  const seenHook = new Set<string>();
  for (const e of entries.reverse()) {
    const p = cleanSummaryFieldCounted(e.promise);
    const h = cleanSummaryFieldCounted(e.hook);
    const c = cleanSummaryFieldCounted(e.change);
    e.clean = { promise: p.stripped, hook: h.stripped, change: c.stripped };
    e.change = c.text;
    e.promise = p.text && !seenPromise.has(p.text) ? (seenPromise.add(p.text), p.text) : undefined;
    e.hook = h.text && !seenHook.has(h.text) ? (seenHook.add(h.text), h.text) : undefined;
    e.deduped = (p.text && !e.promise ? 1 : 0) + (h.text && !e.hook ? 1 : 0);
  }
  const layered = layeredSummaryLines(entries);
  // REPORT-242/243：真舍轮/降级（明说行出现）才带预留重跑，明说行必进帽内。
  // 预留按首遍明说行实长计（计数换全量位数上界），不恒预留最坏情形挤压正文。
  const notes = layered.filter(l => /^（另有\d+条未列/.test(l) || /轮只留线索|轮变化未列|处字段截断|处字段清理|处同文去重/.test(l));
  if (!notes.length) return layered;
  const reserve = notes.reduce((sum, l) => sum + (l.startsWith('（超预算分层')
    ? Math.max(0, summaryLineCost(l.replace(/\d+/g, '999999'))
      - summaryLineCost(HISTORY_SUMMARY_LAYERED_NOTE))
    : summaryLineCost(l.replace(/\d+/g, '999999'))), 0);
  return layeredSummaryLines(entries, reserve);
}
