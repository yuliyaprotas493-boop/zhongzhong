// M2–M3：迁移计划 → archive.migrate 批 → execute 提交（第 33 模块迁移策略 §1.4）。
// 单槽单事务：快照（backups）+ 槽信封 + 映射 + 报告 + 幂等记录同一事务写，
// 任一步失败则 abort，源档与旧槽原样不动，该槽保持未迁移只读。
// 草稿先行：batchId 创建意图时生成，先写进 outbox 草稿再发第一次尝试；
// 提交成功后 execute 删草稿；提交失败则草稿留待以后按 batchId 查结果再重试（W2 接）。
import type { TransactionResult, V2SlotRecord } from '../../types';
import { runV2Transaction, STORE_ID, v2Available } from '../saveIdb';
import { commitMigratedSlot, getRawSlotJson, getSaves } from '../storage';
import { deterministicBatchId, hashBatch, type ArchiveMigratePayload, type Batch } from '../transaction';
import { scanSlotForMigration } from './scan';
import { MIGRATION_VERSION, type SlotMigrationPlan } from './types';

/** 读 v2 里的槽记录（迁移后复核 / 取已存信封用）。没有返回 undefined。 */
export async function readV2SlotRecord(slotId: string): Promise<V2SlotRecord | undefined> {
  let found: V2SlotRecord | undefined;
  await runV2Transaction(['slots'], 'readonly', async tx => {
    found = (await tx.get('slots', slotId)) as V2SlotRecord | undefined;
  });
  return found;
}

/** M0+M1：算指纹、扫记录、回填、产报告。只算不写。 */
export async function planSlotMigration(slotId: string, slotJson: string, slotName = '存档'): Promise<SlotMigrationPlan> {
  return scanSlotForMigration(slotId, slotJson, slotName);
}

/** 把计划包成 archive.migrate 批（baseRevision 恒为 0：未迁移槽没有 revision）。 */
export function buildMigrateBatch(plan: SlotMigrationPlan, opts?: { batchId?: string; actor?: string; cause?: string }): Batch {
  const payload: ArchiveMigratePayload = {
    slotId: plan.slotId,
    slotName: plan.slotName,
    sourceFingerprint: plan.sourceFingerprint,
    state: plan.state,
    canonicalSaveId: plan.canonicalSaveId,
    mappings: plan.mappings,
    quarantined: plan.quarantined,
    decisions: plan.decisions,
    reportId: plan.reportId,
    sourceJson: plan.slotJson,
  };
  return {
    schemaVersion: 1,
    rulesVersion: MIGRATION_VERSION,
    storeId: STORE_ID,
    slotId: plan.slotId,
    branchId: 'main',
    baseRevision: 0,
    // 确定性批号：同槽同源指纹重试同号 duplicate，源变了异号走冲突口径。
    batchId: opts?.batchId ?? deterministicBatchId('archive-migrate', { slotId: plan.slotId, sourceFingerprint: plan.sourceFingerprint }),
    actor: opts?.actor ?? 'migration',
    cause: opts?.cause ?? 'archive.migrate',
    commands: [{ kind: 'archive.migrate', commandId: 'migrate', payload }],
  };
}

/**
 * M2 提交：草稿先行 → 与 kv 快照同事务提交（commitMigratedSlot）。
 * 槽不在内存目录里就没有快照附件可绑，拒绝裸 v2 迁移造双权威；
 * 离线槽 JSON 先走导入建槽，再从内存迁移。
 */
export async function commitSlotMigration(plan: SlotMigrationPlan, opts?: { batchId?: string; actor?: string; cause?: string }): Promise<TransactionResult> {
  const batch = buildMigrateBatch(plan, opts);
  if (!v2Available()) {
    return { status: 'rejected', code: 'STORAGE_UNAVAILABLE', details: 'IDB v2 is unavailable in this environment; migration refused, slot stays unmigrated' };
  }
  const slot = getSaves().slots.find(x => x.id === plan.slotId);
  if (!slot) {
    return { status: 'rejected', code: 'UNAUTHORIZED', details: 'archive.migrate requires the slot in the live snapshot directory; import the slot first, then migrate from memory' };
  }
  const draft = { storeId: batch.storeId, batchId: batch.batchId, batchHash: hashBatch(batch), batch, createdAt: new Date().toISOString() };
  try {
    await runV2Transaction(['outbox'], 'readwrite', async tx => { await tx.put('outbox', draft); });
  } catch (e) {
    return { status: 'rejected', code: 'STORAGE_UNAVAILABLE', details: `Failed to stage migration draft: ${e instanceof Error ? e.message : String(e)}` };
  }
  const scoped = await commitMigratedSlot(slot, batch);
  if (scoped === 'saved') {
    return { status: 'committed', batchId: batch.batchId, revision: 0, outcomes: [plan.reportId], pendingIds: plan.quarantined.map(q => q.kind) };
  }
  return {
    status: 'rejected',
    code: scoped === 'conflict' ? 'CONFLICT' : 'STORAGE_UNAVAILABLE',
    details: `snapshot-attached migration ${scoped}; draft kept in outbox for reconciliation`,
  };
}

/** 一步到位：计划 + 提交（槽须已在内存目录，见 commitSlotMigration）。 */
export async function migrateSlot(slotId: string, slotJson: string, slotName = '存档', opts?: { batchId?: string }): Promise<TransactionResult> {
  let plan: SlotMigrationPlan;
  try {
    plan = await planSlotMigration(slotId, slotJson, slotName);
  } catch (e) {
    return { status: 'rejected', code: 'INVALID_SCHEMA', details: `Migration planning failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  return commitSlotMigration(plan, opts);
}

/**
 * 从内存里的槽迁移：M0 指纹取盘上原始槽 JSON（读档时 migrateState 已清过内存态，
 * 直接拿内存态算指纹会漏掉已被隔离的坏条目）；拿不到盘上原文时才退回内存态序列化（报告里记一笔）。
 * 成功后只更新内存槽的信封字段（storeId/branchId/revision/canonicalSaveId/migrationVersion），
 * 不碰 state——活 state 仍在旧路上跑，翻转前 v2 记录是迁移基线，不是活状态（见 W1 报告）。
 */
export async function migrateSlotFromMemory(slotId: string, opts?: { batchId?: string }): Promise<TransactionResult> {
  const slot = getSaves().slots.find(s => s.id === slotId);
  if (!slot) return { status: 'rejected', code: 'INVALID_SCHEMA', details: `slot ${slotId} not found` };
  let slotJson = await getRawSlotJson(slotId);
  let fromMemory = false;
  if (!slotJson) {
    fromMemory = true;
    slotJson = JSON.stringify({ id: slot.id, name: slot.name, state: slot.state, savedAt: slot.savedAt });
  }
  let plan: SlotMigrationPlan;
  try {
    plan = await planSlotMigration(slotId, slotJson, slot.name);
  } catch (e) {
    return { status: 'rejected', code: 'INVALID_SCHEMA', details: `Migration planning failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (fromMemory) plan.decisions.push('来源指纹取自内存态序列化（盘上原文不可读）；坏条目隔离可能不完整。');
  const result = await commitSlotMigration(plan, opts);
  if (result.status === 'committed' || result.status === 'duplicate') {
    const stored = await readV2SlotRecord(slotId).catch(() => undefined);
    if (stored) {
      slot.storeId = stored.storeId ?? STORE_ID;
      slot.branchId = stored.branchId ?? 'main';
      slot.revision = stored.revision ?? 0;
      if (stored.canonicalSaveId) slot.canonicalSaveId = stored.canonicalSaveId;
      slot.migrationVersion = stored.migrationVersion ?? MIGRATION_VERSION;
    }
  }
  return result;
}
