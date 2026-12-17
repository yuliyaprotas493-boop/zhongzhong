// 唯一提交点的本波部分：纯函数 appendEvents(batch, events) → 待提交候选。
// 不导入 eventLog、storage、saveIdb，也不写任何状态；真正提交由第 33 模块 execute(batch) 的事务完成。
import type { IdentityErrorCode } from '../../types';
import type { WorldClockState } from './clock';
import { parseVersionKey, sealEvent, versionKey, type EventDraft, type NarrativeEvent } from './event';

/** 与第 33 模块 Batch 信封结构兼容的最小子集；额外字段不影响结构赋值。 */
export interface HistoryBatchContext {
  readonly schemaVersion: number;
  readonly rulesVersion: string;
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
  readonly baseRevision: number;
  readonly batchId: string;
  readonly actor: string;
  readonly cause: string;
  /** 本批之前该分支已提交的事件序号；由整合层提供，缺省时从 0 计并给出警告。 */
  readonly historyBaseSequence?: number;
  /** 可选：已提交时钟快照，用于核对事件时间读数。 */
  readonly clock?: WorldClockState;
  /** 幕序/现实时间元数据缺省来源。 */
  readonly turn?: number;
  readonly at?: number;
  /** 已在持久历史中的版本键，用于验证跨批修订链。 */
  readonly knownVersions?: readonly string[];
}

export type HistoryCommandKind = 'history.append' | 'history.correct' | 'history.void' | 'history.close';

export interface HistoryCommand {
  readonly kind: HistoryCommandKind;
  readonly commandId: string;
  readonly payload: NarrativeEvent;
  readonly dependsOn?: readonly string[];
}

export type AppendEventsResult =
  | {
    readonly status: 'candidate';
    readonly batchId: string;
    readonly branchId: string;
    readonly baseRevision: number;
    readonly commands: readonly HistoryCommand[];
    readonly events: readonly NarrativeEvent[];
    readonly warnings: readonly string[];
  }
  | { readonly status: 'rejected'; readonly code: IdentityErrorCode; readonly details: string; readonly index?: number };

function validText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function commandKind(event: NarrativeEvent): HistoryCommandKind {
  if (event.status === 'void') return 'history.void';
  if (event.status === 'closed') return 'history.close';
  return event.revision > 1 ? 'history.correct' : 'history.append';
}

/**
 * 把事件草案规划为 history.* 命令候选。
 * - 只返回候选，不代表已提交；调用方必须在同一事务内提交全部命令。
 * - 批内同 ID 同版本同内容去重；同 ID 同版本异内容拒绝。
 * - 修订版本必须能在本批或 knownVersions 中找到直接前版本。
 */
export async function appendEvents(batch: HistoryBatchContext, drafts: readonly EventDraft[]): Promise<AppendEventsResult> {
  if (!batch || batch.schemaVersion !== 1 || !validText(batch.rulesVersion)
    || ![batch.storeId, batch.slotId, batch.branchId, batch.batchId, batch.actor, batch.cause].every(validText)
    || !Number.isSafeInteger(batch.baseRevision) || batch.baseRevision < 0) {
    return { status: 'rejected', code: 'INVALID_SCHEMA', details: 'Invalid history batch envelope' };
  }
  if (!Array.isArray(drafts) || !drafts.length) {
    return { status: 'rejected', code: 'INVALID_SCHEMA', details: 'At least one event draft is required' };
  }
  if (batch.historyBaseSequence !== undefined && (!Number.isSafeInteger(batch.historyBaseSequence) || batch.historyBaseSequence < 0)) {
    return { status: 'rejected', code: 'INVALID_SCHEMA', details: 'historyBaseSequence must be a non-negative safe integer' };
  }
  const warnings: string[] = [];
  const baseSequence = batch.historyBaseSequence ?? 0;
  if (batch.historyBaseSequence === undefined) warnings.push('historyBaseSequence not supplied; sequences start at 0 and must be reconciled by the integration layer');

  const sealed: NarrativeEvent[] = [];
  const byKey = new Map<string, NarrativeEvent>();
  for (let index = 0; index < drafts.length; index++) {
    const draft = drafts[index];
    const turn = draft.turn ?? batch.turn;
    const at = draft.at ?? batch.at;
    if (turn === undefined) return { status: 'rejected', code: 'INVALID_SCHEMA', details: 'event turn metadata is missing', index };
    if (at === undefined) return { status: 'rejected', code: 'INVALID_SCHEMA', details: 'event at metadata is missing', index };
    const result = await sealEvent(draft, {
      branchId: batch.branchId,
      storeId: batch.storeId,
      slotId: batch.slotId,
      sequence: baseSequence + index,
      turn,
      at,
      clock: batch.clock,
    });
    if (!result.ok) return { status: 'rejected', code: 'INVALID_SCHEMA', details: result.reason, index };
    warnings.push(...result.warnings);
    const event = result.event;
    if (event.branchId !== batch.branchId) return { status: 'rejected', code: 'INVARIANT_VIOLATION', details: 'event branch differs from batch branch', index };
    const key = versionKey(event.eventId, event.revision);
    const prior = byKey.get(key);
    if (prior) {
      // 同一批里同 ID 同版本出现两次：即使文本相同也无法确定哪个序号/序号后的依赖生效，整批拒绝。
      return { status: 'rejected', code: 'IDEMPOTENCY_CONFLICT', details: 'duplicate event version in batch: ' + key, index };
    }
    if (event.revision > 1) {
      const previous = event.revises ? parseVersionKey(event.revises) : null;
      const known = previous ? (byKey.has(event.revises!) || (batch.knownVersions ?? []).includes(event.revises!)) : false;
      if (!previous || previous.eventId !== event.eventId || !known) {
        return { status: 'rejected', code: 'UNRESOLVED_DEPENDENCY', details: 'revision ' + event.revision + ' has no directly preceding committed version in this batch', index };
      }
    }
    byKey.set(key, event);
    sealed.push(event);
  }

  const commandByKey = new Map<string, string>();
  const commands: HistoryCommand[] = [];
  for (const event of sealed) {
    const key = versionKey(event.eventId, event.revision);
    const commandId = batch.batchId + ':' + commands.length;
    const predecessor = event.revises;
    const dependsOn = predecessor && commandByKey.has(predecessor) ? [commandByKey.get(predecessor)!] : undefined;
    commands.push({ kind: commandKind(event), commandId, payload: event, ...(dependsOn ? { dependsOn } : {}) });
    commandByKey.set(key, commandId);
  }
  return { status: 'candidate', batchId: batch.batchId, branchId: batch.branchId, baseRevision: batch.baseRevision, commands, events: sealed, warnings };
}
