// C10 接线 + W-HIST-FLUSH：回合保存时的历史落盘，唯一落盘路是提交门。
// 流程：待办草案 → appendEvents 候选（只密封、不落盘）
//       → 待核对跨度逐条试推进（无授权，时钟不动）
//       → commit（由 storage 实现：经第 33 模块 execute(batch) 的 history.* kind
//       一次提交进 IDB，归档 + 热投影 + revision + 时钟 + 待核对跨度与槽 tx 记录
//       同一事务；热投影规划由门内处理器做，不在这里做）。
// 提交失败整批不落盘，待办保留供下轮重试；草案 eventId 在攒草案时已定，重试复用同一 id 与同一顺序。
import type { GameState, StableId } from '../../types';
import { deterministicBatchId } from '../transaction';
import { appendEvents, type HistoryBatchContext, type HistoryCommand } from './append';
import {
  emptyHotProjection,
  type ArchiveIndex,
  type HistoryCommitReceipt,
  type HistoryCommitResult,
  type HistoryScope,
  type HotProjection,
} from './archive';
import { initialWorldClock, type WorldClockState } from './clock';
import { parseVersionKey, versionKey, type NarrativeEvent } from './event';
import { attemptPendingSpans, HISTORY_RULES_VERSION, type PendingHistory, type PendingHistoryDraft, type PendingSpanVerdict, type PendingTimelineNote } from './pending';

export interface LoadedHistory {
  readonly hot: HotProjection;
  readonly archive: ArchiveIndex;
  /** null = 该分支尚无已提交时钟（基线未知，不补造）。 */
  readonly clock: WorldClockState | null;
}

/** 门提交输入：flush 只做候选规划，落盘由注入的 commit 做（storage 实现为
 * 经 execute(batch) 的 history.* 批提交；热投影规划在门内，不在这里）。
 * legacyIds：eventId → 旧 eventLog id，门内挂到新归档记录上供跨轮修订回查。
 * checkpoint：只有待核对跨度、无事件时为 true（门内走 historyCheckpoint 检查点批）。 */
export interface HistoryGateCommitInput {
  readonly scope: HistoryScope;
  readonly commands: readonly HistoryCommand[];
  readonly events: readonly NarrativeEvent[];
  readonly clock: WorldClockState;
  readonly spans: readonly PendingSpanVerdict[];
  readonly legacyIds: Readonly<Record<string, string>>;
  readonly batchId: string;
  readonly baseRevision: number;
  readonly checkpoint: boolean;
}

export type HistoryCommitFn = (input: HistoryGateCommitInput) => Promise<HistoryCommitResult>;

export interface FlushHistoryInput {
  readonly scope: HistoryScope;
  readonly pending: PendingHistory;
  readonly state: GameState;
  readonly loaded: LoadedHistory;
  readonly commit: HistoryCommitFn;
}

export type FlushHistoryResult =
  | {
    readonly ok: true;
    readonly flushedCount: number;
    readonly events: readonly NarrativeEvent[];
    readonly commands: readonly HistoryCommand[];
    readonly receipt: HistoryCommitReceipt;
    readonly spanVerdicts: readonly PendingSpanVerdict[];
    readonly notes: readonly PendingTimelineNote[];
    readonly warnings: readonly string[];
  }
  | { readonly ok: false; readonly reason: string; readonly spanVerdicts?: readonly PendingSpanVerdict[] };

function maxSequence(hot: HotProjection, archive: ArchiveIndex): number {
  let max = -1;
  for (const event of hot.events) max = Math.max(max, event.sequence);
  for (const record of Object.values(archive.records)) max = Math.max(max, record.sequence);
  return max;
}

function knownVersionKeys(hot: HotProjection, archive: ArchiveIndex): string[] {
  const keys = new Set<string>();
  for (const event of hot.events) keys.add(versionKey(event.eventId, event.revision));
  for (const key of Object.keys(archive.records)) keys.add(key);
  return [...keys];
}

/**
 * 跨轮修订解析（两遍）：
 * 第一遍：按队列顺序逐条解析。草案带 revisesLegacyId 但本轮内存映射里没有时，
 * 按（turn, kind, summary）去已提交热区/归档里找原事件的最新版本；找不到就
 * 保持独立首版（带警告），不伪造修订链。本轮内存链上、但前版本是跨轮草案
 * （攒时拿的是临时 id）的，改链到解析后的已提交身份上——否则密封时会
 * 指向一个不存在的临时版本，整批被门拒绝。
 * 第二遍：同一事件多条草案撞到同一版本时重排链（correctEvent 的 void + 更正
 * 配对即此例）：void/closed 版在前、active 版在后，逐条升 revision、指向上
 * 一条；最后按（事件首次出现顺序，revision 升序）排布，保证前版本永远先于
 * 修订版密封，门内 dependsOn 才能接上。
 */
function resolveCrossSessionRevision(
  pending: PendingHistory,
  state: GameState,
  hot: HotProjection,
  archive: ArchiveIndex,
): { drafts: PendingHistory['drafts']; warnings: string[] } {
  const warnings: string[] = [];
  const oldEvents = state.eventLog?.events ?? [];
  const committed: NarrativeEvent[] = [
    ...hot.events,
    ...Object.values(archive.records).map(record => record.event),
  ];
  // 临时 eventId → 解析后身份（本轮内链上的后草案按它改写）。
  const resolvedByProvisional = new Map<string, { eventId: StableId; revision: number }>();
  // 草案的 eventId 在类型上可选（queueHistoryDraft 一定会填）；记映射时只记已填的。
  const remember = (provisional: StableId | undefined, resolved: { eventId: StableId; revision: number }): void => {
    if (provisional !== undefined) resolvedByProvisional.set(provisional, resolved);
  };
  const pass1 = pending.drafts.map(entry => {
    const draft = entry.draft;
    if (draft.revises) {
      // 内存链：前版本若是本轮解析过的跨轮草案，改链到已提交身份上。
      const prevKey = parseVersionKey(draft.revises);
      const mapped = prevKey ? resolvedByProvisional.get(prevKey.eventId) : undefined;
      if (mapped && (mapped.eventId !== draft.eventId || draft.revision !== mapped.revision + 1)) {
        const next = {
          ...entry,
          draft: {
            ...draft,
            eventId: mapped.eventId,
            revision: mapped.revision + 1,
            revises: versionKey(mapped.eventId, mapped.revision),
          },
        };
        remember(draft.eventId, { eventId: mapped.eventId, revision: mapped.revision + 1 });
        return next;
      }
      remember(draft.eventId, { eventId: draft.eventId as StableId, revision: draft.revision ?? 1 });
      return entry;
    }
    if (!entry.revisesLegacyId) {
      remember(draft.eventId, { eventId: draft.eventId as StableId, revision: draft.revision ?? 1 });
      return entry;
    }
    const original = oldEvents.find(event => event.id === entry.revisesLegacyId);
    if (!original) {
      warnings.push('revision target ' + entry.revisesLegacyId + ' not found in the old event log; recorded as a standalone first version');
      remember(draft.eventId, { eventId: draft.eventId as StableId, revision: draft.revision ?? 1 });
      return entry;
    }
    // 两步找最新版：先按（turn, kind, summary）找原事件的首版定 eventId，
    // 再按 eventId 取最新版——close/void 版的 turn 是操作当轮（与原事件不同），
    // 只按三元组匹配会漏掉已提交的最新版，误当成 v2 重提而撞版本。
    // 先按 sourceRefs 的 legacyId 精确定位（同三元组多发生时不串链）；
    // 找不到才退三元组，且只在唯一命中时用，多命中宁可 standalone 不猜第一条。
    const exact = committed.filter(event =>
      event.sourceRefs.some(ref => ref.kind === 'event' && ref.ref === entry.revisesLegacyId));
    const bases = exact.length ? exact : committed
      .filter(event => event.turn === original.turn && event.kind === original.kind && event.fact.summary === original.summary);
    if (!bases.length) {
      warnings.push('revision target ' + entry.revisesLegacyId + ' has no committed narrative version yet; recorded as a standalone first version');
      remember(draft.eventId, { eventId: draft.eventId as StableId, revision: draft.revision ?? 1 });
      return entry;
    }
    const baseIds = [...new Set(bases.map(event => event.eventId))];
    if (baseIds.length > 1) {
      warnings.push('revision target ' + entry.revisesLegacyId + ' matches ' + baseIds.length + ' committed events; recorded as a standalone first version');
      remember(draft.eventId, { eventId: draft.eventId as StableId, revision: draft.revision ?? 1 });
      return entry;
    }
    const chain = committed
      .filter(event => event.eventId === baseIds[0])
      .sort((a, b) => a.revision - b.revision);
    const latest = chain[chain.length - 1];
    const next = {
      ...entry,
      draft: {
        ...entry.draft,
        // 修订沿用原事件的 eventId，只升 revision；新 id 会让 sealEvent 拒绝。
        eventId: latest.eventId,
        revision: latest.revision + 1,
        revises: versionKey(latest.eventId, latest.revision),
      },
    };
    remember(draft.eventId, { eventId: latest.eventId, revision: latest.revision + 1 });
    return next;
  });
  // 第二遍：同事件撞版本时重排链（void/closed 在前，active 在后）。
  const groups = new Map<string, { firstIndex: number; items: Array<{ entry: PendingHistory['drafts'][number]; index: number }> }>();
  pass1.forEach((entry, index) => {
    // 草案的 eventId 一般已填（queueHistoryDraft 填）；类型上可选，缺了就单独立组、
    // 不丢弃——密封时 sealEvent 会补发一个 id。
    const id = entry.draft.eventId ?? ('__no-id__:' + index);
    const group = groups.get(id);
    if (group) group.items.push({ entry, index });
    else groups.set(id, { firstIndex: index, items: [{ entry, index }] });
  });
  const statusRank = (entry: PendingHistoryDraft): number => (entry.draft.status === 'void' || entry.draft.status === 'closed' ? 0 : 1);
  const drafts: PendingHistoryDraft[] = [];
  for (const group of [...groups.values()].sort((a, b) => a.firstIndex - b.firstIndex)) {
    const items = [...group.items].sort((a, b) =>
      ((a.entry.draft.revision ?? 1) - (b.entry.draft.revision ?? 1)) || (statusRank(a.entry) - statusRank(b.entry)) || (a.index - b.index));
    let expected = items[0].entry.draft.revision ?? 1;
    let prevKey: string | null = items[0].entry.draft.revises ?? null;
    items.forEach((item, i) => {
      let entry = item.entry;
      const rev = entry.draft.revision ?? 1;
      if (i > 0 && (rev !== expected || entry.draft.revises !== prevKey)) {
        warnings.push('revision chain re-sequenced for ' + entry.draft.eventId + ': version ' + rev + ' becomes ' + expected);
        entry = { ...entry, draft: { ...entry.draft, revision: expected, revises: prevKey } };
      }
      prevKey = versionKey(entry.draft.eventId as StableId, entry.draft.revision ?? 1);
      expected = (entry.draft.revision ?? 1) + 1;
      drafts.push(entry);
    });
  }
  return { drafts, warnings };
}

/**
 * 规划 + 提交一轮历史待办。
 * 批次键跨标签共享。两页各自的局部计数器与毫秒时钟可能相同；
 * 每次提交都需独立身份，真正的并发胜负由同事务的快照 CAS 判定。
 * - 无草案、无跨度时不提交（返回空成功，notes 照常带回）。
 * - appendEvents 拒绝 / 真实提交失败时一律返回失败，待办保留。
 * - 落盘只走注入的 commit（storage 经 execute(batch) 的 history.* kind）；
 *   本函数不直接写 IDB、不做热投影规划（规划在门内处理器里）。
 */
export async function flushHistory(input: FlushHistoryInput): Promise<FlushHistoryResult> {
  const { scope, pending, state, loaded, commit } = input;
  const clock = loaded.clock ?? initialWorldClock(scope.branchId);
  const spanAttempt = attemptPendingSpans(loaded.clock, scope.branchId, pending.spans);
  const spanVerdicts = spanAttempt.verdicts;
  if (!pending.drafts.length && !pending.spans.length) {
    return {
      ok: true,
      flushedCount: 0,
      events: [],
      commands: [],
      receipt: { revision: loaded.hot.revision, hotCount: loaded.hot.events.length, archivedCount: 0 },
      spanVerdicts,
      notes: pending.notes,
      warnings: [],
    };
  }
  if (!pending.drafts.length) {
    // 只有待核对跨度：仍需一次提交把 verdict 持久化（否则重进存档就丢了“待核对”）。
    // 经门内 historyCheckpoint 检查点批提交（零命令，只写时钟与待核对跨度）。
    const committed = await commit({
      scope, commands: [], events: [], clock, spans: spanVerdicts, legacyIds: {},
      batchId: deterministicBatchId('history-checkpoint', {
        slotId: scope.slotId, branchId: scope.branchId, clock,
        spans: spanVerdicts.map(span => ({ turn: span.turn, raw: span.raw, days: span.days })),
      }),
      baseRevision: loaded.hot.revision, checkpoint: true,
    });
    if (!committed.ok) return { ok: false, reason: committed.reason, spanVerdicts };
    return {
      ok: true,
      flushedCount: 0,
      events: [],
      commands: [],
      receipt: committed.receipt,
      spanVerdicts,
      notes: pending.notes,
      warnings: [],
    };
  }

  const { drafts, warnings } = resolveCrossSessionRevision(pending, state, loaded.hot, loaded.archive);
  const batch: HistoryBatchContext = {
    schemaVersion: 1,
    rulesVersion: HISTORY_RULES_VERSION,
    storeId: scope.storeId,
    slotId: scope.slotId,
    branchId: scope.branchId,
    baseRevision: loaded.hot.revision,
    // 确定性批号：草案语义（旧 id/修订/类型/简述/轮/状态）+跨度定号，
    // 同待办重试同号 duplicate；eventId 随机 mint 不进号（transfer 重 mint 也不变号）。
    batchId: deterministicBatchId('history', {
      slotId: scope.slotId, branchId: scope.branchId,
      drafts: pending.drafts.map(entry => ({
        legacyId: entry.legacyId, revisesLegacyId: entry.revisesLegacyId ?? null,
        kind: entry.draft.kind, summary: entry.draft.fact.summary,
        turn: entry.draft.turn ?? null, status: entry.draft.status ?? 'active',
        participantsOmitted: entry.draft.participantsOmitted ?? 0,
      })),
      spans: spanVerdicts.map(span => ({ turn: span.turn, raw: span.raw, days: span.days })),
    }),
    actor: 'host',
    cause: 'turn-save',
    historyBaseSequence: maxSequence(loaded.hot, loaded.archive) + 1,
    ...(loaded.clock ? { clock: loaded.clock } : {}),
    knownVersions: knownVersionKeys(loaded.hot, loaded.archive),
  };
  const planned = await appendEvents(batch, drafts.map(entry => entry.draft));
  if (planned.status !== 'candidate') {
    return { ok: false, reason: 'appendEvents rejected: ' + planned.code + ' ' + planned.details, spanVerdicts };
  }

  // 归档记录挂回旧 id，供跨轮修订回查（旧 id → NarrativeEvent 身份）；门内落盘时挂上。
  const legacyIds: Record<string, string> = {};
  planned.events.forEach((event, i) => {
    const legacyId = drafts[i]?.legacyId;
    if (legacyId) legacyIds[event.eventId] = legacyId;
  });
  const committed = await commit({
    scope, commands: planned.commands, events: planned.events, clock, spans: spanVerdicts,
    legacyIds, batchId: planned.batchId, baseRevision: loaded.hot.revision, checkpoint: false,
  });
  if (!committed.ok) return { ok: false, reason: committed.reason, spanVerdicts };
  return {
    ok: true,
    flushedCount: planned.events.length,
    events: planned.events,
    commands: planned.commands,
    receipt: committed.receipt,
    spanVerdicts,
    notes: pending.notes,
    warnings: [...warnings, ...planned.warnings],
  };
}

/** 空分支的已加载历史（首轮 flush 前的形状）。 */
export function emptyLoadedHistory(scope: HistoryScope): LoadedHistory {
  return {
    hot: emptyHotProjection(scope),
    archive: { ...scope, revision: 0, records: {} },
    clock: null,
  };
}
