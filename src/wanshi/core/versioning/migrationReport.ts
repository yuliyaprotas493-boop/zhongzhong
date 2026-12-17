// C16 迁移报告：一次迁移产一份完整报告，记录每槽/每条记录的去向与回滚办法。
// 失败槽绝不裁剪、绝不覆盖；未解析引用原样保留；每条原始记录都必须有且只有一条明细。
import type { StableId } from '../../types';
import type { ClaimStatus } from './identityClaim';

export const MIGRATION_REPORT_FORMAT = 'wanshi-migration-report';
export const MIGRATION_REPORT_VERSION = 1;

export type MigrationBucket = 'migrated' | 'unchanged' | 'failed' | 'needsReview';

export type MigrationCounts = Readonly<Record<MigrationBucket, number>>;

/** 未解析引用：原词、来源行号、候选 ID 全部原样保留，preserved 恒为 true。 */
export interface UnresolvedReference {
  readonly kind: string;
  readonly raw: string;
  readonly sourceLine?: number;
  readonly candidateIds: readonly StableId[];
  readonly reason: string;
  readonly preserved: true;
}

export interface ClaimSummaryRef {
  readonly status: ClaimStatus;
  readonly id?: StableId;
  readonly candidateIds: readonly StableId[];
}

/** 单条记录的迁移明细；failed / needsReview 必须写明原因或保留未解析引用。 */
export interface RecordMigrationDetail {
  readonly recordKind: string;
  readonly recordId: string;
  readonly sourceLine?: number;
  readonly bucket: MigrationBucket;
  /** null 只表示“未标注版本”，不表示最新。 */
  readonly fromVersion: string | null;
  readonly toVersion: string | null;
  readonly reason?: string;
  readonly unresolved: readonly UnresolvedReference[];
  readonly identity?: ClaimSummaryRef;
}

/** 回滚信息是报告结构的一部分：失败时原档在哪、怎么退回去。 */
export interface RollbackInfo {
  readonly strategy: 'keep-original' | 'restore-backup';
  readonly backupRef: string | null;
  readonly originalPreserved: boolean;
  readonly instructions: string;
}

export interface SlotReportInput {
  readonly slotId: string;
  readonly records: readonly RecordMigrationDetail[];
  readonly rollback: RollbackInfo;
  /** 原始记录条数；提供时必须与明细条数一致，防止记录凭空消失。 */
  readonly originalRecordCount?: number;
}

export interface SlotMigrationReport {
  readonly slotId: string;
  readonly status: MigrationBucket;
  readonly counts: MigrationCounts;
  readonly records: readonly RecordMigrationDetail[];
  readonly rollback: RollbackInfo;
  readonly originalRecordCount: number;
}

export interface MigrationReportInput {
  readonly sourceName?: string;
  readonly sourceFormat?: string;
  readonly slots: readonly SlotReportInput[];
}

export interface MigrationReport {
  readonly format: typeof MIGRATION_REPORT_FORMAT;
  readonly version: typeof MIGRATION_REPORT_VERSION;
  readonly sourceName?: string;
  readonly sourceFormat?: string;
  readonly slots: readonly SlotMigrationReport[];
  readonly counts: MigrationCounts;
  readonly unresolved: readonly UnresolvedReference[];
  readonly rollback: {
    readonly failedSlots: readonly string[];
    readonly reviewSlots: readonly string[];
    readonly notes: readonly string[];
  };
}

export function emptyMigrationCounts(): MigrationCounts {
  return { migrated: 0, unchanged: 0, failed: 0, needsReview: 0 };
}

export function countBuckets(records: readonly RecordMigrationDetail[]): MigrationCounts {
  const counts = { migrated: 0, unchanged: 0, failed: 0, needsReview: 0 };
  for (const record of records) counts[record.bucket] += 1;
  return counts;
}

/** 槽状态取最坏情况：有失败即失败，有待核对即待核对，有迁移即迁移，否则未变。 */
export function deriveSlotStatus(records: readonly RecordMigrationDetail[]): MigrationBucket {
  if (records.some(record => record.bucket === 'failed')) return 'failed';
  if (records.some(record => record.bucket === 'needsReview')) return 'needsReview';
  if (records.some(record => record.bucket === 'migrated')) return 'migrated';
  return 'unchanged';
}

/** 回滚说明：有备份就从备份恢复，没备份就保留原槽；两种都不允许覆盖失败槽。 */
export function rollbackForSlot(slotId: string, backupRef: string | null): RollbackInfo {
  if (!slotId.trim()) throw new Error('slotId required for rollback info');
  return backupRef
    ? {
      strategy: 'restore-backup',
      backupRef,
      originalPreserved: true,
      instructions: `从备份 ${backupRef} 恢复存档槽 ${slotId}；不得覆盖或裁剪失败槽。`,
    }
    : {
      strategy: 'keep-original',
      backupRef: null,
      originalPreserved: true,
      instructions: `保留存档槽 ${slotId} 原样（未裁剪、未覆盖）；修正数据后重新迁移。`,
    };
}

export function buildSlotReport(input: SlotReportInput): SlotMigrationReport {
  const status = deriveSlotStatus(input.records);
  if (status === 'failed' && !input.rollback.originalPreserved) {
    throw new Error(`failed slot ${input.slotId} must preserve its original data`);
  }
  if (!input.rollback.instructions.trim()) throw new Error(`slot ${input.slotId} rollback needs instructions`);
  if (status === 'failed' && input.rollback.strategy === 'restore-backup' && !input.rollback.backupRef) {
    throw new Error(`slot ${input.slotId} restore-backup rollback needs a backupRef`);
  }
  if (input.originalRecordCount !== undefined && input.originalRecordCount !== input.records.length) {
    throw new Error(`slot ${input.slotId} report dropped records: ${input.originalRecordCount} original vs ${input.records.length} details`);
  }
  return {
    slotId: input.slotId,
    status,
    counts: countBuckets(input.records),
    records: input.records.map(record => ({
      ...record,
      unresolved: record.unresolved.map(reference => ({ ...reference, candidateIds: [...reference.candidateIds] })),
      ...(record.identity ? { identity: { ...record.identity, candidateIds: [...record.identity.candidateIds] } } : {}),
    })),
    rollback: { ...input.rollback },
    originalRecordCount: input.records.length,
  };
}

export function buildMigrationReport(input: MigrationReportInput): MigrationReport {
  const slots = input.slots.map(buildSlotReport);
  const counts = { migrated: 0, unchanged: 0, failed: 0, needsReview: 0 };
  for (const slot of slots) for (const bucket of ['migrated', 'unchanged', 'failed', 'needsReview'] as const) counts[bucket] += slot.counts[bucket];
  const unresolved = slots.flatMap(slot => slot.records.flatMap(record => record.unresolved.map(reference => ({ ...reference, candidateIds: [...reference.candidateIds] }))));
  const failedSlots = slots.filter(slot => slot.status === 'failed').map(slot => slot.slotId);
  const reviewSlots = slots.filter(slot => slot.status === 'needsReview').map(slot => slot.slotId);
  const notes = ['未解析引用原样保留，未合并、未丢弃。'];
  if (failedSlots.length) notes.push('失败槽未被裁剪或覆盖，原档保留；按各槽 rollback 说明恢复或保留。');
  if (reviewSlots.length) notes.push('待核对槽没有自动写入；确认候选后再迁移。');
  return {
    format: MIGRATION_REPORT_FORMAT,
    version: MIGRATION_REPORT_VERSION,
    ...(input.sourceName !== undefined ? { sourceName: input.sourceName } : {}),
    ...(input.sourceFormat !== undefined ? { sourceFormat: input.sourceFormat } : {}),
    slots,
    counts,
    unresolved,
    rollback: { failedSlots, reviewSlots, notes },
  };
}
