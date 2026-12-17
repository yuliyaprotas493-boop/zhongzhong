import type { StableId } from '../../types';
import type { TujianRegistry } from '../tujian';
import { backfillLegacyBatch, type LegacySource } from '../ids/legacy';

/**
 * Legacy character migration mapping (pure, never writes):
 * C3's SHA-256 deterministic backfill assigns one ID per distinguishable old
 * record. Only existing evidence may bind records to the same person; equal
 * names or similar roles are not enough. Unresolved references keep candidates.
 */
export interface LegacyPersonRecord {
  readonly name: string;
  readonly role?: string;
  readonly position: readonly string[] | null;
  readonly sourceFingerprint: string;
  readonly identityKnown: boolean;
  readonly legacyId?: string;
}

export interface LegacyMigrationInput {
  readonly migrationVersion: string;
  readonly records: readonly LegacyPersonRecord[];
}

export interface LegacyMapping {
  readonly index: number;
  readonly name: string;
  readonly role: string | null;
  readonly status: 'mapped' | 'unresolved';
  readonly personId: StableId | null;
  /** Candidates only: same-name records are never bound by this function. */
  readonly candidates: readonly StableId[];
  readonly reason: string | null;
  readonly sourceAlias: string | null;
  readonly source: LegacySource;
}

export interface LegacyIdentityGroup {
  readonly personId: StableId;
  readonly recordIndexes: readonly number[];
}

export interface LegacyMigrationPlan {
  readonly migrationVersion: string;
  readonly mappings: readonly LegacyMapping[];
  readonly identities: readonly LegacyIdentityGroup[];
  readonly unresolved: readonly LegacyMapping[];
  /** The plan is computed, not persisted. A caller must commit it transactionally. */
  readonly persisted: false;
  readonly note: string;
}

export async function planLegacyCharacterMigration(input: LegacyMigrationInput): Promise<LegacyMigrationPlan> {
  const records: LegacyPersonRecord[] = input.records.map(record => ({
    ...record,
    position: record.position === null ? null : [...record.position],
  }));
  const sources: LegacySource[] = records.map(record => ({
    kind: 'person',
    sourceFingerprint: record.sourceFingerprint,
    position: record.position,
    migrationVersion: input.migrationVersion,
    identityKnown: record.identityKnown,
    ...(record.legacyId !== undefined ? { legacyId: record.legacyId } : {}),
  }));
  const results = await backfillLegacyBatch(sources);

  const byId = new Map<string, number[]>();
  results.forEach((result, index) => {
    if (result.status !== 'mapped') return;
    const indexes = byId.get(result.id) ?? [];
    indexes.push(index);
    byId.set(result.id, indexes);
  });

  const mappings: LegacyMapping[] = results.map((result, index) => {
    const record = records[index];
    if (result.status === 'mapped') {
      return {
        index, name: record.name, role: record.role ?? null, status: 'mapped',
        personId: result.id, candidates: [], reason: null,
        sourceAlias: result.sourceAlias ?? null, source: result.source,
      };
    }
    const candidates = [...new Set(results.flatMap((other, otherIndex) =>
      other.status === 'mapped' && records[otherIndex].name.trim() === record.name.trim() ? [other.id] : [],
    ))].sort();
    return {
      index, name: record.name, role: record.role ?? null, status: 'unresolved',
      personId: null, candidates, reason: result.reason,
      sourceAlias: null, source: result.source,
    };
  });

  const identities: LegacyIdentityGroup[] = [...byId.entries()]
    .map(([personId, indexes]) => ({ personId: personId as StableId, recordIndexes: [...indexes].sort((a, b) => a - b) }))
    .sort((a, b) => a.personId.localeCompare(b.personId));

  return {
    migrationVersion: input.migrationVersion,
    mappings,
    identities,
    unresolved: mappings.filter(mapping => mapping.status === 'unresolved'),
    persisted: false,
    note: '仅在内存中计算的迁移映射；调用方须备份原始数据并在事务中持久化，重复迁移不得重发新号。',
  };
}

/**
 * C11 接线：图鉴旧条目迁移计划。图鉴条目只记名字，没有“这是哪一个同名者”
 * 的证据，所以 identityKnown 一律为 false：计划只产出未解析映射，不发新号、
 * 不合并、不写盘（persisted 仍为 false）。要落地缺三样：① 每条旧条目绑定
 * 人物的确认证据（哪一幕、哪一次对质）；② 冻结的迁移来源格式与映射持久化
 * （走 execute 的人物写命令 kind，目前门里没有）；③ 迁移前整档备份。
 * 同名条目在计划里只互为候选，不合并。
 */
export async function planTujianEntryMigration(
  reg: TujianRegistry,
  migrationVersion: string,
  sourceFingerprint: string,
): Promise<LegacyMigrationPlan> {
  const records: LegacyPersonRecord[] = Object.values(reg.entries)
    .filter(entry => entry.kind === '人物' && !entry.archived)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    .map(entry => ({
      name: entry.name,
      position: null,
      sourceFingerprint,
      identityKnown: false,
    }));
  return planLegacyCharacterMigration({ migrationVersion, records });
}
