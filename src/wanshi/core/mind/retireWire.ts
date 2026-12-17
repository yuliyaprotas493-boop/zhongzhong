// MIND openItems 双写退役门纯函数隔离预演（REPORT-070，合流前不接
// 生产写入路径、不删字段；纯函数零模型调用、不改入参）。
//
// 为什么是它：四账本隔离层已齐（REPORT-069），承诺账本是 openItems
// 继任账本；双写期每轮对账，退役门全过才许停写 openItems，退役后
// 只读归档一期，任一门回退自动恢复双写（不静默丢账）。
//
// 口径对实验室 openItemsRetire.js，不自创：
// - 对账：onlyOpen（仅存 openItems）/onlyLedger（账本多出）/
//   statusDiff；clean = 无 onlyOpen 且无 statusDiff（账本多出不算
//   未解释差异，账本本就比 openItems 记更多类）。
// - 退役门四查：轮数够、零未解释差异、证据率达标、无孤儿 open。
// - 阶段：门回退恢复 dual-write；过门 readonly-archive 50 轮后
//   drop-field。
// 与实验室的差异（登记，不静默）：
// 1. 实验室按 key 对账（两边同 key 形状）；生产 openItems 是
//    {id,kind:hook|promise,text,deadlineRound,createdRound,status}
//    与承诺账本无共同 key。此处匹配：宿主显式 links{openId:promiseId}
//    优先；无 link 时按 kind 家族（hook↔hook、promise↔非 hook）+
//    归一文本（去标点空白，同 openItems normKey 口径）唯一匹配；
//    多候选记 ambiguous dirty，绝不猜。link 指向不存在条目 dirty。
// 2. 状态映射：open↔open、done↔paid/dissolved；breached 与 done
//    不等（违约不是了结）。期限/立账轮不一致记 fieldDiff dirty
//    （实验室无此查，生产两边都有此字段，不一致即双写漂移）。
// 3. 证据率实验室由调用方供数取平均；此处由账本派生：paid 条目中
//    带证据占比（累计口径）。无 paid 时 null，门查不通过——证据
//    纪律未经兑现验证不许退役，不冒充达标。
// 4. 门加 consecutiveTurns 查：最近 needRounds 轮 turn 须逐轮连续
//    （实验室只取最近 N 条，断轮/跳轮会把旧 clean 凑数）。
// 5. 阶段机持久化随 mind 热层（history 帽 200 超帽淘汰最旧）；
//    assess 要求最新对账轮 == 当前轮，历史过期 stale-history
//    不推进也不回退（fail-closed 不猜）。drop-eligible 只是资格，
//    本引擎永不删 openItems 字段，删除由宿主在归档导出后执行。
// 6. 记录回放幂等：同轮同账重放 0 增量回原引用；同轮异账显式
//    拒绝 turn-conflict（不覆盖已记对账）。
import {
  MIND_RETIRE_ARCHIVE_ROUNDS,
  MIND_RETIRE_HISTORY_CAP,
  MIND_RETIRE_MIN_EVIDENCE_RATE,
  MIND_RETIRE_NEED_ROUNDS,
  SUPPORTED_MIND_VERSION,
  type MindBundleData,
  type MindOpenItemsRetireData,
  type MindPromiseEntry,
  type MindRetireRound,
  type SceneSnapshot,
} from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

/** 生产 OpenItem 的结构子集（不反向依赖 wanshi/types，避免循环；
 * 宿主传 GameState.openItems 原样即可）。 */
export interface OpenItemLike {
  id: number;
  kind: 'hook' | 'promise';
  text: string;
  deadlineRound: number | null;
  createdRound: number;
  status: 'open' | 'done' | 'void';
  closedRound?: number;
}

export interface RetireResult<T extends S> {
  state: T;
  ok: boolean;
  reason?: string;
  round?: MindRetireRound;
  action?: 'none' | 'stop-dual-write' | 'resume-dual-write'
    | 'drop-field-eligible' | 'stale-history';
}

// 坏形状守卫（REPORT-101）：坏档条目/历史不抛错、不误过门，
// 入口显式拒绝（bad-shape），状态同引用不变。
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);
const okOpenItem = (v: unknown): boolean =>
  isObj(v) && isInt(v.id)
  && (v.kind === 'hook' || v.kind === 'promise')
  && typeof v.text === 'string'
  && (v.deadlineRound === null || isInt(v.deadlineRound))
  && isInt(v.createdRound)
  && (v.status === 'open' || v.status === 'done' || v.status === 'void');
const okPromise = (v: unknown): boolean =>
  isObj(v) && typeof v.id === 'string' && typeof v.kind === 'string'
  && typeof v.text === 'string' && typeof v.status === 'string'
  && (v.dueTurn === null || isInt(v.dueTurn)) && isInt(v.buriedTurn)
  && Array.isArray(v.evidence);
const okRound = (v: unknown): boolean =>
  isObj(v) && isInt(v.turn) && v.turn >= 0
  && typeof v.clean === 'boolean'
  && ['onlyOpen', 'onlyLedger', 'statusDiff', 'fieldDiff', 'ambiguous']
    .every((k) => Array.isArray(v[k]))
  && (v.evidenceRate === null
    || (typeof v.evidenceRate === 'number'
      && Number.isFinite(v.evidenceRate)))
  && isInt(v.paidCount) && isInt(v.paidWithEvidence)
  && (v.hookMirrorOmitted === undefined
    || (isInt(v.hookMirrorOmitted) && v.hookMirrorOmitted > 0));
const okHistory = (v: unknown): boolean =>
  Array.isArray(v) && v.every(okRound);

const normText = (text: string): string =>
  text.replace(/\s+/gu, ' ').trim().replace(/[，。；、\s]+/gu, '');

const kindCompatible = (item: OpenItemLike, p: MindPromiseEntry): boolean =>
  item.kind === 'hook' ? p.kind === 'hook' : p.kind !== 'hook';

const statusCompatible = (item: OpenItemLike, p: MindPromiseEntry): boolean =>
  item.status === 'open'
    ? p.status === 'open'
    : p.status === 'paid' || p.status === 'dissolved';

/** 一轮对账（纯函数）：openItems 全量（含 done，done 也要对上账本
 * 终态）对承诺账本。onlyLedger 只算账本 open 条目（终态多出是
 * 历史，不算漂移）。 */
export function reconcileOpenItems(
  openItems: readonly OpenItemLike[],
  promises: readonly MindPromiseEntry[],
  opts: { turn: number; links?: Record<number, string>;
    /** REPORT-277：宿主镜像满帽未入账钩子数，如实记 round。 */
    hookMirrorOmitted?: number },
): MindRetireRound {
  const byId = new Map(promises.map((p) => [p.id, p]));
  const matched = new Set<string>();
  const onlyOpen: number[] = [];
  const statusDiff: number[] = [];
  const fieldDiff: number[] = [];
  const ambiguous: number[] = [];
  for (const item of openItems) {
    let target: MindPromiseEntry | undefined;
    const link = opts.links?.[item.id];
    if (link !== undefined) {
      target = byId.get(link);
      if (!target || matched.has(target.id)) {
        onlyOpen.push(item.id);
        continue;
      }
    } else {
      const cands = promises.filter((p) =>
        !matched.has(p.id) && kindCompatible(item, p)
        && normText(p.text) === normText(item.text));
      if (cands.length === 0) { onlyOpen.push(item.id); continue; }
      if (cands.length > 1) { ambiguous.push(item.id); continue; }
      target = cands[0];
    }
    matched.add(target.id);
    if (!statusCompatible(item, target)) statusDiff.push(item.id);
    if (item.deadlineRound !== target.dueTurn
      || item.createdRound !== target.buriedTurn) fieldDiff.push(item.id);
  }
  const onlyLedger = promises
    .filter((p) => p.status === 'open' && !matched.has(p.id))
    .map((p) => p.id);
  const paid = promises.filter((p) => p.status === 'paid');
  const paidWithEvidence = paid.filter(
    (p) => Array.isArray(p.evidence) && p.evidence.length > 0).length;
  const clean = !onlyOpen.length && !statusDiff.length
    && !fieldDiff.length && !ambiguous.length;
  return {
    turn: opts.turn, clean, onlyOpen, onlyLedger, statusDiff,
    fieldDiff, ambiguous,
    evidenceRate: paid.length ? paidWithEvidence / paid.length : null,
    paidCount: paid.length, paidWithEvidence,
    ...(Number.isInteger(opts.hookMirrorOmitted)
      && (opts.hookMirrorOmitted as number) > 0
      ? { hookMirrorOmitted: opts.hookMirrorOmitted } : {}),
  };
}

export interface RetirementGate {
  retire: boolean;
  checks: {
    enoughRounds: boolean;
    consecutiveTurns: boolean;
    zeroUnexplained: boolean;
    evidenceRate: boolean;
    noOrphanOpen: boolean;
  };
}

/** 退役门（实验室四查 + 连续轮查）：参数非法一律不过门。 */
export function retirementGate(
  history: readonly MindRetireRound[],
  opts: { needRounds?: number; minEvidenceRate?: number } = {},
): RetirementGate {
  const needRounds = opts?.needRounds ?? MIND_RETIRE_NEED_ROUNDS;
  const minRate = opts?.minEvidenceRate ?? MIND_RETIRE_MIN_EVIDENCE_RATE;
  const paramsOk = okHistory(history)
    && Number.isInteger(needRounds) && needRounds >= 1
    && typeof minRate === 'number' && minRate >= 0 && minRate <= 1;
  const recent = paramsOk ? history.slice(-needRounds) : [];
  const last = recent[recent.length - 1];
  const checks = {
    enoughRounds: paramsOk && recent.length >= needRounds,
    consecutiveTurns: paramsOk && recent.length > 0
      && recent.every((h, i) => h.turn === recent[0].turn + i),
    zeroUnexplained: recent.length > 0 && recent.every((h) => h.clean),
    evidenceRate: !!last && last.evidenceRate !== null
      && last.evidenceRate >= minRate,
    noOrphanOpen: recent.length > 0
      && recent.every((h) => h.onlyOpen.length === 0),
  };
  return { retire: Object.values(checks).every(Boolean), checks };
}

const sameRound = (a: MindRetireRound, b: MindRetireRound): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function withRetire<T extends S>(
  state: T, data: MindOpenItemsRetireData, turn: number,
): T {
  const mind: MindBundleData = state.mind
    ? { ...state.mind, turn: Math.max(state.mind.turn, turn), openItemsRetire: data }
    : {
        version: SUPPORTED_MIND_VERSION, turn,
        ledger: { facts: [], beliefs: [] }, openItemsRetire: data,
      };
  return { ...state, mind };
}

/** 记一轮对账进 mind.openItemsRetire.history（帽淘汰最旧）。
 * 显式调用才建字段；旧档零迁移不补键靠 migrate 保证。 */
export function recordRetireRound<T extends S>(
  state: T,
  opts: { turn: number; openItems?: readonly OpenItemLike[];
    links?: Record<number, string>; hookMirrorOmitted?: number },
): RetireResult<T> {
  if (!isObj(state) || !isObj(opts)
    || !Number.isInteger(opts.turn) || opts.turn < 0)
    return { state, ok: false, reason: 'bad-turn' };
  const prev0 = state.mind?.openItemsRetire;
  if ((opts.openItems !== undefined
      && (!Array.isArray(opts.openItems)
        || !opts.openItems.every(okOpenItem)))
    || (state.mind?.promises !== undefined
      && (!Array.isArray(state.mind.promises)
        || !state.mind.promises.every(okPromise)))
    || (opts.links !== undefined && (!isObj(opts.links)
      || Object.values(opts.links).some((v) => typeof v !== 'string')))
    || (prev0 !== undefined && (!isObj(prev0) || !okHistory(prev0.history)
      || !['dual-write', 'readonly-archive', 'drop-eligible']
        .includes(prev0.phase as string))))
    return { state, ok: false, reason: 'bad-shape' };
  const round = reconcileOpenItems(
    opts.openItems ?? [], state.mind?.promises ?? [],
    { turn: opts.turn, links: opts.links,
      hookMirrorOmitted: opts.hookMirrorOmitted });
  const prev = state.mind?.openItemsRetire;
  const history = prev?.history ?? [];
  const existing = history.find((h) => h.turn === opts.turn);
  if (existing) {
    return sameRound(existing, round)
      ? { state, ok: true, round }
      : { state, ok: false, reason: 'turn-conflict', round };
  }
  if (history.length && opts.turn < history[history.length - 1].turn)
    return { state, ok: false, reason: 'turn-out-of-order', round };
  const nextHistory = [...history, round].slice(-MIND_RETIRE_HISTORY_CAP);
  // REPORT-271：超帽淘汰最旧计入累计，shown+trimmed=全量；
  // 坏计数按 0 不猜，恰帽无新字段逐字不变。
  const prevTrimmed = Number.isSafeInteger(prev?.historyTrimmed)
    && (prev!.historyTrimmed as number) > 0 ? prev!.historyTrimmed as number : 0;
  const trimmed = prevTrimmed + (history.length + 1 - nextHistory.length);
  const data: MindOpenItemsRetireData = {
    phase: prev?.phase ?? 'dual-write',
    history: nextHistory,
    ...(prev?.retiredTurn !== undefined
      ? { retiredTurn: prev.retiredTurn } : {}),
    ...(trimmed > 0 ? { historyTrimmed: trimmed } : {}),
  };
  return { state: withRetire(state, data, opts.turn), ok: true, round };
}

/** 阶段评估：最新对账轮须 == 当前轮，否则 stale-history 不动。
 * dual-write 过门→readonly-archive（记 retiredTurn）；归档期门
 * 回退→dual-write（清 retiredTurn）；归档满 archiveRounds 且门
 * 仍过→drop-eligible（只是资格，永不自删字段）。无变化回原引用。 */
export function assessRetirement<T extends S>(
  state: T,
  opts: { turn: number; needRounds?: number; minEvidenceRate?: number;
    archiveRounds?: number },
): RetireResult<T> {
  if (!isObj(state) || !isObj(opts)
    || !Number.isInteger(opts.turn) || opts.turn < 0)
    return { state, ok: false, reason: 'bad-turn', action: 'none' };
  const prev = state.mind?.openItemsRetire;
  if (prev !== undefined && (!isObj(prev) || !okHistory(prev.history)
    || !['dual-write', 'readonly-archive', 'drop-eligible']
      .includes(prev.phase as string)
    || (prev.retiredTurn !== undefined
      && (!isInt(prev.retiredTurn) || prev.retiredTurn < 0))))
    return { state, ok: false, reason: 'bad-shape', action: 'none' };
  const history = prev?.history ?? [];
  const last = history[history.length - 1];
  if (!prev || !last || last.turn !== opts.turn)
    return { state, ok: false, reason: 'stale-history', action: 'stale-history' };
  const archiveRounds = opts.archiveRounds ?? MIND_RETIRE_ARCHIVE_ROUNDS;
  if (!Number.isInteger(archiveRounds) || archiveRounds < 0)
    return { state, ok: false, reason: 'bad-archive-rounds', action: 'none' };
  const gate = retirementGate(history, opts);
  if (prev.phase === 'dual-write') {
    if (!gate.retire) return { state, ok: true, action: 'none' };
    const data: MindOpenItemsRetireData = {
      phase: 'readonly-archive', history, retiredTurn: opts.turn,
      ...(prev.historyTrimmed !== undefined
        ? { historyTrimmed: prev.historyTrimmed } : {}) };
    return { state: withRetire(state, data, opts.turn), ok: true,
      action: 'stop-dual-write' };
  }
  if (!gate.retire) {
    const data: MindOpenItemsRetireData = { phase: 'dual-write', history,
      ...(prev.historyTrimmed !== undefined
        ? { historyTrimmed: prev.historyTrimmed } : {}) };
    return { state: withRetire(state, data, opts.turn), ok: true,
      action: 'resume-dual-write' };
  }
  if (prev.phase === 'readonly-archive'
    && opts.turn - (prev.retiredTurn ?? opts.turn) >= archiveRounds) {
    const data: MindOpenItemsRetireData = {
      phase: 'drop-eligible', history, retiredTurn: prev.retiredTurn,
      ...(prev.historyTrimmed !== undefined
        ? { historyTrimmed: prev.historyTrimmed } : {}) };
    return { state: withRetire(state, data, opts.turn), ok: true,
      action: 'drop-field-eligible' };
  }
  return { state, ok: true, action: 'none' };
}
