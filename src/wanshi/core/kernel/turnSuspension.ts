// v1.3.95 第 15 项：整轮挂起 + 同 ID 恢复（Codex session/turn_suspension.rs
// 与 session/daemon_recovery.rs 的移植）。
// visibilityPause 只保内存暂停，刷新/杀进程后轮就没了。挂起先 flush（落盘）
// 再取消，未认领的输入存下来，供新 worker 按同一 turn ID 恢复。按 Codex
// 的机制搬：
// - 挂起先 flush 再取消：flush 失败就不取消、不报成功，原轮继续跑
//   （Codex：“flush before canceling execution so a persistence failure
//   leaves the original turn running”）；
// - flush 后重查一次轮还在不在、还是不是同一类轮，再取走（flush 期间轮
//   可能已结束或换了）；
// - 挂起的轮不发终结事件（Codex：正常停机会记一条终结 turn 事件，阻止
//   另一个 worker 按原 ID 恢复；挂起时取消任务但不记那条事件）；
// - 未认领的初始输入记下来（Codex record_pending_initial_input），供新
//   worker 恢复；其他待处理输入与交互等待者只尽力交接；
// - 恢复只认同一 turn ID（Codex interrupted_turn 只认 Regular 轮、
//   输入已记录、未取消），已执行过的工具调用 ID 记在记录里，恢复后不再
//   重调（回放幂等）；
// - 恢复后原记录即转移所有权，新 worker 接手后清掉，不许两个 worker
//   同时写同一轮。
// 映射到我们的形状：turn ID 就是引擎尝试的 reqId；flush 是会话日志与
// 内核日志落盘（浏览器适配器本身就是同步写 localStorage）；挂起记录存在
// 独立键 wanshi.pending-retry.v1，不进游戏存档；恢复是新开一次尝试，
// 用同一 turnId + 同一份玩家输入，已执行过的工具调用跳过并给模型一句
// “已执行过、不再重调、先核对再定”的回执。

import { SUSPENDED_TURN_KEY, PENDING_RETRY_KEY, SUSPEND_RESUME_KEY } from '../../text/storageKeys';
import type { StorageLike } from './adapters/browserEventStore';

/** 挂起记录的版本（记录格式变了就升版，旧版读到直接不认）。 */
export const SUSPENDED_TURN_VERSION = 1;

/** 挂起原因：切后台/刷新/关页时挂起，或手动挂起。 */
export type SuspendReason = 'pagehide' | 'manual';

const PREVIEW_LIMIT = 4000;
export type SuspendedProsePreview = { text: string; clipped: boolean };
/** Accept only the application's visible prose projection, not a provider frame. */
export function boundedSuspendedProse(visible: string): SuspendedProsePreview | undefined {
  const text = visible.trim();
  if (text) return { text: text.slice(0, PREVIEW_LIMIT).replace(/[\uD800-\uDBFF]$/, ''), clipped: text.length > PREVIEW_LIMIT };
}

/** 一条被挂起的轮：新 worker 按同一 turnId 恢复它的全部输入。 */
export interface SuspendedTurn {
  version: typeof SUSPENDED_TURN_VERSION;
  /** 与挂起前那次尝试相同的 turn ID（引擎 reqId）。 */
  turnId: string;
  /** 存档槽（只许同一槽恢复）。 */
  slotId: string;
  /** 挂起时间（ISO 字符串，只做展示与排查）。 */
  savedAt: string;
  reason: SuspendReason;
  /** 本轮的玩家输入原文（挂起时还没认领、或正在跑的那份）。 */
  inputText: string;
  /** Legacy diagnostic or explicit Stop receipt; new pagehide records omit provider frames. */
  sampledProse: string;
  /** Read-only UI witness; never replayed, carried into a prompt, or published as story. */
  prosePreview?: SuspendedProsePreview;
  /** 挂起前已执行过的工具调用 ID（恢复后不再重调）。 */
  executedCallIds: string[];
  /** 没被本轮认领的输入（收件箱 next-turn 里剩下的玩家输入原文）。 */
  unclaimedInputs: string[];
  /** 挂起时跑到的圈号。 */
  step: number;
  /** Optional witness, never authority. Older records remain readable but cannot issue a request. */
  retryHead?: { savedAt: string; branch: string; revision: number; count: number; silent: boolean };
}

/** 拼一条挂起记录（纯函数；缺 turnId/slotId/输入时直接抛错，不造记录）。 */
export function buildSuspendedTurn(input: {
  turnId: string;
  slotId: string;
  reason: SuspendReason;
  inputText: string;
  sampledProse?: string;
  executedCallIds?: readonly string[];
  unclaimedInputs?: readonly string[];
  step?: number;
}): SuspendedTurn {
  if (!input.turnId) throw new Error('suspended turn requires a turnId');
  if (!input.slotId) throw new Error('suspended turn requires a slotId');
  if (!input.inputText) throw new Error('suspended turn requires inputText');
  return {
    version: SUSPENDED_TURN_VERSION,
    turnId: input.turnId,
    slotId: input.slotId,
    savedAt: new Date().toISOString(),
    reason: input.reason,
    inputText: input.inputText,
    sampledProse: input.sampledProse ?? '',
    executedCallIds: [...(input.executedCallIds ?? [])],
    unclaimedInputs: [...(input.unclaimedInputs ?? [])],
    step: input.step ?? 0,
  };
}

function resolveStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const ls = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
  } catch { /* 取不到就当没有挂起记录 */ }
  return null;
}

// Deliberately do not migrate, consume, or arm a legacy record.
export function hasLegacySuspendedTurn(slot: string): boolean {
  try {
    const old = JSON.parse(resolveStorage()?.getItem(SUSPENDED_TURN_KEY) || 'null');
    return old?.version === 1 && old.slotId === slot && !!old.turnId;
  } catch { return false; }
}

/** 存一条挂起记录（同步写盘；同一时间只留一条，新记录覆盖旧记录）。 */
export function saveSuspendedTurn(record: SuspendedTurn, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(PENDING_RETRY_KEY, JSON.stringify(record));
  } catch {
    // Keep retry guidance before optional display data when storage is full.
    // Manual Stop has its own existing bounded checkpoint in sessionStorage.
    try {
      const { prosePreview: _discard, ...base } = record;
      const slim = { ...base, sampledProse: typeof base.sampledProse === 'string' ? base.sampledProse.slice(-4000) : base.sampledProse };
      store.setItem(PENDING_RETRY_KEY, JSON.stringify(slim));
    } catch { /* no writable storage; no unverified preview or automatic resend */ }
  }
}

/** 读挂起记录：没有、坏了、版本不对都返回 null，不抛错。 */
export function loadSuspendedTurn(storage?: StorageLike | null): SuspendedTurn | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(PENDING_RETRY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SuspendedTurn>;
    if (parsed?.version !== SUSPENDED_TURN_VERSION) return null;
    if (typeof parsed.turnId !== 'string' || !parsed.turnId) return null;
    if (typeof parsed.slotId !== 'string' || !parsed.slotId) return null;
    if (typeof parsed.inputText !== 'string' || !parsed.inputText) return null;
    const head = parsed.retryHead;
    const retry = parsed.reason === 'pagehide' && parsed.step === 0
      && Array.isArray(parsed.executedCallIds) && !parsed.executedCallIds.length
      && Array.isArray(parsed.unclaimedInputs) && !parsed.unclaimedInputs.length
      && head && typeof head.savedAt === 'string' && !!head.savedAt && typeof head.branch === 'string'
      && Number.isSafeInteger(head.revision) && Number.isSafeInteger(head.count) && head.count > 0
      && typeof head.silent === 'boolean' && (!head.silent || parsed.inputText === '继续');
    const visible = retry && parsed.prosePreview;
    const prosePreview = visible && typeof visible.text === 'string' && visible.text.trim()
      && visible.text.length <= PREVIEW_LIMIT && typeof visible.clipped === 'boolean'
      ? { text: visible.text, clipped: visible.clipped } : undefined;
    return {
      version: SUSPENDED_TURN_VERSION,
      turnId: parsed.turnId,
      slotId: parsed.slotId,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      reason: parsed.reason === 'manual' ? 'manual' : 'pagehide',
      inputText: parsed.inputText,
      sampledProse: typeof parsed.sampledProse === 'string' ? parsed.sampledProse : '',
      executedCallIds: Array.isArray(parsed.executedCallIds)
        ? parsed.executedCallIds.filter((id): id is string => typeof id === 'string') : [],
      unclaimedInputs: Array.isArray(parsed.unclaimedInputs)
        ? parsed.unclaimedInputs.filter((text): text is string => typeof text === 'string') : [],
      step: typeof parsed.step === 'number' ? parsed.step : 0,
      ...(retry ? { retryHead: head } : {}),
      ...(prosePreview ? { prosePreview } : {}),
    };
  } catch {
    return null;
  }
}

/** 清掉挂起记录（恢复接手后调，同一轮只许一个 worker 拥有）。 */
export function clearSuspendedTurn(storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  store.removeItem(PENDING_RETRY_KEY);
}

/**
 * v1.3.96：挂起轮次自动恢复的开关。没存过 = 开（v1.3.95 现状不动）；
 * 只认 '0' 为关，其他值都当开。开关只管“恢复”，不管“挂起”。
 */
export function isSuspendResumeEnabled(storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return true;
  try {
    return store.getItem(SUSPEND_RESUME_KEY) !== '0';
  } catch {
    return true;
  }
}

/** 写自动恢复开关（'1' 开 / '0' 关，立即落盘）。 */
export function setSuspendResumeEnabled(enabled: boolean, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(SUSPEND_RESUME_KEY, enabled ? '1' : '0');
  } catch { /* 写不进去就当没存过，下次读回默认开 */ }
}

/** 挂起宿主：引擎提供的三步（flush → 快照 → 取消）。 */
export interface TurnSuspensionHost {
  /** 先落盘（会话日志 + 内核日志）；抛错就当 flush 失败。 */
  flush: () => void;
  /** 挂起那一刻的轮快照（turnId、输入、已采正文、已执行调用、未认领输入）。 */
  snapshot: () => SuspendedTurn;
  /** 取消执行（不发终结事件）；挂起后原轮不再写日志。 */
  cancel: () => void;
}

export type SuspendTurnOutcome =
  | { status: 'suspended'; turnId: string }
  | { status: 'flush-failed'; error: string };

/**
 * 挂起一轮（Codex suspend_turn_and_shutdown 的顺序口径）：
 * 先 flush，flush 失败就不取消、不存记录，原轮继续跑；
 * flush 成了才存记录、再取消。调用方在 cancel 里负责“不发终结事件”。
 * @param storage 挂起记录的存储（不传用全局 localStorage；测试传内存存储）。
 */
export function suspendTurn(host: TurnSuspensionHost, storage?: StorageLike | null): SuspendTurnOutcome {
  try {
    host.flush();
  } catch (err) {
    return { status: 'flush-failed', error: String((err as Error)?.message ?? err) };
  }
  const record = host.snapshot();
  saveSuspendedTurn(record, storage);
  host.cancel();
  return { status: 'suspended', turnId: record.turnId };
}

export type RecoverSuspendedTurnOutcome =
  | { status: 'ok'; record: SuspendedTurn }
  | { status: 'not-found' }
  | { status: 'mismatch'; reason: string };

/**
 * 按同一 turn ID 恢复（Codex interrupted_turn / daemon_recovery 的查核口径）：
 * 没有记录报 not-found；turnId 或 slotId 对不上报 mismatch，不认领。
 * 认领成功的调用方要接着清掉记录（所有权转移），再按 record 里的输入重开一轮。
 */
export function recoverSuspendedTurn(
  turnId: string,
  slotId: string,
  storage?: StorageLike | null,
): RecoverSuspendedTurnOutcome {
  const record = loadSuspendedTurn(storage);
  if (!record) return { status: 'not-found' };
  if (record.turnId !== turnId) return { status: 'mismatch', reason: `turnId mismatch: ${record.turnId} !== ${turnId}` };
  if (record.slotId !== slotId) return { status: 'mismatch', reason: `slotId mismatch: ${record.slotId} !== ${slotId}` };
  return { status: 'ok', record };
}

/**
 * 恢复用的启动参数（Codex recovered_turn_start_options 的游戏版）：
 * 同一 turnId + 同一份玩家输入 + 已执行过的调用 ID（恢复后跳过重调）。
 */
export function resumeTurnOptions(record: SuspendedTurn): {
  turnId: string;
  inputText: string;
  sampledProse: string;
  executedCallIds: readonly string[];
  unclaimedInputs: readonly string[];
} {
  return {
    turnId: record.turnId,
    inputText: record.inputText,
    sampledProse: record.sampledProse,
    executedCallIds: [...record.executedCallIds],
    unclaimedInputs: [...record.unclaimedInputs],
  };
}

/**
 * P1-1：启动时按“当前槽有没有挂起记录”决定要不要接回挂起轮。
 * 这段判定必须在异步 boot 完成、state 与当前槽都就位之后调用；
 * 旧接线在 onMounted 里同步读 state.messages，bootSaves 还没回来，恒判 false。
 * 返回是否真的发起了恢复，供启动流程与测试断言（同一槽只接一次）。
 */
export interface SuspendedTurnResumer<TState> {
  resumeSuspendedTurn(state: TState, slotId: string): unknown;
}

export function resumeSuspendedTurnForSlot<TState>(
  engine: SuspendedTurnResumer<TState>,
  state: TState,
  slotId: string | undefined,
  record: SuspendedTurn | null = loadSuspendedTurn(),
): boolean {
  if (!slotId || !record || record.slotId !== slotId) return false;
  void engine.resumeSuspendedTurn(state, slotId);
  return true;
}
