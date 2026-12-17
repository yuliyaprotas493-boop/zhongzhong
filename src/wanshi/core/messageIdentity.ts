import type { GameState } from '../types';
import { isRoundPair } from './turnKind';
import { secureUuid } from './random/secure';

/**
 * 稳定轮号与消息身份（2026-12-15 续刀）：
 * - 每条消息盖 id（内容版本身份）、turnId（同轮共用）、round（第N轮地址）。
 * - 新消息创建时 mint（engine/App/stoppedText 共用 stampNewMessage）；
 *   旧档本地回填（backfillMessageIdentity）：id 按 role+content+同文序次确定性派生，
 *   删掉前面的异文消息不换身份；round 按配对顺序补、已盖章的保留（删消息留空号不重排）。
 * - 身份字段不发给模型（engine.toApiMessages 剥除），不污染摘要 checkpoint 指纹。
 */

type Message = GameState['messages'][number];

// 与全仓 fail-closed 口径一致：非安全上下文用 getRandomValues 拼 UUID，
// 连安全随机都没有就抛错，不用时间+计数伪装 v4（跨设备导入会撞身份）。
function mintUuid(): string { return secureUuid(); }

export function mintMessageId(): string { return `w1:message:${mintUuid()}`; }
export function mintTurnId(): string { return `w1:turn:${mintUuid()}`; }

const MESSAGE_ID_RE = /^w1:message:[0-9a-f-]{36}$/i;
const TURN_ID_RE = /^w1:turn:[0-9a-f-]{36}$/i;
export const isMessageId = (v: unknown): v is string => typeof v === 'string' && MESSAGE_ID_RE.test(v);
export const isTurnId = (v: unknown): v is string => typeof v === 'string' && TURN_ID_RE.test(v);
export const isRoundStamp = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;

/** 已盖章的最大轮号；无盖章返回 0。 */
export function maxStampedRound(st: GameState): number {
  let max = 0;
  for (const m of st.messages) if (isRoundStamp(m.round) && m.round > max) max = m.round;
  return max;
}

/**
 * 新消息盖章（创建层唯一入口）：
 * - user 新轮：新 turnId，round = 已盖章最大 +1（删消息留空号不复用）。
 * - user 静默续写：继承上一条的 turnId/round，不占新轮。
 * - assistant：继承紧邻 user 的 turnId/round；无则自 mint（开场单条等）。
 * 已有合法身份不覆盖（fork 前缀、回放原样保留）。
 */
export function stampNewMessage(st: GameState, message: Message): Message {
  if (!isMessageId(message.id)) message.id = mintMessageId();
  const prev = st.messages[st.messages.length - 1];
  if (message.role === 'assistant' && prev?.role === 'user') {
    if (!isTurnId(message.turnId) && isTurnId(prev.turnId)) message.turnId = prev.turnId;
    if (!isRoundStamp(message.round) && isRoundStamp(prev.round)) message.round = prev.round;
  }
  if (!isTurnId(message.turnId)) {
    // 静默续写继承上一轮身份；其余新轮 mint。
    const inherit = message.silent && prev && isTurnId(prev.turnId);
    message.turnId = inherit ? prev.turnId : mintTurnId();
    if (inherit && !isRoundStamp(message.round) && isRoundStamp(prev.round)) message.round = prev.round;
  }
  if (!isRoundStamp(message.round)) message.round = maxStampedRound(st) + 1;
  return message;
}

/** 确定性派生旧消息 id：role+content+同文序次（删异文不换、同文删一条后序次前移属已知限界）。 */
function derivedMessageId(role: string, content: string, occurrence: number): string {
  const text = JSON.stringify([role, content, occurrence]);
  // 四路 FNV-1a 拼 128 位，格式与 mint 的 uuid 形一致（版本位固定 4、变体位 8）。
  const parts: string[] = [];
  for (let lane = 0; lane < 4; lane++) {
    let hash = 0x811c9dc5 ^ (lane * 0x9e3779b9);
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i) + lane;
      hash = Math.imul(hash, 0x01000193);
    }
    parts.push((hash >>> 0).toString(16).padStart(8, '0'));
  }
  const hex = parts.join('');
  return `w1:message:${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * 旧档本地回填身份与轮号（幂等，连跑两次逐字不变）：
 * - id 缺失/非法/同槽重复（后出现者）→ 确定性派生补齐，不隔离消息本身。
 * - 配对轮：round 已盖章且严格递增则保留（空号保留），否则按序补 lastRound+1；
 *   同轮 user+assistant 同 round、同 turnId（以 user 为准，缺失派生自 user id）。
 * - 非配对消息（meta/续写/planning/孤条）：只补 id，不盖 round（不占地址）。
 * 返回本次补了多少条（0 = 已齐全，调用方可据此决定是否落盘）。
 */
export function backfillMessageIdentity(st: GameState): number {
  let changed = 0;
  const seenIds = new Set<string>();
  const occurrence = new Map<string, number>();
  for (const m of st.messages) {
    const key = `${m.role}\n${m.content}`;
    const occ = occurrence.get(key) ?? 0;
    occurrence.set(key, occ + 1);
    if (!isMessageId(m.id) || seenIds.has(m.id)) {
      m.id = derivedMessageId(m.role, m.content, occ);
      changed++;
    }
    seenIds.add(m.id);
  }
  let lastRound = 0;
  for (let i = 1; i < st.messages.length; i++) {
    const user = st.messages[i - 1]!;
    const assistant = st.messages[i]!;
    if (!isRoundPair(user, assistant)) continue;
    const stamped = isRoundStamp(assistant.round) ? assistant.round
      : isRoundStamp(user.round) ? user.round : undefined;
    const round = stamped !== undefined && stamped > lastRound ? stamped : lastRound + 1;
    lastRound = round;
    const turnId = isTurnId(user.turnId) ? user.turnId
      : isTurnId(assistant.turnId) ? assistant.turnId
      : `w1:turn:${user.id!.slice('w1:message:'.length)}`;
    if (user.round !== round) { user.round = round; changed++; }
    if (assistant.round !== round) { assistant.round = round; changed++; }
    if (user.turnId !== turnId) { user.turnId = turnId; changed++; }
    if (assistant.turnId !== turnId) { assistant.turnId = turnId; changed++; }
  }
  return changed;
}

/**
 * 删消息（读档过滤/导入过滤/迁移隔离）后重映射下标型引用：
 * 摘要键与记录内 assistantIndex、timeline.boundary、ledger.checkedFromTurn、
 * event/ledger 的 turn、messageOrigin.index 一律按被删位置平移；
 * 被删消息自身的摘要直接删键（指纹无从核对，不留半错位）；
 * event 的 turn 指向被删消息时标 interrupted（事实保留、地址失效明说）。
 * round/id/turnId 盖章字段不动——稳定地址正是为此存在。
 */
export function remapAfterMessageRemoval(st: GameState, removed: ReadonlySet<number>): void {
  if (!removed.size) return;
  const sorted = [...removed].sort((a, b) => a - b);
  const shift = (index: number) => sorted.filter(r => r < index).length;
  const shiftInclusive = (index: number) => sorted.filter(r => r <= index).length;
  if (st.historySummaries) {
    const next: NonNullable<GameState['historySummaries']> = {};
    for (const [k, record] of Object.entries(st.historySummaries)) {
      const index = Number(k);
      if (!Number.isSafeInteger(index) || removed.has(index)) continue;
      const moved = index - shift(index);
      next[moved] = record && typeof record === 'object'
        ? { ...record, assistantIndex: moved } : record;
    }
    st.historySummaries = next;
  }
  if (st.timeline && typeof st.timeline.boundary === 'number') {
    st.timeline.boundary -= shiftInclusive(st.timeline.boundary);
  }
  if (st.ledger && typeof st.ledger.checkedFromTurn === 'number') {
    st.ledger.checkedFromTurn -= shift(st.ledger.checkedFromTurn);
  }
  for (const e of st.eventLog?.events ?? []) {
    if (typeof e.turn !== 'number') continue;
    if (removed.has(e.turn)) { e.interrupted = true; e.turn -= shiftInclusive(e.turn); }
    else e.turn -= shift(e.turn);
  }
  for (const e of st.ledger?.entries ?? []) {
    if (typeof e.turn === 'number') e.turn -= shiftInclusive(e.turn);
  }
  if (st.messageOrigin && typeof st.messageOrigin.index === 'number'
    && st.messageOrigin.index >= 0) {
    // 被删的正是版本消息本身：index 置 -1 标失效（锚点保留认组，
    // 定位只许按 turnId 找），不许顺移指向下一条冒充版本。
    if (removed.has(st.messageOrigin.index)) st.messageOrigin.index = -1;
    else st.messageOrigin.index -= shift(st.messageOrigin.index);
  }
}
