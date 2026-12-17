// C1-W1 旧档迁移：身份三层、槽信封、IDB v2、M0–M4、幂等落盘、archive.import。
// 只新增实现，不删旧导出；execute 翻转前继续拒绝一切未迁移写。
export { MIGRATION_VERSION, newReportId, type SlotMigrationPlan } from './types';
export { sha256Hex } from './fingerprint';
export { scanSlotForMigration } from './scan';
export {
  buildMigrateBatch, commitSlotMigration, migrateSlot, migrateSlotFromMemory,
  planSlotMigration, readV2SlotRecord,
} from './migrateSlot';
export { buildImportBatch, type ImportBatchResult } from './importSlot';
