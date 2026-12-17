// NarrativeEvent 目标形状：事实、参与者、变化、来源、因果、可见性、修订链。
// 本模块只产生不可变事件版本与候选操作，不写 eventLog、不写存档。
// 事实与评价分开：评价是独立记录，引用事件但不改写事件内容。
import type { StableId } from '../../types';
import { createStableId, isStableId } from '../ids';
import { canonicalJson, contentFingerprint } from './canonical';
import type { WorldClockState } from './clock';
import {
  isSourceRef, isTrustedSource, known, unknown, UNKNOWN_VISIBILITY,
  type CausalRef, type ChangeRef, type FactStatement, type FactStatus,
  type MaybeKnown, type ParticipantRef, type SourceRef, type TrustLevel, type Visibility,
} from './types';

export const EVENT_SCHEMA_VERSION = 1 as const;
export const EVENT_FINGERPRINT_DOMAIN = 'wanshi-history-event-v1';
export const SOURCE_FINGERPRINT_DOMAIN = 'wanshi-history-sources-v1';

export type EventStatus = 'active' | 'closed' | 'void';

/** 事件版本键：同一 eventId 的版本链按 revision 排序；键在引用中无歧义。 */
export type EventVersionKey = string;

export function versionKey(eventId: string, revision: number): EventVersionKey {
  return eventId + '@' + revision;
}

export function parseVersionKey(key: string): { eventId: string; revision: number } | null {
  const index = key.lastIndexOf('@');
  if (index <= 0) return null;
  const revision = Number(key.slice(index + 1));
  if (!Number.isSafeInteger(revision) || revision < 1) return null;
  return { eventId: key.slice(0, index), revision };
}

/** 事件发生时的世界时间读数：只来自已提交时钟，不接受模型随口报的时间。 */
export interface WorldTimeReading {
  readonly branchId: string;
  readonly clockRevision: number;
  readonly ticks: number;
  readonly anchor: MaybeKnown<string>;
}

export function worldTimeFromClock(clock: WorldClockState): MaybeKnown<WorldTimeReading> {
  if (clock.elapsedTicks === null) return unknown('no trusted baseline for this branch');
  return known({ branchId: clock.branchId, clockRevision: clock.revision, ticks: clock.elapsedTicks, anchor: clock.anchor });
}

/** 生命周期操作元数据：操作者、理由、证据与实际时间元数据。 */
export interface EventLifecycleMeta {
  readonly operator: string;
  readonly reason: string;
  readonly evidence: readonly SourceRef[];
  readonly at: number;
}

/** 不可变事件版本。字段缺失一律显式未知，不以空集合或零代替。 */
export interface NarrativeEvent {
  readonly schemaVersion: typeof EVENT_SCHEMA_VERSION;
  readonly eventId: StableId;
  readonly revision: number;
  readonly branchId: string;
  readonly storeId: MaybeKnown<string>;
  readonly slotId: MaybeKnown<string>;
  /** 分支内提交顺序（单调递增，跨版本唯一）。 */
  readonly sequence: number;
  /** 幕序元数据（消息下标），不是世界时间。 */
  readonly turn: number;
  /** 现实时间元数据，只用于排序，不是世界时间。 */
  readonly at: number;
  readonly kind: string;
  readonly fact: FactStatement;
  readonly participants: MaybeKnown<readonly ParticipantRef[]>;
  /** REPORT-250：参与者超帽未列数（shown+未列=全量）；无未列缺省，旧档合法。 */
  readonly participantsOmitted?: number;
  readonly changes: MaybeKnown<readonly ChangeRef[]>;
  readonly sourceRefs: readonly SourceRef[];
  readonly causes: MaybeKnown<readonly CausalRef[]>;
  readonly consequences: MaybeKnown<readonly CausalRef[]>;
  readonly visibility: Visibility;
  readonly worldTime: MaybeKnown<WorldTimeReading>;
  readonly status: EventStatus;
  readonly lifecycle: EventLifecycleMeta | null;
  /** 指向前一版本键；首版为 null。 */
  readonly revises: EventVersionKey | null;
  /** 内容指纹（覆盖来源）；同 ID 同版本异内容必须拒绝。 */
  readonly fingerprint: string;
  /** 只覆盖来源引用的指纹，便于单独核验来源。 */
  readonly sourceFingerprint: string;
}

/** 写入草案：字段可缺，缺失在封存时变成显式未知。 */
export interface EventDraft {
  /** 重试/迁移可带稳定 ID；必须是 C3 合法 event ID，否则不静默替换而是拒绝。 */
  readonly eventId?: StableId;
  readonly revision?: number;
  readonly revises?: EventVersionKey | null;
  readonly kind: string;
  readonly fact: { readonly summary: string; readonly status?: FactStatus };
  readonly participants?: MaybeKnown<readonly ParticipantRef[]>;
  readonly participantsOmitted?: number;
  readonly changes?: MaybeKnown<readonly ChangeRef[]>;
  readonly sourceRefs?: readonly SourceRef[];
  readonly causes?: MaybeKnown<readonly CausalRef[]>;
  readonly consequences?: MaybeKnown<readonly CausalRef[]>;
  readonly visibility?: Visibility;
  readonly worldTime?: MaybeKnown<WorldTimeReading>;
  readonly turn?: number;
  readonly at?: number;
  readonly status?: EventStatus;
  readonly lifecycle?: EventLifecycleMeta | null;
}

export interface EventSealContext {
  readonly branchId: string;
  readonly storeId?: string | null;
  readonly slotId?: string | null;
  readonly sequence: number;
  readonly turn: number;
  readonly at: number;
  /** 本分支已提交时钟；提供时用于校验/补全事件时间读数。 */
  readonly clock?: WorldClockState;
}

export type SealResult =
  | { readonly ok: true; readonly event: NarrativeEvent; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly reason: string };

type EventBody = Omit<NarrativeEvent, 'fingerprint' | 'sourceFingerprint'>;

async function sealBody(body: EventBody): Promise<NarrativeEvent> {
  const [fingerprint, sourceFingerprint] = await Promise.all([
    contentFingerprint(EVENT_FINGERPRINT_DOMAIN, body),
    contentFingerprint(SOURCE_FINGERPRINT_DOMAIN, body.sourceRefs),
  ]);
  return { ...body, fingerprint, sourceFingerprint };
}

function validSequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function normalizeSourceRefs(input: readonly SourceRef[] | undefined, warnings: string[]): SourceRef[] {
  if (!input || !input.length) {
    warnings.push('no source recorded; stored as an unresolved source, not as proof');
    return [{ kind: 'other', ref: 'unrecorded', trust: 'unknown', resolution: 'unresolved' }];
  }
  return input.map(ref => ({ ...ref }));
}

function normalizeFact(draft: EventDraft, sources: readonly SourceRef[], warnings: string[]): FactStatement {
  const summary = draft.fact.summary.trim();
  let status: FactStatus = draft.fact.status ?? 'pending';
  if (status === 'confirmed' && !sources.some(isTrustedSource)) {
    warnings.push('confirmed claim without a resolved host/rule source was kept as pending');
    status = 'pending';
  }
  return { summary, status };
}

function normalizeWorldTime(draft: EventDraft, context: EventSealContext): MaybeKnown<WorldTimeReading> {
  if (draft.worldTime) return draft.worldTime;
  if (context.clock) return worldTimeFromClock(context.clock);
  return unknown('no committed world clock supplied');
}

/** 封存一个新事件版本。返回纯数据，不落任何存储。 */
export async function sealEvent(draft: EventDraft, context: EventSealContext): Promise<SealResult> {
  const warnings: string[] = [];
  if (!context.branchId.trim()) return { ok: false, reason: 'branchId required' };
  if (!draft.kind.trim()) return { ok: false, reason: 'event kind required' };
  if (!draft.fact.summary.trim()) return { ok: false, reason: 'fact summary required' };
  if (!validSequence(context.sequence)) return { ok: false, reason: 'sequence must be a non-negative safe integer' };
  if (!validSequence(context.turn)) return { ok: false, reason: 'turn must be a non-negative safe integer' };
  if (typeof context.at !== 'number' || !Number.isFinite(context.at) || context.at < 0) return { ok: false, reason: 'at must be a finite non-negative timestamp' };

  let eventId: StableId;
  if (draft.eventId !== undefined) {
    if (!isStableId(draft.eventId, 'event')) return { ok: false, reason: 'eventId is not a canonical C3 event identity' };
    eventId = draft.eventId;
  } else {
    eventId = createStableId('event');
  }

  const revision = draft.revision ?? 1;
  if (!Number.isSafeInteger(revision) || revision < 1) return { ok: false, reason: 'revision must be a positive safe integer' };
  const revises = draft.revises ?? null;
  if (revision === 1 && revises !== null) return { ok: false, reason: 'first version cannot revise another version' };
  if (revision > 1) {
    const previous = revises ? parseVersionKey(revises) : null;
    if (!previous || previous.eventId !== eventId || previous.revision !== revision - 1) {
      return { ok: false, reason: 'revision ' + revision + ' must revise the immediately preceding version of the same event' };
    }
  }

  if (draft.participantsOmitted !== undefined &&
      (!Number.isSafeInteger(draft.participantsOmitted) || draft.participantsOmitted < 1))
    return { ok: false, reason: 'participantsOmitted must be a positive safe integer' };
  const sourceRefs = normalizeSourceRefs(draft.sourceRefs, warnings);
  const badSource = sourceRefs.find(ref => !isSourceRef(ref));
  if (badSource) return { ok: false, reason: 'invalid source reference' };

  const status: EventStatus = draft.status ?? 'active';
  if (status !== 'active') {
    if (!draft.lifecycle || !draft.lifecycle.operator.trim()) return { ok: false, reason: status + ' version requires lifecycle metadata with an operator' };
    if (status === 'void' && !draft.lifecycle.reason.trim()) return { ok: false, reason: 'void requires a reason' };
  }

  const worldTime = normalizeWorldTime(draft, context);
  if (worldTime.known) {
    if (worldTime.value.branchId !== context.branchId) return { ok: false, reason: 'world time reading belongs to a different branch' };
    if (!Number.isSafeInteger(worldTime.value.ticks) || worldTime.value.ticks < 0) return { ok: false, reason: 'world time ticks must be a non-negative safe integer' };
    if (!Number.isSafeInteger(worldTime.value.clockRevision) || worldTime.value.clockRevision < 0) return { ok: false, reason: 'world time clock revision invalid' };
    if (context.clock) {
      if (context.clock.branchId !== context.branchId) return { ok: false, reason: 'clock belongs to a different branch' };
      if (worldTime.value.clockRevision > context.clock.revision) return { ok: false, reason: 'world time reading is newer than the committed clock' };
      if (context.clock.elapsedTicks !== null && worldTime.value.ticks > context.clock.elapsedTicks) return { ok: false, reason: 'world time reading is ahead of the committed clock' };
      if (context.clock.elapsedTicks === null) return { ok: false, reason: 'event claims absolute world time while the branch baseline is unknown' };
    }
  }

  const body: EventBody = {
    schemaVersion: EVENT_SCHEMA_VERSION,
    eventId,
    revision,
    branchId: context.branchId,
    storeId: context.storeId === undefined || context.storeId === null ? unknown('store not recorded') : known(context.storeId),
    slotId: context.slotId === undefined || context.slotId === null ? unknown('slot not recorded') : known(context.slotId),
    sequence: context.sequence,
    turn: context.turn,
    at: context.at,
    kind: draft.kind.trim(),
    fact: normalizeFact(draft, sourceRefs, warnings),
    participants: draft.participants ?? unknown('participants not recorded'),
    ...(draft.participantsOmitted ? { participantsOmitted: draft.participantsOmitted } : {}),
    changes: draft.changes ?? unknown('changes not recorded'),
    sourceRefs,
    causes: draft.causes ?? unknown('causes not recorded'),
    consequences: draft.consequences ?? unknown('consequences not recorded'),
    visibility: draft.visibility ?? UNKNOWN_VISIBILITY,
    worldTime,
    status,
    lifecycle: draft.lifecycle ?? null,
    revises,
  };
  return { ok: true, event: await sealBody(body), warnings };
}

/** 重算并核对内容与来源指纹；归档恢复与导入前使用。 */
export async function verifyEventFingerprint(event: NarrativeEvent): Promise<boolean> {
  const { fingerprint, sourceFingerprint, ...body } = event;
  const actual = await contentFingerprint(EVENT_FINGERPRINT_DOMAIN, body);
  const actualSources = await contentFingerprint(SOURCE_FINGERPRINT_DOMAIN, event.sourceRefs);
  return actual === fingerprint && actualSources === sourceFingerprint;
}

/* —— 修订链与生命周期投影（append-only：旧版本不改，链由 revises 回溯） —— */

export function revisionChain(events: readonly NarrativeEvent[], eventId: string): readonly NarrativeEvent[] {
  return events.filter(event => event.eventId === eventId).slice().sort((a, b) => a.revision - b.revision);
}

export function latestVersion(events: readonly NarrativeEvent[], eventId: string): NarrativeEvent | undefined {
  const chain = revisionChain(events, eventId);
  return chain[chain.length - 1];
}

/** 由链推导“被谁修订”，不写回旧版本。 */
export function revisedBy(event: NarrativeEvent, events: readonly NarrativeEvent[]): EventVersionKey | null {
  const target = versionKey(event.eventId, event.revision);
  const next = events.find(candidate => candidate.revises === target);
  return next ? versionKey(next.eventId, next.revision) : null;
}

/** 作废是终态：链上出现 void 版本后不再接受任何生命周期或修订操作。 */
export function isTerminalVoid(event: NarrativeEvent): boolean {
  return event.status === 'void';
}

export type VersionOpResult =
  | { readonly ok: true; readonly event: NarrativeEvent; readonly deduped: boolean }
  | { readonly ok: false; readonly reason: string };

export type RevisionOpResult =
  | { readonly ok: true; readonly versions: readonly NarrativeEvent[] }
  | { readonly ok: false; readonly reason: string };

function nextVersionBase(original: NarrativeEvent, context: EventSealContext, status: EventStatus, lifecycle: EventLifecycleMeta | null): EventBody {
  return {
    schemaVersion: EVENT_SCHEMA_VERSION,
    eventId: original.eventId,
    revision: original.revision + 1,
    branchId: original.branchId,
    storeId: original.storeId,
    slotId: original.slotId,
    sequence: context.sequence,
    turn: context.turn,
    at: context.at,
    kind: original.kind,
    fact: original.fact,
    participants: original.participants,
    ...(original.participantsOmitted ? { participantsOmitted: original.participantsOmitted } : {}),
    changes: original.changes,
    sourceRefs: original.sourceRefs,
    causes: original.causes,
    consequences: original.consequences,
    visibility: original.visibility,
    worldTime: original.worldTime,
    status,
    lifecycle,
    revises: versionKey(original.eventId, original.revision),
  };
}

export async function closeEventVersion(original: NarrativeEvent, input: { operator: string; note?: string; at: number }, context: EventSealContext): Promise<VersionOpResult> {
  if (original.status === 'void') return { ok: false, reason: 'void is terminal; a void version cannot be closed' };
  if (original.status === 'closed') return { ok: true, event: original, deduped: true };
  if (!input.operator.trim()) return { ok: false, reason: 'close requires an operator' };
  const lifecycle: EventLifecycleMeta = { operator: input.operator, reason: (input.note ?? '').trim(), evidence: [], at: input.at };
  return { ok: true, event: await sealBody(nextVersionBase(original, context, 'closed', lifecycle)), deduped: false };
}

export async function voidEventVersion(original: NarrativeEvent, input: { operator: string; reason: string; evidence?: readonly SourceRef[]; at: number }, context: EventSealContext): Promise<VersionOpResult> {
  if (original.status === 'void') return { ok: true, event: original, deduped: true };
  if (!input.operator.trim()) return { ok: false, reason: 'void requires an operator' };
  if (!input.reason.trim()) return { ok: false, reason: 'void requires a reason for traceability' };
  const lifecycle: EventLifecycleMeta = { operator: input.operator, reason: input.reason.trim(), evidence: input.evidence ?? [], at: input.at };
  return { ok: true, event: await sealBody(nextVersionBase(original, context, 'void', lifecycle)), deduped: false };
}

/**
 * 更正：同一批里先作废原版本、再追加更正版本（chain: orig ← void ← corrected）。
 * 必须给出理由与至少一条已解析来源；失败时两个版本都不产生。
 */
export async function reviseEventVersion(
  original: NarrativeEvent,
  patch: Partial<Pick<EventDraft, 'fact' | 'kind' | 'participants' | 'participantsOmitted' | 'changes' | 'causes' | 'consequences' | 'visibility' | 'worldTime'>>,
  input: { operator: string; reason: string; evidence: readonly SourceRef[]; at: number },
  context: EventSealContext,
): Promise<RevisionOpResult> {
  if (original.status === 'void') return { ok: false, reason: 'void is terminal; a void version cannot be revised' };
  if (!input.operator.trim()) return { ok: false, reason: 'revision requires an operator' };
  if (!input.reason.trim()) return { ok: false, reason: 'revision requires a reason' };
  if (!input.evidence.length || !input.evidence.every(isSourceRef) || !input.evidence.some(isTrustedSource)) {
    return { ok: false, reason: 'revision requires at least one resolved host/rule source as evidence' };
  }
  const voidMeta: EventLifecycleMeta = { operator: input.operator, reason: '已修订：' + input.reason.trim(), evidence: input.evidence, at: input.at };
  const voided = await sealBody(nextVersionBase(original, context, 'void', voidMeta));
  const mergedSources = [...original.sourceRefs];
  for (const ref of input.evidence) if (!mergedSources.some(existing => canonicalJson(existing) === canonicalJson(ref))) mergedSources.push(ref);
  const corrected: EventBody = {
    ...nextVersionBase(voided, { ...context, sequence: context.sequence + 1 }, 'active', { operator: input.operator, reason: input.reason.trim(), evidence: input.evidence, at: input.at }),
    sourceRefs: mergedSources,
    kind: patch.kind?.trim() || original.kind,
    fact: patch.fact ? { summary: patch.fact.summary.trim(), status: patch.fact.status ?? original.fact.status } : original.fact,
    participants: patch.participants ?? original.participants,
    ...(patch.participantsOmitted !== undefined
      ? (patch.participantsOmitted > 0 ? { participantsOmitted: patch.participantsOmitted } : { participantsOmitted: undefined })
      : {}),
    changes: patch.changes ?? original.changes,
    causes: patch.causes ?? original.causes,
    consequences: patch.consequences ?? original.consequences,
    visibility: patch.visibility ?? original.visibility,
    worldTime: patch.worldTime ?? original.worldTime,
  };
  if (!corrected.fact.summary) return { ok: false, reason: 'revision fact summary required' };
  const sealedCorrected = await sealBody(corrected);
  return { ok: true, versions: [voided, sealedCorrected] };
}

/* —— 评价：独立受控记录，可引用事件，绝不改写事件事实 —— */

export interface EvaluationRecord {
  readonly evaluationId: string;
  readonly targetEventId: StableId;
  readonly targetVersion: number;
  readonly author: string;
  readonly perspective: string;
  readonly text: string;
  readonly basis: readonly SourceRef[];
  readonly at: number;
  readonly trust: TrustLevel;
}

export interface EvaluationDraft {
  readonly author: string;
  readonly perspective: string;
  readonly text: string;
  readonly basis: readonly SourceRef[];
  readonly at: number;
  readonly trust?: TrustLevel;
}

export type EvaluationResult =
  | { readonly ok: true; readonly record: EvaluationRecord }
  | { readonly ok: false; readonly reason: string };

/** 追加评价到独立日志；返回新日志，不修改目标事件。 */
export function appendEvaluation(log: readonly EvaluationRecord[], target: NarrativeEvent, draft: EvaluationDraft): { result: EvaluationResult; log: readonly EvaluationRecord[] } {
  if (!draft.author.trim() || !draft.perspective.trim() || !draft.text.trim()) {
    return { result: { ok: false, reason: 'evaluation requires author, perspective and text' }, log };
  }
  if (!draft.basis.length || !draft.basis.every(isSourceRef)) {
    return { result: { ok: false, reason: 'evaluation requires valid basis references' }, log };
  }
  const record: EvaluationRecord = {
    evaluationId: createStableId('entry'),
    targetEventId: target.eventId,
    targetVersion: target.revision,
    author: draft.author.trim(),
    perspective: draft.perspective.trim(),
    text: draft.text.trim(),
    basis: draft.basis.map(ref => ({ ...ref })),
    at: draft.at,
    trust: draft.trust ?? 'ai',
  };
  return { result: { ok: true, record }, log: [...log, record] };
}

export function evaluationsFor(log: readonly EvaluationRecord[], eventId: string): readonly EvaluationRecord[] {
  return log.filter(record => record.targetEventId === eventId);
}

/* —— 已确认事实投影：无证主张永不进入 —— */

export interface ConfirmedFact {
  readonly eventId: StableId;
  readonly version: number;
  readonly fact: FactStatement;
}

export function isConfirmedFact(event: NarrativeEvent): boolean {
  return event.fact.status === 'confirmed'
    && event.status !== 'void'
    && event.sourceRefs.some(isTrustedSource);
}

/** 只投影已确认且未作废的事实；pending 与 legacy-unverified 保留在事件里但不冒充事实。 */
export function confirmedFactProjection(events: readonly NarrativeEvent[]): readonly ConfirmedFact[] {
  return events.filter(isConfirmedFact).map(event => ({ eventId: event.eventId, version: event.revision, fact: event.fact }));
}
