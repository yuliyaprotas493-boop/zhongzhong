// C10 接线：旧事件写入的双写待办（内存待办，不进 GameState、不改 types.ts）。
// 旧 eventLog 仍是权威落笔；这里只攒 NarrativeEvent 草案与待核对时间跨度，
// 等回合保存时由 flush.ts 经 saveIdb 适配器落盘。
// 待办以 GameState 对象为键，只活一轮：保存即排空，丢弃即消失，与旧 eventLog 的候选态同命。
// 已提交世界时钟不住这里：它随热投影一起存在 IDB 里，flush 时读回、flush 后仍以 IDB 为准。
import type { GameState, StableId } from '../../types';
import { createStableId } from '../ids';
import { advanceWorldClock, initialWorldClock, type AuthorizedSpan, type WorldClockState } from './clock';
import { versionKey, type EventDraft } from './event';
import { known, unknown, type SourceRef } from './types';

/** 规则版本：历史域 P1（第 24 模块）；appendEvents 要求非空规则版本串。 */
export const HISTORY_RULES_VERSION = '24-p1';

/** 分支派生口径：timeline.iteration 是唯一的分支计数器；iteration 1 即主分支。 */
export function branchIdForState(state: GameState, slotBranchId = 'main'): string {
  const base = slotBranchId && slotBranchId.trim() ? slotBranchId : 'main';
  const iteration = state.timeline?.iteration ?? 1;
  return iteration <= 1 ? base : base + '#' + iteration;
}

export interface PendingHistoryDraft {
  readonly draft: EventDraft;
  /** 旧 eventLog 事件 id（幂等键），用于修订映射与归档回查。 */
  readonly legacyId: string;
  /** 修正所指的旧事件 id（correctEvent 的 revises）；flush 时再向已提交历史解析。 */
  readonly revisesLegacyId?: string;
}

export interface PendingTimeSpan {
  /** 模型报的天数原文（十进制串，不换算、不取整）。 */
  readonly days: string;
  /** [时] 行原文引用。 */
  readonly raw: string;
  readonly turn: number;
  readonly at: number;
}

export interface PendingTimelineNote {
  readonly kind: 'timeline-transition';
  readonly move: 'anchor' | 'restart' | 'next';
  readonly turn: number;
  readonly branchId: string;
  readonly at: number;
}

export interface PendingSpanVerdict {
  readonly days: string;
  readonly raw: string;
  readonly turn: number;
  readonly at: number;
  /** 始终是待核对：模型报数不是可信来源，无授权不推进。 */
  readonly status: 'pending-verification';
  readonly code: string;
  readonly reason: string;
  readonly requestedTicks?: number;
}

export interface PendingHistory {
  readonly drafts: readonly PendingHistoryDraft[];
  readonly spans: readonly PendingTimeSpan[];
  readonly notes: readonly PendingTimelineNote[];
}

interface PendingEntry {
  drafts: PendingHistoryDraft[];
  spans: PendingTimeSpan[];
  notes: PendingTimelineNote[];
  /** 旧 id → 本轮已攒的 NarrativeEvent 身份（修订链用）。 */
  legacy: Map<string, { eventId: StableId; revision: number }>;
}

let pendingByState = new WeakMap<GameState, PendingEntry>();

function entryFor(state: GameState): PendingEntry {
  let entry = pendingByState.get(state);
  if (!entry) {
    entry = { drafts: [], spans: [], notes: [], legacy: new Map() };
    pendingByState.set(state, entry);
  }
  return entry;
}

/** 仅测试用：清掉全部待办（bun test 非隔离模式下防跨文件串待办）。 */
export function resetPendingHistoryForTests(): void {
  pendingByState = new WeakMap();
}

export interface QueueHistoryDraftInput {
  readonly legacyId: string;
  readonly kind: string;
  readonly summary: string;
  readonly source: 'auto' | 'ai';
  readonly entities?: readonly string[];
  readonly personIds?: readonly StableId[];
  /** REPORT-250：实体+人物超帽未列总数，进草案封存，历史面不当全量。 */
  readonly participantsOmitted?: number;
  readonly turn: number;
  readonly at: number;
  readonly revisesLegacyId?: string;
  /** 生命周期草案（close/void 镜像）：只由 queueHistoryLifecycleDraft 经此口径带入；
   * 普通 append/correct 草案不带，封存时默认 active。 */
  readonly status?: 'closed' | 'void';
  readonly lifecycleOperator?: string;
  readonly lifecycleReason?: string;
}

/**
 * 修订身份解析（本轮内存链）：原事件本轮刚攒过时沿用其 eventId、只升 revision；
 * 跨轮的原版本由 flush 向已提交历史解析（这里只留 revisesLegacyId 待解析）。
 * 返回新草案的身份；调用方负责把身份写进 legacy 映射（后攒的同事件草案链上它）。
 */
function resolveDraftIdentity(
  entry: PendingEntry,
  input: QueueHistoryDraftInput,
): { eventId: StableId; revision: number; revises: string | null } {
  let eventId: StableId | null = null;
  let revision = 1;
  let revises: string | null = null;
  if (input.revisesLegacyId) {
    const prev = entry.legacy.get(input.revisesLegacyId);
    if (prev) {
      eventId = prev.eventId;
      revision = prev.revision + 1;
      revises = versionKey(prev.eventId, prev.revision);
    }
  }
  if (!eventId) eventId = createStableId('event');
  return { eventId, revision, revises };
}

function buildDraft(entry: PendingEntry, input: QueueHistoryDraftInput): { draft: EventDraft; eventId: StableId; revision: number } {
  const { eventId, revision, revises } = resolveDraftIdentity(entry, input);
  const sourceRefs: readonly SourceRef[] = [
    input.source === 'auto'
      ? { kind: 'event', ref: input.legacyId, trust: 'host', resolution: 'resolved' }
      : { kind: 'event', ref: input.legacyId, trust: 'ai', resolution: 'resolved' },
  ];
  const participants = [
    ...(input.entities ?? []).map(name => ({
      entityId: unknown<StableId>('no stable entity id recorded for this name'),
      role: 'mentioned',
      rawName: name,
    })),
    ...(input.personIds ?? []).map(id => ({
      entityId: known(id),
      role: 'person',
    })),
  ];
  const draft: EventDraft = {
    eventId,
    revision,
    ...(revises ? { revises } : {}),
    kind: input.kind.trim(),
    fact: { summary: input.summary.trim(), status: 'pending' },
    participants: participants.length ? known(participants) : unknown('participants not recorded'),
    ...(input.participantsOmitted ? { participantsOmitted: input.participantsOmitted } : {}),
    sourceRefs,
    turn: input.turn,
    at: input.at,
    ...(input.status ? {
      status: input.status,
      lifecycle: {
        operator: (input.lifecycleOperator ?? 'host').trim() || 'host',
        reason: (input.lifecycleReason ?? '').trim(),
        evidence: [],
        at: input.at,
      },
    } : {}),
  };
  return { draft, eventId, revision };
}

/**
 * 旧事件落笔后攒一条 NarrativeEvent 草案。
 * - 事实状态一律 pending：旧写入口的来源（ai/auto）都不是 host/rule 可信来源，绝不冒充已确认事实。
 * - eventId 在攒草案时一次生成、之后重试复用同一 id；密封时的 sequence 由 flush 按已提交热区重算。
 * - 修订：同一轮里原事件也刚攒过，直接链上；跨轮的原版本由 flush 向已提交历史解析。
 * - 同一旧 id 一轮内重复攒直接返回已有 id，不重复落条。
 */
export function queueHistoryDraft(state: GameState, input: QueueHistoryDraftInput): string | null {
  const summary = input.summary.trim();
  if (!summary || !input.kind.trim() || !input.legacyId.trim()) return null;
  const entry = entryFor(state);
  const existing = entry.legacy.get(input.legacyId);
  // 同旧 id 的 close/void 是 v2 不是重复（transfer 转记走本口径时不许丢 v2）。
  if (existing && !input.status) return existing.eventId;
  if (existing && input.status) {
    return queueHistoryLifecycleDraft(state, {
      ...input, status: input.status,
      revisesLegacyId: input.revisesLegacyId ?? input.legacyId,
    });
  }
  const { draft, eventId, revision } = buildDraft(entry, input);
  entry.drafts.push({
    draft,
    legacyId: input.legacyId,
    ...(input.revisesLegacyId ? { revisesLegacyId: input.revisesLegacyId } : {}),
  });
  entry.legacy.set(input.legacyId, { eventId, revision });
  return eventId;
}

/**
 * close/void 生命周期镜像草案（旧 closeEvent/voidEvent 调用，不走 queueHistoryDraft
 * 的 legacyId 去重——同一旧事件本轮已有 v1 草案时，close/void 是它的 v2，
 * 不是重复落条）。身份链与普通草案同口径：本轮链上内存里的前版本，跨轮由
 * flush 向已提交历史解析；攒完把 legacy 映射指到新版本，后攒的同事件草案链上它。
 * 已是终态的重复调用由旧 eventLog 的 deduped 挡下，不到这里。
 */
export function queueHistoryLifecycleDraft(
  state: GameState,
  input: QueueHistoryDraftInput & { status: 'closed' | 'void' },
): string | null {
  const summary = input.summary.trim();
  if (!summary || !input.kind.trim() || !input.legacyId.trim() || !input.revisesLegacyId) return null;
  const entry = entryFor(state);
  const { draft, eventId, revision } = buildDraft(entry, input);
  entry.drafts.push({ draft, legacyId: input.legacyId, revisesLegacyId: input.revisesLegacyId });
  entry.legacy.set(input.legacyId, { eventId, revision });
  return eventId;
}

/**
 * [时] 的模型报数只记待核对跨度候选，不推进已提交世界时钟。
 * 可信跨度来源（E13）未定之前，这里不构造任何授权、不调用推进。
 */
export function recordUnverifiedTimeSpan(state: GameState, span: PendingTimeSpan): void {
  const entry = entryFor(state);
  // 同一轮重试会重解析同一行：同天数、同原文、同幕只记一次，不重复攒待核对。
  if (entry.spans.some(s => s.days === span.days && s.raw === span.raw && s.turn === span.turn)) return;
  entry.spans.push({ ...span });
}

/**
 * 转界记录：新界分支基线未知（无可信转换依据不继承时间），restart 携带的
 * gameTime 只是旧记录值、不当已验证基线；已提交时钟本身不受转界影响。
 */
export function noteTimelineTransition(state: GameState, move: 'anchor' | 'restart' | 'next', turn: number): void {
  entryFor(state).notes.push({
    kind: 'timeline-transition',
    move,
    turn,
    branchId: branchIdForState(state),
    at: Date.now(),
  });
}

/**
 * 补攒扫描（history 补写）：待办只活内存，刷新/换对象/旁路落盘后旧 eventLog
 * 已落盘而草案丢失。保存边界拿旧日志与已提交 history 差集补攒——
 * committedLegacyIds 为已提交事件的旧 id 集合（热段 sourceRefs + 冷段 legacyId），
 * committedTriples 为 (turn|kind|summary) 兜底。已在待办里的不重复攒。
 * 返回补攒条数；跨度/note 无旧日志副本，不在此伪造。
 */
export function queueMissingHistoryDrafts(
  state: GameState,
  committedLegacyIds: ReadonlySet<string>,
  committedTriples: ReadonlySet<string>,
): number {
  const events = state.eventLog?.events ?? [];
  if (!events.length) return 0;
  const entry = entryFor(state);
  let queued = 0;
  for (const event of events) {
    if (committedLegacyIds.has(event.id)) continue;
    // 三元组兜底只认默认发生（id 无 ~ 区分后缀）；同三元组的第二次发生
    // id 带后缀、occurrenceKey 不同，只能靠 legacyId 判已提交，不许被三元组吞。
    if (!event.id.includes('~')
      && committedTriples.has(event.turn + '|' + event.kind + '|' + event.summary)) continue;
    if (entry.legacy.has(event.id)) continue;
    const personIds = (event as { personIds?: readonly StableId[] }).personIds;
    const id = queueHistoryDraft(state, {
      legacyId: event.id,
      kind: event.kind,
      summary: event.summary,
      source: event.source,
      ...(event.entities?.length ? { entities: event.entities } : {}),
      ...(personIds?.length ? { personIds } : {}),
      ...((event.entitiesOmitted || event.personIdsOmitted)
        ? { participantsOmitted: (event.entitiesOmitted || 0) + (event.personIdsOmitted || 0) } : {}),
      turn: event.turn,
      at: event.at,
    });
    if (!id) continue;
    queued++;
    if (event.status === 'closed' || event.status === 'void') {
      const lifecycle = queueHistoryLifecycleDraft(state, {
        legacyId: event.id,
        revisesLegacyId: event.id,
        kind: event.kind,
        summary: event.summary,
        source: event.source,
        turn: event.turn,
        at: event.at,
        status: event.status,
      });
      if (lifecycle) queued++;
    }
  }
  return queued;
}

export function peekPendingHistory(state: GameState): PendingHistory | null {
  const entry = pendingByState.get(state);
  if (!entry) return null;
  return { drafts: entry.drafts, spans: entry.spans, notes: entry.notes };
}

/**
 * 回滚后清理 sidecar：事实门把事件隔离/恢复原条后，内存待办里的
 * 对应草案必须同批消失，否则保存 flush 会把已回滚事件写进 history 复活。
 * 口径以当前 eventLog 为准逐条对账：
 * - 事件已不在日志（新事件被隔离/整字段回滚）→ 草案清掉；
 * - 生命周期草案（closed/void）与事件现状态不一致（终态复活被恢复、
 *   或了结被回滚）→ 清掉；
 * - 草案 kind/summary 与事件现值不一致（核心字段被改后恢复原条）→ 清掉；
 * - 转界 note 的分支与当前 timeline 分支不一致（转界被回滚）→ 清掉。
 * 待核对跨度不清理：[时] 报数与事件回滚无关，仍是待核对。
 * 返回清掉的草案+note 条数；legacy 映射按保留草案重建。
 */
export function purgePendingHistory(state: GameState): number {
  const entry = pendingByState.get(state);
  if (!entry) return 0;
  const events = new Map((state.eventLog?.events ?? []).map(e => [e.id, e]));
  let purged = 0;
  entry.drafts = entry.drafts.filter(item => {
    const event = events.get(item.legacyId);
    const keep = !!event
      && (item.draft.status === undefined || item.draft.status === event.status)
      && item.draft.kind === event.kind.trim()
      && item.draft.fact.summary === event.summary.trim()
      // 普通草案 turn 即事件 turn；生命周期草案 turn 是了结轮，不比。
      && (item.draft.status !== undefined || item.draft.turn === event.turn);
    if (!keep) purged++;
    return keep;
  });
  const branchId = branchIdForState(state);
  entry.notes = entry.notes.filter(note => {
    const keep = note.branchId === branchId;
    if (!keep) purged++;
    return keep;
  });
  if (purged) {
    entry.legacy.clear();
    for (const item of entry.drafts) {
      if (item.draft.eventId && item.draft.revision !== undefined) {
        entry.legacy.set(item.legacyId, {
          eventId: item.draft.eventId, revision: item.draft.revision,
        });
      }
    }
  }
  return purged;
}

/** 解析事务标记：记三表长度，rollback 时截回标记前（本事务攒的草案/跨度/note 全撤）。 */
export interface PendingHistoryMark {
  readonly drafts: number;
  readonly spans: number;
  readonly notes: number;
}

export function markPendingHistory(state: GameState): PendingHistoryMark {
  const entry = pendingByState.get(state);
  return {
    drafts: entry?.drafts.length ?? 0,
    spans: entry?.spans.length ?? 0,
    notes: entry?.notes.length ?? 0,
  };
}

export function rollbackPendingHistory(state: GameState, mark: PendingHistoryMark): void {
  const entry = pendingByState.get(state);
  if (!entry) return;
  entry.drafts.length = Math.min(entry.drafts.length, mark.drafts);
  entry.spans.length = Math.min(entry.spans.length, mark.spans);
  entry.notes.length = Math.min(entry.notes.length, mark.notes);
  entry.legacy.clear();
  for (const item of entry.drafts) {
    if (item.draft.eventId && item.draft.revision !== undefined) {
      entry.legacy.set(item.legacyId, {
        eventId: item.draft.eventId, revision: item.draft.revision,
      });
    }
  }
  purgePendingHistory(state);
}

/** 排空一轮待办（只在 flush 提交成功后调用；失败保留待办供下轮重试）。 */
export function takePendingHistory(state: GameState): PendingHistory | null {
  const entry = pendingByState.get(state);
  if (!entry) return null;
  pendingByState.delete(state);
  return { drafts: entry.drafts, spans: entry.spans, notes: entry.notes };
}

/**
 * 对一批待核对跨度逐条试推进：证据只有模型报数、授权为空，注定返回
 * pending-verification（UNAUTHORIZED），时钟原样不动。
 * 返回 verdict 供 flush 持久化为“待核对”，不截断、不取整、不把未知当零。
 */
export function attemptPendingSpans(
  clock: WorldClockState | null,
  branchId: string,
  spans: readonly PendingTimeSpan[],
): { verdicts: readonly PendingSpanVerdict[]; clock: WorldClockState } {
  const base = clock ?? initialWorldClock(branchId);
  const verdicts: PendingSpanVerdict[] = [];
  for (const span of spans) {
    const candidate: AuthorizedSpan = {
      branchId,
      baseRevision: base.revision,
      commandId: 'time-candidate:' + span.turn + ':' + span.at,
      days: span.days,
      unit: 'day',
      authority: { actor: 'parser', grantId: '', scopes: [branchId], maxDays: span.days },
      evidence: [{ kind: 'message', ref: span.raw, trust: 'ai', resolution: 'resolved' }],
    };
    const result = advanceWorldClock(base, candidate);
    if (result.status === 'pending-verification') {
      verdicts.push({
        days: span.days,
        raw: span.raw,
        turn: span.turn,
        at: span.at,
        status: 'pending-verification',
        code: result.code,
        reason: result.details,
        ...(result.requestedTicks !== undefined ? { requestedTicks: result.requestedTicks } : {}),
      });
    } else {
      // advanceWorldClock 对无授权跨度只应返回 pending-verification；其它结果说明口径变了，
      // 如实记下来，不静默当成已推进。
      verdicts.push({
        days: span.days,
        raw: span.raw,
        turn: span.turn,
        at: span.at,
        status: 'pending-verification',
        code: 'UNEXPECTED_' + result.status,
        reason: 'span was not advanced; clock verdict was ' + result.status,
      });
    }
  }
  return { verdicts, clock: base };
}
