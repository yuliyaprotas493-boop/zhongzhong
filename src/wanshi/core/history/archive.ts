// 热投影 + 归档：热区只是有上限的缓存，权威历史在归档。
// 裁剪只能发生在归档写成功之后；归档失败整批失败、热区原样保留，绝不静默丢事件。
// 所有持久化经 HistoryTransactionPort 模拟同一事务域；本模块自身不写 IndexedDB、不写存档。
import type { StableId } from '../../types';
import { verifyEventFingerprint, versionKey, type NarrativeEvent } from './event';

/** 热读取投影容量。只限制缓存，不限制历史保留。 */
export const HOT_EVENT_LIMIT = 500;

export interface HotProjection {
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
  readonly revision: number;
  /** 按分支提交顺序升序；最多 HOT_EVENT_LIMIT 条。 */
  readonly events: readonly NarrativeEvent[];
}

export interface ArchivedEvent {
  readonly eventId: StableId;
  readonly version: number;
  readonly key: string;
  readonly branchId: string;
  readonly sequence: number;
  readonly fingerprint: string;
  readonly event: NarrativeEvent;
  /** 旧 eventLog 事件 id（C10 接线回查用）：跨轮修订按它找原事件的最新版本。 */
  readonly legacyId?: string;
}

export interface ArchiveIndex {
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
  readonly revision: number;
  /** 键 = eventId@revision；值保存完整事件版本、索引信息与完整性指纹。 */
  readonly records: Readonly<Record<string, ArchivedEvent>>;
}

/** 一个事务写集：归档新增、热区新投影、共享 revision 必须一起提交。 */
export interface HistoryWriteSet {
  readonly archived: readonly ArchivedEvent[];
  readonly hot: HotProjection;
  readonly revision: number;
}

export interface HistoryCommitReceipt {
  readonly revision: number;
  readonly hotCount: number;
  readonly archivedCount: number;
}

export type HistoryCommitResult =
  | { readonly ok: true; readonly receipt: HistoryCommitReceipt }
  | { readonly ok: false; readonly reason: string };

/** 唯一持久化边界（未来由第 33 模块 execute(batch) 的事务适配器实现）。
 *  只有在归档与热区更新一起落盘后才可返回成功；失败必须不改变任何已提交状态。 */
export interface HistoryTransactionPort {
  commit(writeSet: HistoryWriteSet): Promise<HistoryCommitResult>;
}

export interface HistoryScope {
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
}

export function emptyHotProjection(scope: HistoryScope): HotProjection {
  return { ...scope, revision: 0, events: [] };
}

export function emptyArchiveIndex(scope: HistoryScope): ArchiveIndex {
  return { ...scope, revision: 0, records: {} };
}

function assertScope(a: HistoryScope, b: HistoryScope, label: string): string | null {
  if (a.storeId !== b.storeId || a.slotId !== b.slotId || a.branchId !== b.branchId) return label + ' belongs to a different history scope';
  return null;
}

function eventKey(event: NarrativeEvent): string {
  return versionKey(event.eventId, event.revision);
}

function archivedRecord(event: NarrativeEvent): ArchivedEvent {
  return {
    eventId: event.eventId,
    version: event.revision,
    key: eventKey(event),
    branchId: event.branchId,
    sequence: event.sequence,
    fingerprint: event.fingerprint,
    event,
  };
}

function bySequence(a: NarrativeEvent, b: NarrativeEvent): number {
  return a.sequence - b.sequence;
}

function noopReceipt(hot: HotProjection): HistoryCommitReceipt {
  return { revision: hot.revision, hotCount: hot.events.length, archivedCount: 0 };
}

async function commitSafely(port: HistoryTransactionPort, writeSet: HistoryWriteSet): Promise<HistoryCommitResult> {
  try {
    const result = await port.commit(writeSet);
    if (!result || typeof result.ok !== 'boolean') return { ok: false, reason: 'transaction port returned no result' };
    return result;
  } catch (error) {
    return { ok: false, reason: 'transaction port failed: ' + (error instanceof Error ? error.message : String(error)) };
  }
}

export type HotMutationResult =
  | { readonly ok: true; readonly hot: HotProjection; readonly receipt: HistoryCommitReceipt; readonly archived: readonly ArchivedEvent[] }
  | { readonly ok: false; readonly reason: string; readonly hot: HotProjection };

/** 把一条已封存事件加入热投影；超过上限时先归档最旧的溢出条目，归档成功才裁剪。 */
export async function appendToHot(
  hot: HotProjection,
  event: NarrativeEvent,
  port: HistoryTransactionPort,
  options: { readonly cap?: number; readonly archive?: ArchiveIndex } = {},
): Promise<HotMutationResult> {
  const cap = options.cap ?? HOT_EVENT_LIMIT;
  if (!Number.isSafeInteger(cap) || cap < 1) return { ok: false, reason: 'cap must be a positive integer', hot };
  if (event.branchId !== hot.branchId) return { ok: false, reason: 'event belongs to a different branch', hot };

  const existing = hot.events.find(candidate => eventKey(candidate) === eventKey(event));
  if (existing) {
    if (existing.fingerprint === event.fingerprint) return { ok: true, hot, receipt: noopReceipt(hot), archived: [] };
    return { ok: false, reason: 'same event id and version with different content', hot };
  }
  if (options.archive) {
    const scopeError = assertScope(options.archive, hot, 'archive');
    if (scopeError) return { ok: false, reason: scopeError, hot };
    const archivedSame = options.archive.records[eventKey(event)];
    if (archivedSame) {
      if (archivedSame.fingerprint === event.fingerprint) return { ok: true, hot, receipt: noopReceipt(hot), archived: [] };
      return { ok: false, reason: 'event version already archived with different content', hot };
    }
  }
  const maxSequence = hot.events.reduce((max, candidate) => Math.max(max, candidate.sequence), -1);
  if (event.sequence <= maxSequence) return { ok: false, reason: 'sequence must be greater than the latest committed sequence', hot };
  if (hot.events.some(candidate => candidate.sequence === event.sequence)) return { ok: false, reason: 'duplicate sequence', hot };
  if (event.revision > 1) {
    const previous = event.revises;
    const inHot = previous !== null && hot.events.some(candidate => eventKey(candidate) === previous);
    const inArchive = previous !== null && options.archive?.records[previous] !== undefined;
    if (!previous || (!inHot && !inArchive)) return { ok: false, reason: 'revision has no preceding version in hot or archive', hot };
  }

  const merged = [...hot.events, event].sort(bySequence);
  const overflow = Math.max(0, merged.length - cap);
  const toArchive = merged.slice(0, overflow);
  const nextHot: HotProjection = { ...hot, revision: hot.revision + 1, events: merged.slice(overflow) };
  const archived = toArchive.map(archivedRecord);
  const result = await commitSafely(port, { archived, hot: nextHot, revision: hot.revision + 1 });
  if (!result.ok) return { ok: false, reason: result.reason, hot };
  return { ok: true, hot: nextHot, receipt: result.receipt, archived };
}

/** 单独强制上限（用于恢复后/导入后核对）；同样先归档再裁剪。 */
export async function enforceHotCap(hot: HotProjection, port: HistoryTransactionPort, cap = HOT_EVENT_LIMIT): Promise<HotMutationResult> {
  if (!Number.isSafeInteger(cap) || cap < 1) return { ok: false, reason: 'cap must be a positive integer', hot };
  if (hot.events.length <= cap) return { ok: true, hot, receipt: noopReceipt(hot), archived: [] };
  const sorted = hot.events.slice().sort(bySequence);
  const overflow = sorted.length - cap;
  const archived = sorted.slice(0, overflow).map(archivedRecord);
  const nextHot: HotProjection = { ...hot, revision: hot.revision + 1, events: sorted.slice(overflow) };
  const result = await commitSafely(port, { archived, hot: nextHot, revision: hot.revision + 1 });
  if (!result.ok) return { ok: false, reason: result.reason, hot };
  return { ok: true, hot: nextHot, receipt: result.receipt, archived };
}

export type RecoverResult =
  | {
    readonly ok: true;
    readonly hot: HotProjection;
    readonly receipt: HistoryCommitReceipt;
    readonly restored: readonly string[];
    readonly evicted: readonly string[];
  }
  | { readonly ok: false; readonly reason: string; readonly hot: HotProjection; readonly missing?: readonly string[] };

/**
 * 从归档恢复事件版本回热投影。
 * - 任一记录缺失或完整性校验失败：明确失败，不静默跳过。
 * - 热区满时只驱逐“已在归档中可定位”的条目；驱逐项仍可从归档恢复。
 */
export async function recoverFromArchive(
  hot: HotProjection,
  archive: ArchiveIndex,
  refs: readonly { readonly eventId: StableId; readonly version: number }[],
  port: HistoryTransactionPort,
  cap = HOT_EVENT_LIMIT,
): Promise<RecoverResult> {
  if (!refs.length) return { ok: true, hot, receipt: noopReceipt(hot), restored: [], evicted: [] };
  const scopeError = assertScope(archive, hot, 'archive');
  if (scopeError) return { ok: false, reason: scopeError, hot };
  const missing: string[] = [];
  const restored: NarrativeEvent[] = [];
  for (const ref of refs) {
    const key = versionKey(ref.eventId, ref.version);
    const record = archive.records[key];
    if (!record) { missing.push(key); continue; }
    if (record.eventId !== ref.eventId || record.version !== ref.version || record.key !== key || record.fingerprint !== record.event.fingerprint) {
      return { ok: false, reason: 'archive index and record disagree for ' + key, hot };
    }
    if (!(await verifyEventFingerprint(record.event))) {
      return { ok: false, reason: 'archive integrity check failed for ' + key + '; history is incomplete', hot };
    }
    restored.push(record.event);
  }
  if (missing.length) return { ok: false, reason: 'archive is missing requested records; history is incomplete', hot, missing };

  const merged = new Map<string, NarrativeEvent>();
  for (const event of hot.events) merged.set(eventKey(event), event);
  const restoredKeys: string[] = [];
  for (const event of restored) {
    const key = eventKey(event);
    if (!merged.has(key)) restoredKeys.push(key);
    merged.set(key, event);
  }
  const mergedList = [...merged.values()].sort(bySequence);
  const overflow = Math.max(0, mergedList.length - cap);
  const evicted: string[] = [];
  let nextList = mergedList;
  if (overflow > 0) {
    const restoredSet = new Set(restoredKeys);
    const evictable = mergedList
      .filter(event => !restoredSet.has(eventKey(event)) && archive.records[eventKey(event)]?.fingerprint === event.fingerprint)
      .sort(bySequence);
    if (evictable.length < overflow) {
      return { ok: false, reason: 'cannot restore without exceeding the hot limit; not enough archive-backed events to evict', hot };
    }
    const evictKeys = new Set(evictable.slice(0, overflow).map(eventKey));
    evicted.push(...evictKeys);
    nextList = mergedList.filter(event => !evictKeys.has(eventKey(event)));
  }
  if (!restoredKeys.length && !evicted.length) return { ok: true, hot, receipt: noopReceipt(hot), restored: [], evicted: [] };
  const nextHot: HotProjection = { ...hot, revision: hot.revision + 1, events: nextList };
  const result = await commitSafely(port, { archived: [], hot: nextHot, revision: hot.revision + 1 });
  if (!result.ok) return { ok: false, reason: result.reason, hot };
  return { ok: true, hot: nextHot, receipt: result.receipt, restored: restoredKeys, evicted };
}

/** 归档定位：查询必须先解析索引，再按 ID 取完整记录；缺条返回 undefined，由调用方明确报不完整。 */
export function locateArchived(archive: ArchiveIndex, eventId: StableId, version: number): ArchivedEvent | undefined {
  return archive.records[versionKey(eventId, version)];
}

export function archiveContains(archive: ArchiveIndex, eventId: StableId, version: number): boolean {
  return locateArchived(archive, eventId, version) !== undefined;
}
