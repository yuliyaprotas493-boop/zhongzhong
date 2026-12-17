// C16 稳定实体 ID 认领：只复用 C3 core/ids（只读），不改写任何记录。
// 规则：已有稳定 ID 只校验；只有旧式引用的按 C3 legacy 确定性映射；
// 名称/别名只是标签，歧义绝不合并；所有结果都只是候选，applied 恒为 false。
import type { IdentityKind, IdentityScope, StableId } from '../../types';
import { backfillLegacyBatch, isStableId, resolveEntity, type IdentityCandidate, type LegacySource } from '../ids';

/** 存档里一条待认领的实体记录：C3 旧档来源信息 + 原始引用与来源行号。 */
export interface EntityClaimInput extends LegacySource {
  readonly rawRef: string;
  readonly sourceLine?: number;
}

export interface ClaimContext {
  /** 已确定可访问的实体快照；缺省时不做名称解析，只做格式校验与来源映射。 */
  readonly scope?: IdentityScope;
  readonly candidates?: readonly IdentityCandidate[];
}

export type ClaimStatus = 'validated' | 'candidate' | 'ambiguous' | 'needsReview';

/**
 * 认领结果。applied 恒为 false：本模块只出候选，从不静默改写记录。
 * candidateIds 在歧义或待核对时原样保留，绝不合并。
 */
export interface ClaimOutcome {
  readonly index: number;
  readonly kind: IdentityKind;
  readonly rawRef: string;
  readonly sourceLine?: number;
  readonly status: ClaimStatus;
  readonly id?: StableId;
  readonly candidateIds: readonly StableId[];
  /** 旧的、不合格式的既有 ID，保留为来源别名，不被原地假称兼容。 */
  readonly sourceAlias?: string;
  readonly fullHash?: string;
  readonly reason?: string;
  readonly applied: false;
  readonly source: LegacySource;
}

export interface ClaimSummary {
  readonly total: number;
  readonly validated: number;
  readonly candidate: number;
  readonly ambiguous: number;
  readonly needsReview: number;
}

function legacySourceOf(record: EntityClaimInput): LegacySource {
  return {
    kind: record.kind,
    sourceFingerprint: record.sourceFingerprint,
    position: record.position === null ? null : [...record.position],
    migrationVersion: record.migrationVersion,
    identityKnown: record.identityKnown,
    ...(record.legacyId !== undefined ? { legacyId: record.legacyId } : {}),
    ...(record.originalSlotId !== undefined ? { originalSlotId: record.originalSlotId } : {}),
    ...(record.parserVersion !== undefined ? { parserVersion: record.parserVersion } : {}),
  };
}

function outcome(record: EntityClaimInput, index: number, status: ClaimStatus, extra: Partial<Omit<ClaimOutcome, 'index' | 'kind' | 'rawRef' | 'status' | 'applied' | 'source'>> = {}): ClaimOutcome {
  return {
    index,
    kind: record.kind,
    rawRef: record.rawRef,
    sourceLine: record.sourceLine,
    status,
    candidateIds: [],
    applied: false,
    source: legacySourceOf(record),
    ...extra,
  };
}

/**
 * 批量认领，输出与输入等长同序：每条记录都落在一个明确状态里，不凭空消失。
 * 确定性映射复用 C3 backfillLegacyBatch 的碰撞/非双射隔离。
 */
export async function claimEntityIdentities(records: readonly EntityClaimInput[], context: ClaimContext = {}): Promise<readonly ClaimOutcome[]> {
  const outcomes: (ClaimOutcome | undefined)[] = new Array(records.length);
  const pending: { index: number; source: LegacySource }[] = [];
  const { scope, candidates } = context;
  const canResolveNames = !!scope && !!candidates && candidates.length > 0;

  records.forEach((record, index) => {
    if (isStableId(record.legacyId, record.kind)) {
      if (canResolveNames) {
        const match = candidates!.find(candidate => candidate.id === record.legacyId && candidate.kind === record.kind
          && candidate.storeId === scope!.storeId && candidate.slotId === scope!.slotId && candidate.branchId === scope!.branchId);
        if (!match) {
          outcomes[index] = outcome(record, index, 'needsReview', { id: record.legacyId, reason: 'existing stable ID is not in the accessible snapshot' });
          return;
        }
        if (match.archived) {
          outcomes[index] = outcome(record, index, 'needsReview', { id: record.legacyId, candidateIds: [record.legacyId], reason: 'existing stable ID is archived; active use needs a controlled restore' });
          return;
        }
      }
      outcomes[index] = outcome(record, index, 'validated', { id: record.legacyId, reason: canResolveNames ? 'existing stable ID verified in snapshot' : 'existing stable ID verified by format only; existence not checked' });
      return;
    }

    if (canResolveNames && record.rawRef.trim()) {
      const resolution = resolveEntity({
        ...scope!,
        expectedKind: record.kind,
        raw: record.rawRef,
        source: record.sourceLine !== undefined ? `line ${record.sourceLine}` : 'unspecified',
        strategyVersion: 'exact-v1',
        lifecycle: 'active',
        candidates: candidates!,
      });
      if (resolution.status === 'ambiguous') {
        outcomes[index] = outcome(record, index, 'ambiguous', { candidateIds: [...resolution.candidateIds], reason: 'ambiguous reference; candidates are kept and never merged' });
        return;
      }
      if (resolution.status === 'archived') {
        outcomes[index] = outcome(record, index, 'needsReview', { candidateIds: [...(resolution.candidateIds ?? [])], reason: 'reference resolves only to an archived entity' });
        return;
      }
      if (resolution.status === 'resolved') {
        if (resolution.matchedBy === 'id') {
          outcomes[index] = outcome(record, index, 'validated', { id: resolution.id, reason: 'explicit stable ID verified in snapshot' });
        } else {
          outcomes[index] = outcome(record, index, 'needsReview', { candidateIds: [resolution.id], reason: 'name/alias is a label, not an ID; unique candidate requires confirmation' });
        }
        return;
      }
    }

    pending.push({ index, source: legacySourceOf(record) });
  });

  if (pending.length) {
    const results = await backfillLegacyBatch(pending.map(item => item.source));
    results.forEach((result, position) => {
      const { index } = pending[position];
      const record = records[index];
      if (result.status === 'mapped') {
        outcomes[index] = outcome(record, index, 'candidate', {
          id: result.id,
          fullHash: result.fullHash,
          ...(result.sourceAlias !== undefined ? { sourceAlias: result.sourceAlias } : {}),
          reason: 'deterministic source mapping; candidate is not applied',
        });
      } else {
        outcomes[index] = outcome(record, index, 'needsReview', { reason: result.reason });
      }
    });
  }

  return outcomes.map((item, index) => {
    if (!item) throw new Error(`claim outcome missing for record ${index}`);
    return item;
  });
}

/** 单条认领的最小入口；仍不写回记录。 */
export async function claimEntityIdentity(record: EntityClaimInput, context: ClaimContext = {}): Promise<ClaimOutcome> {
  const [only] = await claimEntityIdentities([record], context);
  return only;
}

export function summarizeClaims(outcomes: readonly ClaimOutcome[]): ClaimSummary {
  return {
    total: outcomes.length,
    validated: outcomes.filter(item => item.status === 'validated').length,
    candidate: outcomes.filter(item => item.status === 'candidate').length,
    ambiguous: outcomes.filter(item => item.status === 'ambiguous').length,
    needsReview: outcomes.filter(item => item.status === 'needsReview').length,
  };
}
