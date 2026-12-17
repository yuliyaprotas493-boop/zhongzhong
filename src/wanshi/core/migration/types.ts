// 旧档迁移 M0–M4（C1-W1，第 33 模块迁移策略 §1.4）。
// 复用 C3 core/ids/legacy.ts 的 backfillLegacyBatch（不重写）；
// 报告形状复用 C16 core/versioning/migrationReport.ts（只读复用，不改它）。
// 迁移版本串 'mig-v1' 取自策略 §1.4 冻结点；C16 未建版本登记表，归属待定（见 W1 报告）。
import { secureUuidOrToken } from '../random/secure';
import type { GameState, MigrationMapping, QuarantinedRecord, StableId } from '../../types';
import type { MigrationReport } from '../versioning/migrationReport';

/** 迁移版本串（策略 §1.4 冻结点）。 */
export const MIGRATION_VERSION = 'mig-v1';

/** 单槽迁移计划：M0 快照 + M1 扫描的产物，M2 提交时原样进批。 */
export interface SlotMigrationPlan {
  slotId: string;
  slotName: string;
  /** 迁移前整份槽 JSON（M0 原文快照的来源，也是备份内容）。 */
  slotJson: string;
  /** 来源指纹：整份槽 JSON 的 SHA-256。 */
  sourceFingerprint: string;
  /** 为旧槽 mint 的 w1:save:<uuid>，只存信封 canonicalSaveId，不替换 slot.id。 */
  canonicalSaveId: StableId;
  /** 迁移后落盘的 state（形状兜底后、坏条目已隔离的干净副本）。 */
  state: GameState;
  mappings: MigrationMapping[];
  quarantined: QuarantinedRecord[];
  decisions: string[];
  /** C16 记录级报告（每条原始记录都有明细，防裁剪）。 */
  report: MigrationReport;
  /** 报告 ID（outcomes[0]）。 */
  reportId: string;
}

/** 迁移报告 ID：mig- + 安全 UUID（不是 StableId，只作报告引用）。 */
export function newReportId(): string {
  return secureUuidOrToken('mig-');
}
