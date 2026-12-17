import type { TransactionResult } from '../../types';
import { createStableId } from '../ids/id';
import { committedResult, rejectedResult } from '../ids/result';
import { isCharacterId, type CharacterId } from './ids';
import {
  isAuthoritativeProvenance, requireProvenance, requireText,
  type CommitContext, type Provenance,
} from './common';

/**
 * Three-way material classification:
 * - fact: established only by a committed authoritative event/settlement;
 * - tendency: sourced description of observed behaviour, with counterexamples;
 * - interpretation: a labelled hypothesis with evidence and uncertainty.
 * Repetition or retelling never promotes an interpretation to a fact.
 */
export type MaterialNature = 'fact' | 'tendency' | 'interpretation';

export interface EventReference {
  readonly eventId: string;
  readonly personId: CharacterId;
  readonly role: string;
}

interface MaterialBase {
  readonly id: string;
  readonly nature: MaterialNature;
  readonly statement: string;
  readonly recordedBy: string;
  readonly source: Provenance;
}

export interface FactCorrection {
  readonly id: string;
  readonly erratum: string;
  readonly replacement: EventReference;
  readonly source: Provenance;
  readonly reason: string;
}

export interface FactMaterial extends MaterialBase {
  readonly nature: 'fact';
  readonly event: EventReference;
  readonly corrections: readonly FactCorrection[];
  readonly status: 'active' | 'amended' | 'voided';
}

export interface TendencyMaterial extends MaterialBase {
  readonly nature: 'tendency';
  readonly personId: CharacterId;
  readonly evidence: readonly EventReference[];
  readonly counterExamples: readonly EventReference[];
  readonly status: 'active' | 'withdrawn';
}

export interface InterpretationMaterial extends MaterialBase {
  readonly nature: 'interpretation';
  readonly interpreter: string;
  readonly evidence: readonly EventReference[];
  readonly uncertainty: 'low' | 'medium' | 'high';
  readonly restatements: readonly { readonly by: string; readonly note: string }[];
  readonly status: 'active' | 'withdrawn';
}

export type Material = FactMaterial | TendencyMaterial | InterpretationMaterial;

export function requireEventReference(reference: EventReference): EventReference {
  if (!reference || typeof reference.eventId !== 'string' || !reference.eventId.trim()) throw new Error('Invalid event reference');
  if (!isCharacterId(reference.personId)) throw new Error('Invalid person ID in event reference');
  requireText(reference.role, 'event role');
  return { ...reference };
}

export interface FactInput {
  readonly statement: string;
  readonly event: EventReference;
  readonly source: Provenance;
  readonly recordedBy: string;
}

export function recordFact(input: FactInput): FactMaterial {
  const statement = requireText(input.statement, 'fact statement');
  const event = requireEventReference(input.event);
  const source = requireProvenance(input.source);
  if (!isAuthoritativeProvenance(source)) throw new Error('事实只能由已提交的权威事件或结算建立');
  if (source.kind === 'committed-event' && source.ref !== event.eventId) throw new Error('事实来源必须引用同一权威事件');
  return {
    id: createStableId('entry'), nature: 'fact', statement, event, source,
    corrections: [], status: 'active', recordedBy: requireText(input.recordedBy, 'recorder'),
  };
}

export interface TendencyInput {
  readonly statement: string;
  readonly personId: CharacterId;
  readonly evidence: readonly EventReference[];
  readonly counterExamples?: readonly EventReference[];
  readonly source: Provenance;
  readonly recordedBy: string;
}

export function recordTendency(input: TendencyInput): TendencyMaterial {
  if (!isCharacterId(input.personId)) throw new Error('Invalid person ID');
  const evidence = input.evidence.map(requireEventReference);
  if (!evidence.length) throw new Error('倾向必须有已表现行为的事件出处');
  return {
    id: createStableId('entry'), nature: 'tendency',
    statement: requireText(input.statement, 'tendency statement'),
    personId: input.personId, evidence,
    counterExamples: (input.counterExamples ?? []).map(requireEventReference),
    source: requireProvenance(input.source), status: 'active',
    recordedBy: requireText(input.recordedBy, 'recorder'),
  };
}

export interface InterpretationInput {
  readonly statement: string;
  readonly interpreter: string;
  readonly evidence: readonly EventReference[];
  readonly uncertainty: 'low' | 'medium' | 'high';
  readonly source: Provenance;
  readonly recordedBy: string;
}

export function recordInterpretation(input: InterpretationInput): InterpretationMaterial {
  const evidence = input.evidence.map(requireEventReference);
  if (!evidence.length) throw new Error('解释必须标明证据');
  return {
    id: createStableId('entry'), nature: 'interpretation',
    statement: requireText(input.statement, 'interpretation statement'),
    interpreter: requireText(input.interpreter, 'interpreter'),
    evidence, uncertainty: input.uncertainty,
    source: requireProvenance(input.source), restatements: [], status: 'active',
    recordedBy: requireText(input.recordedBy, 'recorder'),
  };
}

/** Retelling appends a restatement; the material stays an interpretation. */
export function restateInterpretation(material: InterpretationMaterial, by: string, note: string): InterpretationMaterial {
  return {
    ...material,
    restatements: [...material.restatements, { by: requireText(by, 'restating party'), note: requireText(note, 'restatement note') }],
  };
}

export interface CorrectionInput {
  readonly erratum: string;
  readonly replacement: EventReference;
  readonly source: Provenance;
  readonly reason: string;
}

export interface CorrectionOutcome {
  readonly materials: readonly Material[];
  readonly erratum: FactCorrection | null;
  readonly result: TransactionResult;
}

/**
 * Correction appends an erratum plus a replacement reference. The original
 * statement is never rewritten; the fact is marked amended for the record.
 */
export function correctFact(materials: readonly Material[], factId: string, input: CorrectionInput, context: CommitContext): CorrectionOutcome {
  const index = materials.findIndex(material => material.id === factId);
  const fact = index >= 0 ? materials[index] : null;
  if (!fact || fact.nature !== 'fact') return { materials, erratum: null, result: rejectedResult({ code: 'UNRESOLVED_DEPENDENCY', details: '要纠正的事实不存在' }) };
  if (fact.status !== 'active') return { materials, erratum: null, result: rejectedResult({ code: 'CONFLICT', details: '该事实已被纠正或作废，不能重复纠正' }) };
  try {
    const replacement = requireEventReference(input.replacement);
    const source = requireProvenance(input.source);
    if (!isAuthoritativeProvenance(source)) throw new Error('事实勘误需要已提交的权威事件或结算');
    const erratum: FactCorrection = {
      id: createStableId('entry'), erratum: requireText(input.erratum, 'erratum'),
      replacement, source, reason: requireText(input.reason, 'erratum reason'),
    };
    const updated: FactMaterial = { ...fact, status: 'amended', corrections: [...fact.corrections, erratum] };
    return {
      materials: materials.map((material, i) => i === index ? updated : material),
      erratum,
      result: committedResult({
        batchId: context.batchId, revision: context.revision,
        outcomes: [{ factId, erratumId: erratum.id, replacementEventId: replacement.eventId }],
        pendingIds: [],
      }),
    };
  } catch (error) {
    return { materials, erratum: null, result: rejectedResult({ code: 'INVARIANT_VIOLATION', details: error instanceof Error ? error.message : 'Invalid erratum' }) };
  }
}
