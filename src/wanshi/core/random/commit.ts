/**
 * RandomOutcome commit seam (C2-W2).
 *
 * A draw is only a fact once it is committed: same event + same conditions
 * must replay the same result after refresh, model swap or save reload, and a
 * failed submit must leave nothing behind. This file is the seam, not the
 * gate: it builds the canonical commit batch, hands it to a caller-supplied
 * submit function, and only flips `committed` to true when that function
 * reports committed/duplicate. It writes nothing itself — no memory-first
 * write, no side channel around the transaction gate.
 *
 * GATE GAP 已接通（W-GATE-KINDS，2026-12-11）：execute() 已接 random.commit kind，
 * commitRandomOutcome 传真门作 submit 函数时可返回 committed/duplicate（G8 真缝已验）。
 * 仍待下一波：调用方把抽取结果拼进 random.commit 批并经真门落盘（opening_draw 的
 * 生产落盘未接、跨局 recent 携带未做，见 W-C1-W2C-A 报告边界）。
 */
import { sha256 } from './sha256';
import type { RandomOutcome } from './draw';

export interface RandomCommitScope {
  slotId: string;
  branchId: string;
  /** Slot revision the batch is based on (gate compares it). */
  baseRevision: number;
  rulesVersion?: string;
  actor?: string;
  cause?: string;
}

/** Minimal structural shape a submit function must return. execute()'s
 * TransactionResult adapts to this; the seam does not import the gate. */
export type RandomCommitGateResult =
  | { status: 'committed' | 'duplicate'; revision: number }
  | { status: 'rejected'; code: string; details: string };

export type RandomCommitSubmit = (batch: RandomCommitBatch) => Promise<RandomCommitGateResult>;

export interface RandomCommitBatch {
  schemaVersion: 1;
  rulesVersion: string;
  storeId: 'wanshi';
  slotId: string;
  branchId: string;
  baseRevision: number;
  batchId: string;
  actor: string;
  cause: string;
  commands: [{
    kind: 'random.commit';
    commandId: string;
    payload: {
      eventId: string;
      streamId: string;
      attemptId: string;
      algorithmVersion: number;
      ruleVersion: string;
      sampledValue: number;
      outcome: unknown;
      conditionKey: string;
    };
  }];
}

export type RandomCommitStatus = 'committed' | 'duplicate' | 'rejected';

export interface RandomCommitResult<T> {
  outcome: RandomOutcome<T>;
  status: RandomCommitStatus;
  /** Why a submission was rejected (gate code + details, or a submit throw). */
  reason?: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** Canonical JSON: sorted keys, recursive — same outcome → same string. */
export function canonicalOutcomeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalOutcomeJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${canonicalOutcomeJson(obj[k])}`).join(',')}}`;
}

/**
 * Deterministic batch id: same slot + same outcome → same batchId, so a
 * retry of the same submission is a duplicate, never a second draw.
 * The sampled value is part of the identity: a different draw is a
 * different submission, not a replay.
 */
export function randomCommitBatchId<T>(slotId: string, outcome: RandomOutcome<T>): string {
  const identity = canonicalOutcomeJson({
    slotId,
    eventId: outcome.eventId,
    streamId: outcome.streamId,
    attemptId: outcome.attemptId,
    algorithmVersion: outcome.algorithmVersion,
    ruleVersion: outcome.ruleVersion,
    sampledValue: outcome.sampledValue,
    outcome: outcome.outcome,
  });
  return `random-commit:${toHex(sha256(new TextEncoder().encode(identity)))}`;
}

export function buildRandomCommitBatch<T>(
  outcome: RandomOutcome<T>,
  scope: RandomCommitScope,
  conditionKey: string,
): RandomCommitBatch {
  return {
    schemaVersion: 1,
    rulesVersion: scope.rulesVersion ?? 'random-commit-v1',
    storeId: 'wanshi',
    slotId: scope.slotId,
    branchId: scope.branchId,
    baseRevision: scope.baseRevision,
    batchId: randomCommitBatchId(scope.slotId, outcome),
    actor: scope.actor ?? 'random-core',
    cause: scope.cause ?? `commit draw ${outcome.eventId}/${outcome.attemptId}`,
    commands: [{
      kind: 'random.commit',
      commandId: `random-commit:${outcome.eventId}:${outcome.attemptId}`,
      payload: {
        eventId: outcome.eventId,
        streamId: outcome.streamId,
        attemptId: outcome.attemptId,
        algorithmVersion: outcome.algorithmVersion,
        ruleVersion: outcome.ruleVersion,
        sampledValue: outcome.sampledValue,
        outcome: outcome.outcome,
        conditionKey,
      },
    }],
  };
}

/**
 * Submit one outcome. Returns the outcome with committed:true only when the
 * gate reports committed/duplicate (with the gate's revision as
 * stateRevision); on any rejection — or a throwing submit — returns the
 * outcome untouched with committed:false and the reason. Never throws for a
 * gate failure; never writes before the gate answers.
 */
export async function commitRandomOutcome<T>(
  outcome: RandomOutcome<T>,
  scope: RandomCommitScope,
  submit: RandomCommitSubmit,
  conditionKey = '',
): Promise<RandomCommitResult<T>> {
  if (!outcome || typeof outcome.eventId !== 'string' || !outcome.eventId) {
    return { outcome, status: 'rejected', reason: 'invalid outcome: missing eventId' };
  }
  if (outcome.committed) {
    return { outcome, status: 'duplicate', reason: 'outcome already committed' };
  }
  const batch = buildRandomCommitBatch(outcome, scope, conditionKey);
  let result: RandomCommitGateResult;
  try {
    result = await submit(batch);
  } catch (e) {
    return { outcome, status: 'rejected', reason: `submit threw: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (result.status === 'rejected') {
    return {
      outcome,
      status: 'rejected',
      reason: `${result.code}: ${result.details}`,
    };
  }
  return {
    outcome: { ...outcome, committed: true, stateRevision: String(result.revision) },
    status: result.status,
  };
}
