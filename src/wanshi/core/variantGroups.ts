import type { GameState } from '../types';
import { sha256 } from './random/sha256';

/**
 * 版本组身份（锚点优先、旧下标闭包回退）：
 * - 版本是整槽 fork。重生成/编辑 user 时新消息 turnId 是新 mint 的，
 *   round 有空号时也不复用，message id 每版都换——三者单独都认不全，
 *   必须靠 fork 时落盘的 anchorTurnId（源消息 turnId，同轮嵌套 fork
 *   继承旧锚点，删中间槽不断链）。
 * - 旧档无锚点：走旧 messageOrigin{parent,index} 传递闭包，行为不变。
 * - 候选槽必须真能定位到该角色的版本消息才入组（删了版本消息的槽、
 *   origin 指向下一条的槽不冒充版本）。
 */

export interface VariantSlotLike {
  id: string;
  state?: GameState | null;
}

const isAnchor = (v: unknown): v is string =>
  typeof v === 'string' && /^w1:turn:[0-9a-f-]{36}$/i.test(v);

/** fork 时算锚点：同轮嵌套 fork 继承源槽旧锚点，否则源消息 turnId。 */
export function forkAnchorTurnId(source: GameState, index: number): string | undefined {
  const msg = source.messages[index];
  const origin = source.messageOrigin;
  if (origin && isAnchor(origin.anchorTurnId)
    && (origin.index === index
      || (origin.index >= 0 && source.messages[origin.index]?.turnId !== undefined
        && source.messages[origin.index]?.turnId === msg?.turnId))) {
    return origin.anchorTurnId;
  }
  return isAnchor(msg?.turnId) ? msg.turnId : undefined;
}

function activeAnchor(active: VariantSlotLike, index: number): string | undefined {
  const st = active.state;
  const msg = st?.messages[index];
  if (!st || !msg) return undefined;
  const origin = st.messageOrigin;
  if (origin && isAnchor(origin.anchorTurnId)
    && (Math.abs(origin.index - index) <= 1 || origin.index < 0
      || st.messages[origin.index]?.turnId === msg.turnId)) {
    return origin.anchorTurnId;
  }
  return isAnchor(msg.turnId) ? msg.turnId : undefined;
}

/**
 * 候选槽里版本消息的下标：先按锚点 turnId+角色找（原版/分支同 id），
 * 再按 origin 位置+相邻偏移（重生成版 turnId 已换、靠位置认；
 * 候选槽删过 fork 点前消息时 origin.index 已平移、位置自洽），
 * 最后回退同下标。定位不到返回 -1。
 */
export function variantMessageIndex(
  slot: VariantSlotLike,
  index: number,
  active: VariantSlotLike,
): number {
  const st = slot.state;
  const activeMsg = active.state?.messages[index];
  if (!st || !activeMsg) return -1;
  const role = activeMsg.role;
  const anchor = activeAnchor(active, index);
  if (anchor) {
    const byTurn = st.messages.findIndex(m => m.turnId === anchor && m.role === role);
    if (byTurn >= 0) return byTurn;
  }
  const origin = st.messageOrigin;
  if (origin && origin.index >= 0) {
    const activeOriginIndex = active.state?.messageOrigin?.index;
    const delta = activeOriginIndex !== undefined && Math.abs(activeOriginIndex - index) <= 1
      ? index - activeOriginIndex : 0;
    const pos = origin.index + delta;
    if (st.messages[pos]?.role === role) return pos;
  }
  return st.messages[index]?.role === role ? index : -1;
}

/** 版本组：锚点组 ∪ 旧闭包组，去重保槽序，只留能定位版本消息的槽。 */
export function variantSlots<T extends VariantSlotLike>(
  slots: readonly T[],
  activeId: string | undefined,
  index: number,
): T[] {
  const active = slots.find(s => s.id === activeId);
  if (!active?.state?.messages[index]) return [];
  const role = active.state.messages[index].role;
  const anchor = activeAnchor(active, index);
  const ids = new Set<string>([active.id]);
  // 旧闭包（旧档无锚点行为不变）
  for (let j = 0; j < slots.length; j++) {
    const size = ids.size;
    for (const s of slots) {
      const link = s.state?.messageOrigin;
      if (link?.index === index && (ids.has(s.id) || ids.has(link.parent))) {
        ids.add(s.id); ids.add(link.parent);
      }
    }
    if (ids.size === size) break;
  }
  // 锚点组：带同锚点的 fork 槽 + 含锚点轮消息的原版槽
  // （origin 在本轮之后的是续写后代，含同轮消息但不是版本，排除）。
  if (anchor) {
    for (const s of slots) {
      const st = s.state;
      if (!st) continue;
      if (st.messageOrigin?.anchorTurnId === anchor) { ids.add(s.id); continue; }
      const originIndex = st.messageOrigin?.index;
      if ((originIndex === undefined || originIndex <= index + 1)
        && st.messages.some(m => m.turnId === anchor && m.role === role)) {
        ids.add(s.id);
      }
    }
  }
  const group = slots.filter(s => ids.has(s.id)
    && variantMessageIndex(s, index, active) >= 0);
  return foldHistoryCopies(group, active.id);
}

/** 历史身份摘要缓存：state 对象 → 长度 → 摘要。模板对每组多次
 * 调 variants()，不能每次全消息算哈希。 */
const digestCache = new WeakMap<GameState, Map<number, string>>();
function historyDigest(st: GameState, n: number): string {
  let byLen = digestCache.get(st);
  if (!byLen) { byLen = new Map(); digestCache.set(st, byLen); }
  const hit = byLen.get(n);
  if (hit) return hit;
  const tuples = st.messages.slice(0, n).map(m =>
    [m.id ?? '', m.turnId ?? '', m.round ?? 0, m.role,
      m.silent ? 1 : 0, m.turnKind ?? '', m.content]);
  const bytes = sha256(new TextEncoder().encode(JSON.stringify(tuples)));
  const digest = [...bytes].map(b => b.toString(16).padStart(2, '0'))
    .join('').slice(0, 32);
  byLen.set(n, digest);
  return digest;
}

/** 折叠存量副本：整历史相同或一者为另一者前缀的槽只留一个
 * 代表（重复导入的逐字副本、祖先快照不计成版本；不删槽，
 * 存档列表里仍可玩，两份续玩分岔后自动恢复计数）。代表优先
 * 当前 active（否则切换器 findIndex 变 -1），位置取首次出现
 * 处保持 x/y 稳定。判据必须是整历史/前缀——按定位消息 id
 * 相同折叠会把重生成 fork 的 user 切换器弄没。 */
function foldHistoryCopies<T extends VariantSlotLike>(
  group: T[], activeId: string,
): T[] {
  if (group.length < 2) return group;
  const sameHistory = (a: GameState, b: GameState): boolean => {
    const n = Math.min(a.messages.length, b.messages.length);
    return historyDigest(a, n) === historyDigest(b, n);
  };
  const kept: T[] = [];
  for (const slot of group) {
    const st = slot.state!;
    const dupIdx = kept.findIndex(k => sameHistory(k.state!, st));
    if (dupIdx < 0) { kept.push(slot); continue; }
    // 代表优先 active：副本是当前槽时换它当代表，位置不变。
    if (slot.id === activeId) kept[dupIdx] = slot;
  }
  return kept;
}
