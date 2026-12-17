// C16 迁移编排（纯函数，不写存储、不接游戏）：把“独立数据版本 + 身份认领 + 迁移报告”串成一次可测试的规划。
// 失败或待核对的槽不产生可写结果，原记录始终保留；不自动补造身份、不静默改写。
import type { DataVersion, MigrationStep } from './dataVersion';
import { applyUpgrade, assessCompatibility, parseDataVersion } from './dataVersion';
import { claimEntityIdentities, type ClaimContext, type ClaimOutcome, type EntityClaimInput } from './identityClaim';
import {
  buildMigrationReport, buildSlotReport, rollbackForSlot,
  type MigrationBucket, type MigrationReport, type RecordMigrationDetail,
  type SlotMigrationReport, type UnresolvedReference,
} from './migrationReport';

export interface SlotRecordInput {
  readonly recordKind: string;
  readonly recordId: string;
  readonly value: unknown;
  /** 每条记录自己的数据版本；缺省即未标注，不当作最新。 */
  readonly dataVersion?: unknown;
  readonly sourceLine?: number;
  /** 可选：这条记录涉及的实体引用，只认领、不写回。 */
  readonly identity?: EntityClaimInput;
}

export interface SlotMigrationInput {
  readonly slotId: string;
  readonly backupRef?: string | null;
  readonly records: readonly SlotRecordInput[];
}

export interface SlotMigrationOptions {
  readonly targetVersion: string | DataVersion;
  readonly steps?: readonly MigrationStep[];
  readonly claim?: ClaimContext;
}

/** 迁移成功后可写的记录；dataVersion 一律是目标版本。 */
export interface PlannedRecord {
  readonly recordKind: string;
  readonly recordId: string;
  readonly value: unknown;
  readonly dataVersion: string;
}

export interface PlannedSlotMigration {
  readonly slotId: string;
  readonly report: SlotMigrationReport;
  /** 只有整槽 migrated / unchanged 时才非空；失败或待核对一律 null。 */
  readonly nextRecords: readonly PlannedRecord[] | null;
  /** 输入原记录快照，任何情况下都可原样退回。 */
  readonly originalRecords: readonly SlotRecordInput[];
}

export interface PlannedMigration {
  readonly report: MigrationReport;
  readonly slots: readonly PlannedSlotMigration[];
}

function versionLabel(raw: unknown): string | null {
  const parsed = parseDataVersion(raw);
  if (parsed.status === 'ok') return parsed.raw;
  if (parsed.status === 'unversioned') return null;
  return typeof raw === 'string' ? raw : JSON.stringify(raw);
}

function unresolvedOf(claim: ClaimOutcome): UnresolvedReference | null {
  if (claim.status === 'validated') return null;
  return {
    kind: claim.kind,
    raw: claim.rawRef,
    ...(claim.sourceLine !== undefined ? { sourceLine: claim.sourceLine } : {}),
    candidateIds: [...claim.candidateIds],
    reason: claim.reason ?? (claim.status === 'ambiguous' ? 'ambiguous reference; candidates were not merged' : 'identity requires review'),
    preserved: true,
  };
}

export async function planSlotMigration(input: SlotMigrationInput, options: SlotMigrationOptions): Promise<PlannedSlotMigration> {
  if (!input.slotId.trim()) throw new Error('slotId required for migration');
  const target = parseDataVersion(options.targetVersion);
  if (target.status !== 'ok') throw new Error('Slot migration target version is not valid');
  const steps = options.steps ?? [];

  const identityIndexes = input.records.map((record, index) => (record.identity ? index : -1)).filter(index => index >= 0);
  const claims = identityIndexes.length
    ? await claimEntityIdentities(identityIndexes.map(index => input.records[index].identity as EntityClaimInput), options.claim ?? {})
    : [];
  const claimByIndex = new Map<number, ClaimOutcome>();
  identityIndexes.forEach((recordIndex, claimIndex) => claimByIndex.set(recordIndex, claims[claimIndex]));

  const details: RecordMigrationDetail[] = [];
  const nextRecords: PlannedRecord[] = [];

  input.records.forEach((record, index) => {
    const compatibility = assessCompatibility(record.dataVersion, target.version, steps);
    const claim = claimByIndex.get(index);
    const unresolved = claim ? unresolvedOf(claim) : null;

    let bucket: MigrationBucket;
    let reason: string | undefined;
    let value = record.value;
    let toVersion: string | null = null;

    if (compatibility.status === 'unversioned') {
      bucket = 'needsReview';
      reason = compatibility.reason;
    } else if (compatibility.status === 'reject') {
      bucket = 'failed';
      reason = `${compatibility.reason}: ${compatibility.detail}`;
    } else if (compatibility.status === 'readable') {
      bucket = 'unchanged';
      toVersion = target.raw;
    } else {
      const run = applyUpgrade(record.value, compatibility.plan);
      if (run.ok) {
        bucket = 'migrated';
        value = run.value;
        toVersion = target.raw;
      } else {
        bucket = 'failed';
        reason = run.reason;
      }
    }

    if (claim) {
      if (claim.status === 'ambiguous') {
        bucket = 'needsReview';
        reason = claim.reason ?? 'ambiguous reference; candidates are kept and never merged';
      } else if (claim.status === 'candidate' || claim.status === 'needsReview') {
        if (bucket !== 'failed') bucket = 'needsReview';
        reason = reason ?? claim.reason ?? 'identity candidate requires review';
      }
    }

    details.push({
      recordKind: record.recordKind,
      recordId: record.recordId,
      ...(record.sourceLine !== undefined ? { sourceLine: record.sourceLine } : {}),
      bucket,
      fromVersion: versionLabel(record.dataVersion),
      toVersion,
      ...(reason !== undefined ? { reason } : {}),
      unresolved: unresolved ? [unresolved] : [],
      ...(claim ? {
        identity: {
          status: claim.status,
          ...(claim.id !== undefined ? { id: claim.id } : {}),
          candidateIds: [...claim.candidateIds],
        },
      } : {}),
    });

    if (bucket === 'migrated' || bucket === 'unchanged') {
      nextRecords.push({ recordKind: record.recordKind, recordId: record.recordId, value, dataVersion: target.raw });
    }
  });

  const report = buildSlotReport({
    slotId: input.slotId,
    records: details,
    rollback: rollbackForSlot(input.slotId, input.backupRef ?? null),
    originalRecordCount: input.records.length,
  });

  return {
    slotId: input.slotId,
    report,
    nextRecords: report.status === 'migrated' || report.status === 'unchanged' ? nextRecords : null,
    originalRecords: input.records.map(record => ({ ...record })),
  };
}

/** 多槽一次迁移产一份总报告；每槽仍走同一安全规则。 */
export async function planMigration(
  input: { readonly slots: readonly SlotMigrationInput[]; readonly sourceName?: string; readonly sourceFormat?: string },
  options: SlotMigrationOptions,
): Promise<PlannedMigration> {
  const slots: PlannedSlotMigration[] = [];
  for (const slot of input.slots) slots.push(await planSlotMigration(slot, options));
  return {
    report: buildMigrationReport({
      ...(input.sourceName !== undefined ? { sourceName: input.sourceName } : {}),
      ...(input.sourceFormat !== undefined ? { sourceFormat: input.sourceFormat } : {}),
      slots: slots.map(slot => ({
        slotId: slot.slotId,
        records: slot.report.records,
        rollback: slot.report.rollback,
        originalRecordCount: slot.report.originalRecordCount,
      })),
    }),
    slots,
  };
}
