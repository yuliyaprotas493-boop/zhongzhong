// 导入建槽（策略 A-7）：隔离解析 → 迁移扫描 → archive.import 单事务建槽。
// 导入的旧 state 先过 M0–M2（先迁移再建槽，不许“先进槽再补身份”）。
// 新槽 id 即 canonicalSaveId（w1:save:<uuid>）；文件本身就是备份，不另写 backups。
import type { GameState, QuarantinedRecord, StableId } from '../../types';
import { createStableId } from '../ids/id';
import { secureUuidOrToken } from '../random/secure';
import { STORE_ID } from '../saveIdb';
import type { ArchiveImportPayload, Batch } from '../transaction';
import { scanSlotForMigration } from './scan';
import { MIGRATION_VERSION } from './types';

export interface ImportBatchResult {
  batch: Batch;
  slotId: StableId;
  reportId: string;
  /** 迁移扫描后的干净 state（形状兜底后、坏条目已隔离）。 */
  state: GameState;
}

/**
 * 给一份已校验通过的 state 包 archive.import 批。
 * quarantined 是导入校验（parseImportText）时已隔离的坏条目，一并进报告，不丢。
 */
export async function buildImportBatch(
  state: GameState,
  slotName: string,
  opts?: { quarantined?: QuarantinedRecord[]; batchId?: string; actor?: string; cause?: string },
): Promise<ImportBatchResult> {
  const slotId = createStableId('save');
  // 复用整套迁移扫描：同一份 slotJson 口径（先迁移再建槽）。
  const slotJson = JSON.stringify({ id: slotId, name: slotName, state, savedAt: state.updatedAt ?? new Date().toISOString() });
  const plan = await scanSlotForMigration(slotId, slotJson, slotName);
  const payload: ArchiveImportPayload = {
    slotId,
    slotName,
    sourceFingerprint: plan.sourceFingerprint,
    state: plan.state,
    mappings: plan.mappings,
    quarantined: [...(opts?.quarantined ?? []), ...plan.quarantined],
    decisions: [...plan.decisions, '导入建槽：先迁移再建槽；导入文件本身即备份，不另写 backups。'],
    reportId: plan.reportId,
  };
  const batch: Batch = {
    schemaVersion: 1,
    rulesVersion: MIGRATION_VERSION,
    storeId: STORE_ID,
    slotId,
    branchId: 'main',
    baseRevision: 0,
    batchId: opts?.batchId ?? secureUuidOrToken(),
    actor: opts?.actor ?? 'import',
    cause: opts?.cause ?? 'archive.import',
    commands: [{ kind: 'archive.import', commandId: 'import', payload }],
  };
  return { batch, slotId, reportId: plan.reportId, state: plan.state };
}
