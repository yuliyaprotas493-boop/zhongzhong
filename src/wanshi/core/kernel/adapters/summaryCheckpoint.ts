// 压缩检查点 v3：身份是被覆盖消息的内容指纹序列，不是派生 history 的相对下标。
// 派生 history 每轮滑动（24 条窗）、删覆盖轮，相对下标跨轮必然对不上，
// 旧版因此每轮重复付费摘要、压好的结果又被丢弃。v3 按指纹对齐：
// 当前 history 前缀与指纹序列的后缀逐条相等（窗口滑动后剩下的尾部），
// 或与指纹序列前缀相等（还没滑出），都算命中，end 为当前前缀长度。
// 模型不参与身份：换模型不破坏存档事实；genre 仍校验。
// 坏检查点（对不齐/摘要无效）由调用方 fresh 回退并覆盖，不形成永久失败循环。
// 焦点参与身份（只存哈希不存原文）：改了重点保留，旧摘要没按新焦点生成，不得复用；
// 旧存量无 focus 字段是未知而非空焦点，一律不命中，一次性后台重压。
// 指纹走同步纯 TS SHA-256（与 SubtleCrypto 同算法同结果），非安全上下文无 subtle 也能用。
import { sha256 } from '../../random/sha256';
export interface SummaryCheckpoint {
  end: number;
  summary: string;
  replacedChars: number;
  genre: string | undefined;
  focus: string;
  storedEnd?: number;
  orphan?: boolean;
}
export interface CheckpointMessageIdentity { id?: string; round?: number }
interface StoredCheckpoint {
  genre: string | undefined;
  summary: string;
  replacedChars: number;
  fingerprints: string[];
  focus?: string;
  focusHash?: string;
  coveredIds?: string[];
  coveredThroughRound?: number;
}
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
function fingerprint(message: object): string {
  return hex(sha256(new TextEncoder().encode(JSON.stringify(message))));
}
function prefixDigest(history: object[], end: number): string {
  return hex(sha256(new TextEncoder().encode(JSON.stringify(history.slice(0, end)))));
}
/** 与 engine 摘要提示词同口径：焦点先 trim 再截 500 字，超出部分本就不进提示词，不进身份。 */
export function normalizeCompactionFocus(focus?: string | null): string {
  return typeof focus === 'string' ? focus.trim().slice(0, 500) : '';
}
const focusHash = (focus?: string | null) => hex(sha256(new TextEncoder().encode(normalizeCompactionFocus(focus))));
const storageKey = (slot: string) => 'wanshi.compaction.v3.' + slot;
const legacyKey = (slot: string) => 'wanshi.compaction.v2.' + slot;
export function readCheckpointRaw(slot: string): string | null {
  try { return localStorage.getItem(storageKey(slot)) ?? localStorage.getItem(legacyKey(slot)); }
  catch { return null; }
}
export async function loadCheckpoint(
  slot: string,
  _model: string,
  genre: string | undefined,
  history: object[],
  maxEnd: number,
  focus?: string,
  identity?: CheckpointMessageIdentity[],
  allMessageIds?: ReadonlySet<string>,
): Promise<SummaryCheckpoint | null> {
  try {
    const raw = localStorage.getItem(storageKey(slot));
    if (raw) {
      const item = JSON.parse(raw) as StoredCheckpoint;
      if (!item || item.genre !== genre || (typeof item.focusHash === 'string' ? item.focusHash !== focusHash(focus) : typeof item.focus !== 'string' || normalizeCompactionFocus(item.focus) !== normalizeCompactionFocus(focus)) || typeof item.summary !== 'string' || !item.summary.trim()
        || !Array.isArray(item.fingerprints) || !item.fingerprints.length
        || !Number.isSafeInteger(item.replacedChars) || item.replacedChars <= 0) return null;
      const limit = Math.min(maxEnd, history.length);
      if (limit <= 0) return null;
      const current: string[] = [];
      for (let i = 0; i < limit; i++) current.push(fingerprint(history[i]));
      const stored = item.fingerprints;
      let best = 0;
      for (let k = Math.min(limit, stored.length); k >= 1; k--) {
        const suffix = stored.slice(stored.length - k);
        if (suffix.every((fp, i) => fp === current[i])) { best = k; break; }
        const prefix = stored.slice(0, k);
        if (prefix.every((fp, i) => fp === current[i])) { best = k; break; }
      }
      if (!best) {
        // 孤儿兜底必须证明：覆盖消息仍全部在档、且当前窗头轮号已越过覆盖末轮。
        // 证明不了（编辑/删除/旧存量无身份）就丢弃，防已删剧情复活。
        const headRound = identity?.[0]?.round;
        const coveredIds = Array.isArray(item.coveredIds) ? item.coveredIds.filter(x => typeof x === 'string' && x) : [];
        if (coveredIds.length && allMessageIds && coveredIds.every(id => allMessageIds.has(id))
          && typeof item.coveredThroughRound === 'number' && typeof headRound === 'number'
          && headRound > item.coveredThroughRound) {
          return { end: 0, summary: item.summary, replacedChars: item.replacedChars, genre, focus: normalizeCompactionFocus(focus), storedEnd: stored.length, orphan: true };
        }
        return null;
      }
      return { end: best, summary: item.summary, replacedChars: item.replacedChars, genre, focus: normalizeCompactionFocus(focus), storedEnd: stored.length };
    }
    const legacyRaw = localStorage.getItem(legacyKey(slot));
    if (!legacyRaw) return null;
    const item = JSON.parse(legacyRaw);
    if (!item || item.genre !== genre || normalizeCompactionFocus(focus) !== '' || typeof item.summary !== 'string' || !item.summary.trim()
      || !Number.isSafeInteger(item.end) || item.end <= 0 || item.end > maxEnd) return null;
    if (item.digest !== prefixDigest(history, item.end)) return null;
    const replacedChars = (history as { content?: unknown }[]).slice(0, item.end)
      .reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    return { end: item.end, summary: item.summary, replacedChars, genre, focus: '' };
  } catch { return null; }
}
export async function saveCheckpoint(
  slot: string,
  _model: string,
  genre: string | undefined,
  history: object[],
  end: number,
  summary: string,
  expectedRaw?: string | null,
  focus?: string,
  identity?: CheckpointMessageIdentity[],
): Promise<boolean> {
  try {
    const fingerprints: string[] = [];
    for (let i = 0; i < end; i++) fingerprints.push(fingerprint(history[i]));
    const replacedChars = (history as { content?: unknown }[]).slice(0, end)
      .reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    const covered = (identity ?? []).slice(0, end);
    const coveredIds = covered.map(x => x.id).filter((x): x is string => typeof x === 'string' && !!x);
    const coveredThroughRound = [...covered].reverse().find(x => typeof x.round === 'number')?.round;
    const checkpoint: StoredCheckpoint = { genre, summary, replacedChars, fingerprints, focusHash: focusHash(focus),
      ...(coveredIds.length === end ? { coveredIds } : {}),
      ...(typeof coveredThroughRound === 'number' ? { coveredThroughRound } : {}) };
    // CAS 检查与写入同一同步段：他标签无法在检查与 setItem 之间插入。
    if (expectedRaw !== undefined && readCheckpointRaw(slot) !== expectedRaw) return false;
    localStorage.setItem(storageKey(slot), JSON.stringify(checkpoint));
    localStorage.removeItem(legacyKey(slot));
    clearCompactionFailure(slot);
    return true;
  } catch { return false; }
}


/**
 * 现压失败负缓存：同一槽、同一模型、同一 genre/焦点、同一可压前缀刚失败过，
 * 短期内不再重复付费现压。身份是槽+模型+接口+genre+焦点+预算档，
 * 不绑滑动的历史前缀（绑了跨轮永不命中）；换模型/接口/焦点/预算档失效。退避 5 分钟起、每次翻倍、上限 1 小时；
 * 成功保存 checkpoint 时清除。只挡 fresh 现压，不挡 checkpoint 复用。
 */
const failureKey = (slot: string) => 'wanshi.compaction.fail.v1.' + slot;
interface StoredCompactionFailure {
  identity: string;
  reason: string;
  attempts: number;
  retryAfter: number;
}
export interface CompactionFailureIdentity {
  model: string;
  genre: string | undefined;
  focus?: string;
  /** 接口地址（只进哈希）：同名模型换接口不该被旧接口的失败挡住。 */
  endpoint?: string;
  /** 触发线/预算档：改档后 no-shrink/not-admitted 可能变好，放行重试。 */
  thresholdChars?: number;
  limit?: number;
}
function failureIdentity(input: CompactionFailureIdentity): string {
  // 不绑历史前缀：history 是滑动窗、每轮必变，绑了负缓存跨轮永不命中。
  // TTL 退避才是失效机制；历史增长不改变「这模型写不出合格摘要」的事实。
  return hex(sha256(new TextEncoder().encode(JSON.stringify({
    model: input.model, genre: input.genre ?? null,
    focus: normalizeCompactionFocus(input.focus),
    endpoint: input.endpoint ?? '', thresholdChars: input.thresholdChars ?? null, limit: input.limit ?? null,
  }))));
}
function readFailure(slot: string): StoredCompactionFailure | null {
  try {
    const raw = localStorage.getItem(failureKey(slot));
    if (!raw) return null;
    const item = JSON.parse(raw) as StoredCompactionFailure;
    if (!item || typeof item.identity !== 'string' || typeof item.reason !== 'string'
      || !Number.isSafeInteger(item.attempts) || item.attempts < 1
      || !Number.isFinite(item.retryAfter)) return null;
    return item;
  } catch { return null; }
}
/** 负缓存仍生效时返回剩余毫秒，否则 0（过期/身份不符都放行）。 */
export function compactionFailureRetryAfterMs(slot: string, input: CompactionFailureIdentity, now = Date.now()): number {
  const item = readFailure(slot);
  if (!item || item.identity !== failureIdentity(input)) return 0;
  return Math.max(0, item.retryAfter - now);
}
export function recordCompactionFailure(slot: string, input: CompactionFailureIdentity, reason: string, now = Date.now()): void {
  try {
    const identity = failureIdentity(input);
    const prior = readFailure(slot);
    const attempts = prior && prior.identity === identity ? prior.attempts + 1 : 1;
    const backoff = Math.min(3_600_000, 300_000 * 2 ** (attempts - 1));
    const item: StoredCompactionFailure = { identity, reason, attempts, retryAfter: now + backoff };
    localStorage.setItem(failureKey(slot), JSON.stringify(item));
  } catch { /* 负缓存写不下只损失省钱，不影响游戏 */ }
}
export function clearCompactionFailure(slot: string): void {
  try { localStorage.removeItem(failureKey(slot)); } catch { /* 同上 */ }
}

/**
 * 后台压缩 per-slot 互斥：同标签页跨 attempt/跨 Engine 实例靠模块级登记表，
 * 跨标签页靠 Web Locks（ifAvailable，拿不到就跳过本轮后台压缩，不阻塞正文）。
 * 锁只罩后台现压；同步 checkpoint 复用是只读本地，不进锁。
 * 释放幂等：任务抛错/取消也释放，登记表不留僵尸。
 */
const backgroundSlots = new Map<string, symbol>();
export interface CompactionSlotLease { release: () => void }
export async function acquireBackgroundCompactionSlot(slot: string): Promise<CompactionSlotLease | null> {
  if (!slot || backgroundSlots.has(slot)) return null;
  const token = Symbol(slot);
  backgroundSlots.set(slot, token);
  const releaseLocal = () => { if (backgroundSlots.get(slot) === token) backgroundSlots.delete(slot); };
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager } | undefined)?.locks;
  if (!locks || typeof locks.request !== 'function') {
    return { release: releaseLocal };
  }
  let releaseWebLock: (() => void) | null = null;
  let granted = false;
  try {
    const held = new Promise<void>(resolve => { releaseWebLock = resolve; });
    await new Promise<void>((resolve, reject) => {
      void locks.request('wanshi:compaction:' + slot, { ifAvailable: true }, async lock => {
        if (!lock) { resolve(); return; }
        granted = true;
        resolve();
        await held;
      }).catch(reject);
    });
  } catch {
    // Web Locks 本身异常时退回本地登记表，不因锁 API 故障停掉压缩。
    return { release: releaseLocal };
  }
  if (!granted) { releaseLocal(); return null; }
  let released = false;
  return {
    release: () => {
      if (released) return;
      released = true;
      releaseLocal();
      releaseWebLock?.();
    },
  };
}
export function isBackgroundCompactionRunning(slot: string): boolean {
  return backgroundSlots.has(slot);
}
