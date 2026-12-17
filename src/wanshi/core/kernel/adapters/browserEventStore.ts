// Agent 内核 Stage 1：事件日志的浏览器适配器（localStorage）
// 内核日志用独立键 wanshi.kernel-log.v1，与游戏存档的 eventLog.events 分开。
// 容量上限：最多 2000 条事件、100 个尝试；满了先清最旧的已完成尝试，
// 再清最旧的单条事件（当前尝试的 attempt-start 永远保留）；清过就记 pruned，
// 界面据此提示“诊断记录不完整”，已成功写入的游戏存档不受影响。
// localStorage 写满时 append 记 error、不抛错，游戏照常跑。

import { KERNEL_LOG_KEY } from '../../../text/storageKeys';
import { deriveAttemptSummaries, deriveAttemptSummariesPage, type AttemptSummaryPage } from '../sessionLog';
import { repairKernelEvents } from '../crashTailRepair';
import { loadSuspendedTurn } from '../turnSuspension';
import { type KernelEvent } from '../events';

export interface AttemptSummary {
  slotId: string;
  attemptId: string;
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'completed' | 'interrupted';
  endReason: string | null;
  steps: number;
  toolCalls: number;
  saved: boolean;
  lastPlanLabel: string | null;
}

export interface StoreHealth {
  ok: boolean;
  error?: string;
  pruned: boolean;
  /** REPORT-265：容量清理累计计数，只报数；无清理不带字段，旧档无计数不猜。 */
  prunedAttempts?: number;
  prunedEvents?: number;
}

export interface EventStore {
  append(event: KernelEvent): Promise<void>;
  read(slotId: string, attemptId: string): Promise<readonly KernelEvent[]>;
  listRecent(limit: number): Promise<readonly AttemptSummary[]>;
  /** REPORT-265：带 total/omitted 的分页，shown+omitted=total。 */
  listRecentPage?(limit: number): Promise<AttemptSummaryPage>;
  /** 批 C（v1.3.59）：读全部已存事件（供 sessionLog 派生视图用，不改存储内容）。 */
  readAll(): Promise<readonly KernelEvent[]>;
  /** 批 C（v1.3.59）：当前尝试的标记（running 与 interrupted 的分界）。 */
  currentAttemptId(): string | null;
  markCurrent?(attemptId: string): void;
  clearCurrent?(attemptId: string): void;
  health(): StoreHealth;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const MAX_EVENTS = 2000;
const MAX_ATTEMPTS = 100;

interface StoredLog {
  version: 1;
  currentAttemptId: string | null;
  events: KernelEvent[];
  prunedAttempts?: number;
  prunedEvents?: number;
}

function validCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
  removeItem(key: string): void { this.map.delete(key); }
}

function resolveStorage(provided?: StorageLike | null): StorageLike {
  if (provided) return provided;
  try {
    const ls = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
  } catch { /* 取不到就走内存 */ }
  return new MemoryStorage();
}

export function createBrowserEventStore(provided?: StorageLike | null): EventStore {
  const storage = resolveStorage(provided);
  let events: KernelEvent[] = [];
  let currentAttemptId: string | null = null;
  let health: StoreHealth = { ok: true, pruned: false };
  let prunedAttempts = 0;
  let prunedEvents = 0;

  const persist = (): void => {
    try {
      storage.setItem(KERNEL_LOG_KEY, JSON.stringify({
        version: 1, currentAttemptId, events,
        ...(prunedAttempts > 0 ? { prunedAttempts } : {}),
        ...(prunedEvents > 0 ? { prunedEvents } : {}),
      } satisfies StoredLog));
    } catch (err) {
      health = { ...health, ok: false, error: String((err as Error)?.message ?? err) };
    }
  };

  // 读盘：坏了就从空开始，并记 error（不影响游戏）。
  try {
    const raw = storage.getItem(KERNEL_LOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredLog>;
      if (parsed && Array.isArray(parsed.events)) {
        events = parsed.events.filter(e => e && typeof e.attemptId === 'string' && typeof e.type === 'string');
        currentAttemptId = typeof parsed.currentAttemptId === 'string' ? parsed.currentAttemptId : null;
        prunedAttempts = validCount(parsed.prunedAttempts);
        prunedEvents = validCount(parsed.prunedEvents);
        if (prunedAttempts > 0 || prunedEvents > 0) health = { ...health, pruned: true };
        // 上次刷新/崩溃时正在跑的尝试：没有 end 事件，算中断，清掉当前标记。
        if (currentAttemptId && !events.some(e => e.attemptId === currentAttemptId && e.type === 'attempt-end')) {
          currentAttemptId = null;
        }
        // v1.3.95 第 13 项：崩溃尾修复——重读时自愈：未闭合的尝试补合成
        // tool-result + step-end + attempt-end，再落盘一次。已闭合的日志不动，
        // 修复幂等（补过的第二次不再补）；合成结果标 synthetic，不进结算、不计调用数。
        // 第 15 项：正被挂起的轮跳过（不发终结事件，留给新 worker 按同一 turnId 恢复）。
        const suspended = loadSuspendedTurn(storage);
        const repaired = repairKernelEvents(events, suspended ? { skipAttemptIds: [suspended.turnId] } : undefined);
        if (repaired.length !== events.length) {
          events = repaired;
          persist();
        }
      }
    }
  } catch (err) {
    health = { ok: false, error: String((err as Error)?.message ?? err), pruned: false };
    events = [];
    currentAttemptId = null;
  }

  const prune = (): void => {
    let dropped = false;
    const attemptIds = [...new Set(events.map(e => e.attemptId))];
    while ((events.length > MAX_EVENTS || attemptIds.length > MAX_ATTEMPTS) && events.length > 0) {
      // 先清最旧的已完成尝试（整批清，不断配对）。
      const completedId = attemptIds.find(id =>
        id !== currentAttemptId && events.some(e => e.attemptId === id && e.type === 'attempt-end'));
      if (completedId) {
        prunedEvents += events.filter(e => e.attemptId === completedId).length;
        prunedAttempts += 1;
        events = events.filter(e => e.attemptId !== completedId);
        attemptIds.splice(attemptIds.indexOf(completedId), 1);
        dropped = true;
        continue;
      }
      // 没有可整批清的：清最旧的一条（当前尝试的 attempt-start 除外）。
      const idx = events.findIndex(e => !(e.attemptId === currentAttemptId && e.type === 'attempt-start'));
      if (idx < 0) break;
      const removed = events[idx];
      events.splice(idx, 1);
      prunedEvents += 1;
      if (!events.some(e => e.attemptId === removed.attemptId)) {
        prunedAttempts += 1;
        const at = attemptIds.indexOf(removed.attemptId);
        if (at >= 0) attemptIds.splice(at, 1);
      }
      dropped = true;
    }
    if (dropped) health = { ...health, pruned: true };
  };

  return {
    async append(event: KernelEvent): Promise<void> {
      events.push(event);
      prune();
      persist();
    },
    async read(slotId: string, attemptId: string): Promise<readonly KernelEvent[]> {
      return events.filter(e => e.slotId === slotId && e.attemptId === attemptId).sort((a, b) => a.seq - b.seq);
    },
    async listRecent(limit: number): Promise<readonly AttemptSummary[]> {
      // 批 C（v1.3.59）：派生唯一事实来源是 sessionLog 的折叠；存储层只提供原始事件。
      return deriveAttemptSummaries(events, currentAttemptId, limit);
    },
    async listRecentPage(limit: number): Promise<AttemptSummaryPage> {
      return deriveAttemptSummariesPage(events, currentAttemptId, limit);
    },
    async readAll(): Promise<readonly KernelEvent[]> {
      return [...events];
    },
    currentAttemptId(): string | null {
      return currentAttemptId;
    },
    markCurrent(attemptId: string): void {
      currentAttemptId = attemptId;
      persist();
    },
    clearCurrent(attemptId: string): void {
      if (currentAttemptId === attemptId) {
        currentAttemptId = null;
        persist();
      }
    },
    health(): StoreHealth {
      return {
        ...health,
        ...(prunedAttempts > 0 ? { prunedAttempts } : {}),
        ...(prunedEvents > 0 ? { prunedEvents } : {}),
      };
    },
  };
}

/** 引擎与界面共用的单例。 */
export const kernelEventStore = createBrowserEventStore();
