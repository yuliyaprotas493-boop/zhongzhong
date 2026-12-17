import type { IdentityErrorCode, TransactionResult } from '../../types';
import { createStableId } from '../ids/id';
import { committedResult, duplicateResult, rejectedResult } from '../ids/result';
import {
  isAuthoritativeProvenance, requireProvenance, requireText,
  type CommitContext, type Provenance,
} from './common';

/**
 * Death is a confirmed historical event plus the current life state.
 * A reported death is only a cognition until confirmed. Ordinary progression
 * never writes a dead person back to life; revival has no enabled path here.
 */
export type LifeStatus = 'alive' | 'dead' | 'unknown';

export interface DeathReport {
  readonly id: string;
  readonly eventId: string;
  readonly source: Provenance;
  readonly status: 'rumor' | 'confirmed' | 'refuted';
  readonly at: string | null;
}

export interface DeathErratum {
  readonly id: string;
  readonly erratumEventId: string;
  readonly source: Provenance;
  readonly reason: string;
  readonly at: string | null;
}

export interface LifeState {
  readonly status: LifeStatus;
  readonly confirmed: boolean;
  readonly deathEventId: string | null;
  readonly aliveEventId: string | null;
  readonly reports: readonly DeathReport[];
  readonly errata: readonly DeathErratum[];
}

export interface LifeTransition {
  readonly state: LifeState;
  readonly result: TransactionResult;
}

export interface DeathReportInput {
  readonly eventId: string;
  readonly source: Provenance;
  readonly at?: string | null;
}

export interface DeathErratumInput {
  readonly erratumEventId: string;
  readonly source: Provenance;
  readonly reason: string;
  readonly at?: string | null;
}

export function initialLife(): LifeState {
  return { status: 'unknown', confirmed: false, deathEventId: null, aliveEventId: null, reports: [], errata: [] };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'Invalid input';
}

function committed(context: CommitContext, state: LifeState, outcome: unknown): LifeTransition {
  return { state, result: committedResult({ batchId: context.batchId, revision: context.revision, outcomes: [outcome], pendingIds: [] }) };
}

function rejected(state: LifeState, details: string, code: IdentityErrorCode = 'INVARIANT_VIOLATION'): LifeTransition {
  return { state, result: rejectedResult({ code, details }) };
}

/** A rumor is a cognition, never the world's life state. */
export function reportDeathRumor(state: LifeState, input: DeathReportInput): LifeState {
  const eventId = requireText(input.eventId, 'death event ID');
  const source = requireProvenance(input.source);
  if (state.status === 'dead') return state;
  const report: DeathReport = { id: createStableId('entry'), eventId, source, status: 'rumor', at: input.at ?? null };
  return { ...state, reports: [...state.reports, report] };
}

export function confirmDeath(state: LifeState, input: DeathReportInput, context: CommitContext): LifeTransition {
  let eventId: string;
  let source: Provenance;
  try {
    eventId = requireText(input.eventId, 'death event ID');
    source = requireProvenance(input.source);
  } catch (error) {
    return rejected(state, message(error));
  }
  if (!isAuthoritativeProvenance(source)) return rejected(state, '确认死亡需要已提交的权威事件或结算，不接受传闻');
  if (state.status === 'dead') {
    if (state.deathEventId === eventId) {
      const original = committedResult({ batchId: context.batchId, revision: context.revision, outcomes: [{ deathEventId: eventId, alreadyConfirmed: true }], pendingIds: [] });
      return { state, result: duplicateResult(original) };
    }
    return rejected(state, '人物已被另一死亡事件确认，不能覆盖', 'CONFLICT');
  }
  const report: DeathReport = { id: createStableId('entry'), eventId, source, status: 'confirmed', at: input.at ?? null };
  const next: LifeState = { ...state, status: 'dead', confirmed: true, deathEventId: eventId, aliveEventId: null, reports: [...state.reports, report] };
  return committed(context, next, { deathEventId: eventId });
}

/**
 * A confirmed misreport is corrected by an appended, sourced erratum that keeps
 * the original record. The resulting status is `unknown`, not `alive`: the death
 * record is no longer supported, but nobody has confirmed the person is alive.
 */
export function appendDeathErratum(state: LifeState, input: DeathErratumInput, context: CommitContext): LifeTransition {
  try {
    const erratumEventId = requireText(input.erratumEventId, 'erratum event ID');
    const source = requireProvenance(input.source);
    const reason = requireText(input.reason, 'erratum reason');
    if (!isAuthoritativeProvenance(source)) return rejected(state, '死亡勘误需要已提交的权威事件或结算');
    if (state.status !== 'dead' || !state.deathEventId) return rejected(state, '没有已确认的死亡可勘误', 'CONFLICT');
    const erratum: DeathErratum = { id: createStableId('entry'), erratumEventId, source, reason, at: input.at ?? null };
    const reports = state.reports.map(report => report.eventId === state.deathEventId && report.status === 'confirmed' ? { ...report, status: 'refuted' as const } : report);
    const next: LifeState = { ...state, status: 'unknown', confirmed: false, deathEventId: null, reports, errata: [...state.errata, erratum] };
    return committed(context, next, { erratumEventId, previousDeathEventId: state.deathEventId });
  } catch (error) {
    return rejected(state, message(error));
  }
}

export function confirmAlive(state: LifeState, input: DeathReportInput, context: CommitContext): LifeTransition {
  try {
    const eventId = requireText(input.eventId, 'alive evidence event ID');
    const source = requireProvenance(input.source);
    if (!isAuthoritativeProvenance(source)) return rejected(state, '确认存活需要已提交的权威事件或结算');
    if (state.status === 'dead') return rejected(state, '已确认死亡的人物不能直接改判存活；必须先有出处的死亡勘误', 'CONFLICT');
    const next: LifeState = { ...state, status: 'alive', confirmed: true, aliveEventId: eventId, deathEventId: null };
    return committed(context, next, { aliveEventId: eventId });
  } catch (error) {
    return rejected(state, message(error));
  }
}

/** Ordinary progression is refused after death and never changes the life status. */
export function ordinaryAdvance(state: LifeState, input: { eventId: string; source: Provenance }, context: CommitContext): LifeTransition {
  try {
    const eventId = requireText(input.eventId, 'advance event ID');
    const source = requireProvenance(input.source);
    if (state.status === 'dead') return rejected(state, '人物已确认死亡，普通推进不能将其写活；复生需世界规则与产品决策明确授权');
    return committed(context, state, { advanceEventId: eventId, source: source.kind, lifeStatus: state.status });
  } catch (error) {
    return rejected(state, message(error));
  }
}

/**
 * The single explicit refusal point for revival. A legitimate revival rule is a
 * product decision that has not been made, so this always rejects and never
 * mutates the state. There is deliberately no flag or override.
 */
export function revive(state: LifeState, _context: CommitContext): LifeTransition {
  return { state, result: rejectedResult({ code: 'INVARIANT_VIOLATION', details: '复生默认拒绝：需要世界规则与产品决策明确授权，本模块不提供后门' }) };
}
